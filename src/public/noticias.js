// Social > Notícias: enquanto a busca ou um carrossel está sendo feito, a página se atualiza sozinha (a cada 8 s, por até 7 min).
(() => {
  if (!document.querySelector('[data-news-wait]')) { sessionStorage.removeItem('pulso-noticias-espera'); return; }
  const n = Number(sessionStorage.getItem('pulso-noticias-espera') || 0);
  if (n >= 52) { sessionStorage.removeItem('pulso-noticias-espera'); return; }
  // não recarrega com uma janela aberta ou alguém escrevendo: espera e tenta de novo (a escolha e o foco não se perdem)
  const tick = () => {
    if (document.querySelector('dialog[open]') || document.activeElement?.closest('form')) { setTimeout(tick, 4000); return; }
    sessionStorage.setItem('pulso-noticias-espera', String(n + 1)); window.location.reload();
  };
  setTimeout(tick, 8000);
})();
// O filtro Saúde | Profissionais fica na aba do navegador: a página se recarrega sozinha enquanto um post é feito.
(() => {
  const seg = document.querySelector('[data-row-filter="news-list"]');
  if (!seg) return;
  const key = 'pulso-noticias-linha';
  seg.addEventListener('click', (e) => { const b = e.target.closest('button[data-value]'); if (b) sessionStorage.setItem(key, b.dataset.value); });
  document.addEventListener('DOMContentLoaded', () => { const v = sessionStorage.getItem(key); if (v) seg.querySelector(`button[data-value="${CSS.escape(v)}"]`)?.click(); }); // o app.js já ligou o filtro
})();
