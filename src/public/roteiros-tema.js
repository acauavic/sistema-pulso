// Roteiros: aplica o tema antes de pintar (segue o sistema; a escolha da pessoa fica no aparelho).
(function () {
  var t = null;
  try { t = localStorage.getItem('rt-tema'); } catch (e) { /* sem armazenamento: segue o sistema */ }
  if (t !== 'light' && t !== 'dark') t = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
}());
