// Roteiros: aplica o tema antes de pintar (segue o sistema; a escolha da pessoa fica no aparelho).
(function () {
  var t = null;
  try { t = localStorage.getItem('rt-tema'); } catch (e) { /* sem armazenamento: segue o sistema */ }
  if (t !== 'light' && t !== 'dark') t = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  // A barra do navegador acompanha o tema (o observador cobre a troca manual e a do sistema).
  var pinta = function () {
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', document.documentElement.getAttribute('data-theme') === 'light' ? '#F2F2F7' : '#0F0F10');
  };
  pinta();
  document.addEventListener('DOMContentLoaded', pinta);
  new MutationObserver(pinta).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}());
