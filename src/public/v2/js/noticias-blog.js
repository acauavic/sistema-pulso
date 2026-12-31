// Notícias e Blog na interface nova: campo que aparece conforme a escolha, filtro da lista e o aviso de texto não salvo.
(() => {
  document.querySelectorAll('[data-nb-when]').forEach((form) => {
    const save = form.querySelector('[data-nb-when-save]'); const start = new URLSearchParams(new FormData(form)).toString();
    const draw = () => {
      form.querySelectorAll('[data-show]').forEach((el) => { const [name, list] = el.dataset.show.split('='); el.hidden = !list.split(' ').includes(form.querySelector(`[name="${name}"]:checked`)?.value); });
      if (save) save.hidden = new URLSearchParams(new FormData(form)).toString() === start;
    };
    form.addEventListener('change', draw); draw();
  });
  const seg = document.querySelector('[data-nb-filter]');
  if (seg) {
    const key = 'pulso-noticias-linha'; const opts = [...seg.querySelectorAll('[data-value]')];
    const pick = (v) => {
      opts.forEach((o) => o.setAttribute('aria-checked', String(o.dataset.value === v)));
      document.querySelectorAll('[data-line]').forEach((r) => { r.hidden = Boolean(v) && r.dataset.line !== v; });
      sessionStorage.setItem(key, v);
    };
    seg.addEventListener('click', (e) => { const o = e.target.closest('[data-value]'); if (o) pick(o.dataset.value); });
    const v = sessionStorage.getItem(key); if (v && opts.some((o) => o.dataset.value === v)) document.addEventListener('DOMContentLoaded', () => opts.find((o) => o.dataset.value === v).click());
  }
  const form = document.querySelector('[data-article]'); const out = document.querySelector('[data-nb-dirty]');
  form?.addEventListener('input', () => {
    if (out) out.textContent = 'Alterações não salvas';
    const n = parseInt(document.querySelector('[data-words-out]').textContent, 10) || 0; document.querySelector('[data-min-out]').textContent = Math.max(1, Math.round(n / 200));
  });
})();
