-- Plantão TI: cópia do relatório para o gerente de TI (RH_EMAILS_CC).
-- Pode rodar antes de publicar a função nova: a função atual continua funcionando
-- (p_copias tem padrão vazio).
begin;

-- 1) Coluna com as cópias (CC) de cada relatório. Os relatórios antigos ficam com {}.
alter table public.relatorios_horas
  add column if not exists copias text[] not null default '{}';

-- 2) Troca a função por uma versão com p_copias (padrão vazio).
--    A regra também vale no banco: quem envia nunca fica em cópia, e quem já
--    está no "Para" também não.
drop function if exists public.preparar_relatorio_horas(uuid,uuid[],jsonb,text[],text);

create function public.preparar_relatorio_horas(
  p_usuario uuid, p_ids uuid[], p_versoes jsonb, p_destinatarios text[], p_remetente text,
  p_copias text[] default '{}')
returns public.relatorios_horas
language plpgsql
security definer
set search_path to ''
as $function$
declare r public.relatorios_horas; snapshot jsonb; quantidade integer; copias text[];
begin
  perform pg_advisory_xact_lock(hashtextextended(p_usuario::text,0));
  if coalesce(cardinality(p_ids),0) not between 1 and 200 then
    raise exception 'Selecione de 1 a 200 atendimentos.';
  end if;
  if cardinality(p_ids) <> (select count(distinct x) from unnest(p_ids) x) then
    raise exception 'Seleção repetida.';
  end if;
  perform 1 from public.atendimentos where usuario_id=p_usuario and id=any(p_ids) for update;
  select count(*),jsonb_agg(to_jsonb(a) order by a.inicio,a.id) into quantidade,snapshot
  from public.atendimentos a where a.usuario_id=p_usuario and a.id=any(p_ids)
  and a.fim is not null and a.relatorio_id is null
  and a.atualizado_em = (p_versoes->>a.id::text)::timestamptz;
  if quantidade <> cardinality(p_ids) then
    raise exception 'A seleção mudou ou já está em um relatório. Atualize a lista e confira novamente.';
  end if;
  -- Cópias: sem vazios, sem repetidos, sem o remetente e sem quem já está no "Para".
  select coalesce(array_agg(distinct lower(btrim(c))),'{}') into copias
  from unnest(coalesce(p_copias,'{}')) c
  where btrim(c)<>''
    and lower(btrim(c))<>lower(btrim(p_remetente))
    and lower(btrim(c))<>all(select lower(btrim(d)) from unnest(p_destinatarios) d);
  insert into public.relatorios_horas(usuario_id,nome,destinatarios,remetente,itens,copias)
  select p_usuario,p.nome,p_destinatarios,p_remetente,snapshot,copias from public.perfis p where p.id=p_usuario returning * into r;
  if r.id is null then raise exception 'Perfil não encontrado.'; end if;
  update public.atendimentos set relatorio_id=r.id where id=any(p_ids) and usuario_id=p_usuario;
  return r;
end $function$;

revoke all on function public.preparar_relatorio_horas(uuid,uuid[],jsonb,text[],text,text[]) from public,anon,authenticated;
grant execute on function public.preparar_relatorio_horas(uuid,uuid[],jsonb,text[],text,text[]) to service_role;

-- Atualiza o cache da API (PostgREST) para enxergar a nova assinatura.
notify pgrst, 'reload schema';

commit;
