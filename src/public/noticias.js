// Social > Notícias: enquanto a busca ou um carrossel está sendo feito, a página se atualiza sozinha (a cada 8 s, por até 4 min).
(() => {
  if (!document.querySelector('[data-news-wait]')) { sessionStorage.removeItem('pulso-noticias-espera'); return; }
  const n = Number(sessionStorage.getItem('pulso-noticias-espera') || 0);
  if (n >= 30) { sessionStorage.removeItem('pulso-noticias-espera'); return; }
  // não recarrega com uma janela aberta ou alguém escrevendo: espera e tenta de novo (a escolha e o foco não se perdem)
  const tick = () => {
    if (document.querySelector('dialog[open]') || document.activeElement?.closest('form')) { setTimeout(tick, 4000); return; }
    sessionStorage.setItem('pulso-noticias-espera', String(n + 1)); window.location.reload();
  };
  setTimeout(tick, 8000);
})();
