// Social > Notícias: enquanto a busca ou um carrossel está sendo feito, a página se atualiza sozinha (a cada 8 s, por até 4 min).
(() => {
  if (!document.querySelector('[data-news-wait]')) return;
  const n = Number(sessionStorage.getItem('pulso-noticias-espera') || 0);
  if (n >= 30) { sessionStorage.removeItem('pulso-noticias-espera'); return; }
  setTimeout(() => { sessionStorage.setItem('pulso-noticias-espera', String(n + 1)); window.location.reload(); }, 8000);
})();
