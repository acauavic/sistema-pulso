// Studio > Blog > matéria: contadores, aviso de texto não salvo e envio da foto.
(() => {
  const form = document.querySelector('[data-article]');
  if (form) {
    const t = form.querySelector('[data-chars]'); const w = form.querySelector('[data-words]');
    const count = (s) => (s.match(/[\p{L}\p{N}]+/gu) || []).length;
    const n = () => count(w.value) + count(form.elements.pratica.value);
    let dirty = form.hasAttribute('data-dirty');
    form.addEventListener('input', () => {
      dirty = true;
      form.querySelector('[data-chars-out]').textContent = `${t.value.length} de ${t.dataset.chars} caracteres`;
      document.querySelector('[data-words-out]').textContent = document.querySelector('[data-min-out]') ? n() : `${n()} palavras`;
    });
    form.addEventListener('submit', () => { dirty = false; });
    window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
  }
  const photo = document.querySelector('[data-blog-photo]');
  photo?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const st = photo.querySelector('[data-photo-status]'); const b = photo.querySelector('[type=submit]'); const f = photo.elements.arquivo.files[0];
    const say = (m, bad) => { st.textContent = m; st.classList.toggle('bad-text', Boolean(bad)); };
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { say('A foto passa de 8 MB. Envie uma menor.', true); return; }
    b.disabled = true; say('Enviando…');
    try {
      const q = new URLSearchParams({ credito: photo.elements.credito.value, descricao: photo.elements.descricao.value });
      const res = await fetch(`${photo.dataset.blogPhoto}?${q}`, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-csrf-token': document.querySelector('meta[name="csrf"]')?.content || document.querySelector('[name=_csrf]').value }, body: f });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'A foto não foi enviada. Tente de novo.');
      window.location.reload();
    } catch (err) { b.disabled = false; say(err instanceof TypeError ? 'Sem conexão. Tente de novo.' : err.message, true); }
  });
})();
