// Blog pulso.news: só o "Copiar link". Sem JavaScript o botão não aparece e o resto da página funciona igual.
document.querySelectorAll('[data-copy]').forEach((b) => {
  if (!navigator.clipboard) return;
  b.hidden = false;
  const t = b.querySelector('span'); let timer;
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); t.textContent = 'Link copiado'; } catch { t.textContent = 'Não copiou'; }
    clearTimeout(timer); timer = setTimeout(() => { t.textContent = 'Copiar link'; }, 3000);
  });
});
