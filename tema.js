// Modo noturno opcional do Plantão TI.
// - Padrão: claro, para todo mundo, mesmo com o sistema em modo escuro (não segue prefers-color-scheme).
// - A escolha fica no aparelho (localStorage 'plantao-ti-tema' = 'escuro' | 'claro'); sem localStorage, claro.
// - O script síncrono no <head> de cada página já aplica data-theme="dark" antes de pintar (sem flash);
//   este arquivo só liga os botões lua/sol (.btn-tema) e mantém a cor da barra do celular em dia.
(() => {
  'use strict';
  const CHAVE = 'plantao-ti-tema';
  const COR_BARRA = { claro: '#1769df', escuro: '#0f1420' };
  const atual = () => document.documentElement.getAttribute('data-theme') === 'dark' ? 'escuro' : 'claro';

  function aplicar(tema) {
    const escuro = tema === 'escuro';
    if (escuro) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', COR_BARRA[tema]);
    document.querySelectorAll('.btn-tema').forEach(b => {
      // Botão de alternância: o nome fica fixo ("Modo noturno") e aria-pressed diz se está ligado.
      b.setAttribute('aria-pressed', String(escuro));
      b.title = escuro ? 'Voltar ao modo claro' : 'Ativar o modo noturno';
    });
  }

  function alternar() {
    const novo = atual() === 'escuro' ? 'claro' : 'escuro';
    try { localStorage.setItem(CHAVE, novo); } catch { /* sem localStorage: vale só nesta página */ }
    aplicar(novo);
  }

  document.querySelectorAll('.btn-tema').forEach(b => b.addEventListener('click', alternar));
  aplicar(atual());
})();
