// Valida a função enviar-relatorio-rh com Supabase e Microsoft 365 simulados. Nunca envia e-mail.
// Rodar: NODE_DEPS=<pasta com node_modules de jspdf@2.5.2 e jspdf-autotable@3.8.4> node tests/envio-rh.cjs
const fs=require('node:fs/promises');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {stripTypeScriptTypes}=require('node:module');
const deps=process.env.NODE_DEPS;
const {jsPDF}=require(deps+'/jspdf');
const autoTable=require(deps+'/jspdf-autotable').default;

const LUIZ='11111111-1111-1111-1111-111111111111', GERENTE='22222222-2222-2222-2222-222222222222';
const contas={luiz:{id:LUIZ,email:'luiz@santacasaandradina.org'},gerente:{id:GERENTE,email:'gerencia.ti@santacasaandradina.org'}};
const perfis={[LUIZ]:{nome:'Luiz',cargo:null},[GERENTE]:{nome:'Pedro',cargo:'Gerente'}};

async function main(){
  const source=stripTypeScriptTypes(await fs.readFile(path.join(__dirname,'../supabase/functions/enviar-relatorio-rh/index.ts'),'utf8')).replace(/^import .*$/gm,'');
  const env={SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',RH_EMAILS:'dp@santacasaandradina.org',
    CONFIRMACAO_SECRET:'segredo-de-teste-com-mais-de-32-caracteres!!'};
  const state={rpc:[],emails:[],relatorios:[],logs:[]};
  let handler;
  const item={id:'a1',titulo:'Impressora',inicio:'2026-11-27T22:10:00Z',fim:'2026-11-27T23:00:00Z',minutos:50,solicitante:'Carla',setor:'Farmácia',descricao:'',solucao:'Resolvido'};
  // Repete a regra da RPC preparar_relatorio_horas (migration 202611300001) para o teste.
  const filtraCopias=(copias,remetente,para)=>[...new Set((copias||[]).map(c=>c.trim().toLowerCase()).filter(Boolean))]
    .filter(c=>c!==remetente.trim().toLowerCase()&&!para.map(d=>d.trim().toLowerCase()).includes(c));
  const admin=token=>({
    auth:{getUser:async t=>contas[t]?{data:{user:contas[t]}}:{data:{user:null},error:true}},
    from(tabela){const filtros={};let upd=null;const q={
      select(){return q},eq(k,v){filtros[k]=v;return q},in(){return q},not(){return q},update(v){upd=v;return q},
      async maybeSingle(){if(tabela==='emails_permitidos')return {data:{email:filtros.email}};return {data:state.relatorios.find(r=>Object.entries(filtros).every(([k,v])=>r[k]===v))??null};},
      async single(){if(tabela==='perfis')return {data:perfis[filtros.id]??null};return {data:null};},
      then(res){if(upd)for(const r of state.relatorios.filter(r=>Object.entries(filtros).every(([k,v])=>r[k]===v)))Object.assign(r,upd);return Promise.resolve({error:null}).then(res);}};return q;},
    async rpc(nome,args){state.rpc.push([nome,args]);
      if(nome==='preparar_relatorio_horas'){const r={id:`aaaaaaaa-0000-0000-0000-00000000000${state.relatorios.length+1}`,usuario_id:args.p_usuario,nome:perfis[args.p_usuario].nome,
        destinatarios:args.p_destinatarios,remetente:args.p_remetente,copias:filtraCopias(args.p_copias,args.p_remetente,args.p_destinatarios),itens:[item],estado:'pendente',aceito_em:null,pede_confirmacao:false,recebido_em:null};
        state.relatorios.push(r);return {data:r,error:null};}
      if(nome==='registrar_lembrete')return {data:{},error:null};}
  });
  const context=vm.createContext({Deno:{env:{get:k=>env[k]},serve:h=>handler=h},createClient:()=>admin(),jsPDF,autoTable,
    Response,Request,TextEncoder,crypto,btoa,AbortSignal,DOMException,setTimeout,URL,console:{error:(...a)=>state.logs.push(a),warn:(...a)=>state.logs.push(a),log:()=>{}},
    fetch:async(url,op)=>{
      if(String(url).includes('/me?'))return new Response(JSON.stringify({mail:contas[op.headers.Authorization.replace('Bearer ms-','')].email}),{status:200});
      state.emails.push(JSON.parse(op.body).message);return new Response(null,{status:202});
    }});
  new vm.Script(source).runInContext(context);
  const chamar=async(quem,corpo)=>{const r=await handler(new Request('https://f/x',{method:'POST',headers:{Authorization:`Bearer ${quem}`},body:JSON.stringify(corpo)}));return {status:r.status,d:await r.json()};};
  const enviar=(quem,extra={})=>chamar(quem,{ids:['bbbbbbbb-0000-0000-0000-000000000001'],versoes:{},ms_token:`ms-${quem}`,...extra});
  const cc=m=>(m.ccRecipients||[]).map(x=>x.emailAddress.address);
  // JSON: os arrays criados dentro do vm são de outro "realm" e o deepStrictEqual os rejeita.
  const pCopias=()=>{const v=state.rpc.filter(([n])=>n==='preparar_relatorio_horas').at(-1)[1].p_copias;return v===undefined?v:JSON.parse(JSON.stringify(v));};

  // Secret com maiúsculas e espaços.
  env.RH_EMAILS_CC='  Gerencia.TI@SantaCasaAndradina.org  ';
  // Luiz envia -> cc = gerencia.ti@.
  let r=await chamar('luiz',{acao:'config'});
  assert.deepEqual(r.d.copias,['gerencia.ti@santacasaandradina.org'],'config mostra a cópia para o Luiz');
  r=await enviar('luiz');assert.equal(r.status,200,JSON.stringify(r.d));
  assert.deepEqual(pCopias(),['gerencia.ti@santacasaandradina.org'],'p_copias vai para a RPC, normalizado');
  assert.deepEqual(cc(state.emails.at(-1)),['gerencia.ti@santacasaandradina.org'],'Luiz envia: gerente em cópia');
  assert.deepEqual(state.emails.at(-1).toRecipients.map(x=>x.emailAddress.address),['dp@santacasaandradina.org']);
  const doLuiz=state.relatorios.at(-1);

  // Gerente envia o próprio relatório -> sem cc.
  r=await chamar('gerente',{acao:'config'});assert.deepEqual(r.d.copias,[],'config sem cópia para o gerente');
  r=await enviar('gerente');assert.equal(r.status,200);
  assert.equal(pCopias(),undefined,'sem p_copias quando não há cópia');
  assert.equal(state.emails.at(-1).ccRecipients,undefined,'gerente envia: sem cc');
  // Gerente envia por outra pessoa (alvo Luiz) -> quem conta é quem está logado: sem cc.
  r=await enviar('gerente',{usuario:LUIZ});assert.equal(r.status,200);
  assert.equal(state.rpc.at(-1)[1].p_usuario,LUIZ);assert.equal(state.emails.at(-1).ccRecipients,undefined,'gerente por outra pessoa: sem cc');

  // CC igual a destinatário -> removido (fica só o que sobra).
  env.RH_EMAILS_CC='DP@santacasaandradina.org, gerencia.ti@santacasaandradina.org';
  r=await enviar('luiz');assert.deepEqual(cc(state.emails.at(-1)),['gerencia.ti@santacasaandradina.org'],'cc que já está no Para sai');
  env.RH_EMAILS_CC='dp@santacasaandradina.org';
  r=await chamar('luiz',{acao:'config'});assert.deepEqual(r.d.copias,[],'cc só com o Para: nenhuma cópia');
  r=await enviar('luiz');assert.equal(state.emails.at(-1).ccRecipients,undefined);
  // Vazios e repetidos.
  env.RH_EMAILS_CC=' , gerencia.ti@santacasaandradina.org,GERENCIA.TI@santacasaandradina.org ,';
  r=await chamar('luiz',{acao:'config'});assert.deepEqual(r.d.copias,['gerencia.ti@santacasaandradina.org'],'sem vazios nem repetidos');

  // Sem secret -> sem cc.
  delete env.RH_EMAILS_CC;
  r=await chamar('luiz',{acao:'config'});assert.deepEqual(r.d.copias,[]);
  r=await enviar('luiz');assert.equal(pCopias(),undefined);assert.equal(state.emails.at(-1).ccRecipients,undefined,'sem secret: sem cc');

  // Lembrete leva o mesmo cc do envio original (r.copias), mesmo sem o secret agora.
  doLuiz.aceito_em=new Date(Date.now()-8*864e5).toISOString();doLuiz.pede_confirmacao=true;
  r=await chamar('luiz',{acao:'lembrete',relatorio_id:doLuiz.id,ms_token:'ms-luiz'});assert.equal(r.status,200,JSON.stringify(r.d));
  assert.match(state.emails.at(-1).subject,/^Lembrete: /);assert.deepEqual(cc(state.emails.at(-1)),['gerencia.ti@santacasaandradina.org'],'lembrete com o mesmo cc');
  // Gerente manda o lembrete do relatório do Luiz: ele não fica em cópia do próprio e-mail.
  r=await chamar('gerente',{acao:'lembrete',relatorio_id:doLuiz.id,ms_token:'ms-gerente'});assert.equal(r.status,200);
  assert.equal(state.emails.at(-1).ccRecipients,undefined,'lembrete enviado pelo gerente: sem cc para ele mesmo');
  // O botão de confirmação continua no e-mail (o mesmo para quem está em cópia).
  assert.match(state.emails.at(-1).body.content,/Confirmar recebimento/);
  console.log('OK: cópia para o gerente (Luiz envia), sem cópia quando o gerente envia (inclusive por outra pessoa), sem secret, cc igual ao Para, maiúsculas/espaços/repetidos, config e lembrete com o mesmo cc. Supabase e Microsoft 365 simulados.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
