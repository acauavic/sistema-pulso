// Carrossel da prévia (partials/post-preview.ejs): setas, miniaturas, teclado e o "2 de 7". A tira rola sozinha com o dedo.
(function () {
  const box = (el) => el.closest('[data-pv-carousel]');
  const track = (b) => b.querySelector('[data-pv-track]');
  const at = (t) => Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
  const show = (b, i) => {
    const thumbs = [...b.querySelectorAll('[data-pv-at]')]; const n = Math.max(0, Math.min(thumbs.length - 1, i));
    b.querySelector('[data-pv-pos]').textContent = `${n + 1} de ${thumbs.length}`;
    thumbs.forEach((x, k) => { if (k === n) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current'); });
    b.querySelector('[data-pv-full]').href = thumbs[n].dataset.full;
    b.querySelector('[data-pv-go="-1"]').disabled = n === 0; b.querySelector('[data-pv-go="1"]').disabled = n === thumbs.length - 1;
    const row = thumbs[n].parentElement; row.scrollLeft = thumbs[n].offsetLeft - row.offsetLeft - (row.clientWidth - thumbs[n].offsetWidth) / 2;
  };
  const go = (b, i) => {
    const t = track(b); const n = Math.max(0, Math.min(t.children.length - 1, i));
    t.scrollTo({ left: n * t.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); show(b, n); b.dataset.at = n;
  };
  const now = (b) => Number(b.dataset.at || 0);
  document.addEventListener('click', (e) => {
    const step = e.target.closest('[data-pv-go]'); if (step) return go(box(step), now(box(step)) + Number(step.dataset.pvGo));
    const th = e.target.closest('[data-pv-at]'); if (th) go(box(th), Number(th.dataset.pvAt));
    return undefined;
  });
  document.addEventListener('keydown', (e) => {
    if (!e.target.matches?.('[data-pv-track]') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault(); const b = box(e.target); go(b, now(b) + (e.key === 'ArrowRight' ? 1 : -1));
  });
  // arrastou com o dedo: a posição acompanha quando a tira para
  document.addEventListener('scroll', (e) => {
    const t = e.target; if (!t.matches?.('[data-pv-track]')) return;
    clearTimeout(t.pvTimer); t.pvTimer = setTimeout(() => { const b = box(t); b.dataset.at = at(t); show(b, at(t)); }, 90);
  }, true);
}());
