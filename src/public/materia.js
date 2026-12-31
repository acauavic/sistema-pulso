// Studio > Blog > matéria: contadores, aviso de texto não salvo e envio da foto.
(() => {
  const form = document.querySelector('[data-article]');
  if (form) {
    const t = form.querySelector('[data-chars]'); const w = form.querySelector('[data-words]');
    const count = (s) => (s.replace(/\[([^[\]\n]+)\]\([^()\s]+\)/g, '$1').match(/[\p{L}\p{N}]+/gu) || []).length;
    const n = () => count(w.value) + count(form.elements.pratica.value);
    let dirty = form.hasAttribute('data-dirty');
    form.addEventListener('input', () => {
      dirty = true;
      form.querySelector('[data-chars-out]').textContent = `${t.value.length} de ${t.dataset.chars} caracteres`;
      document.querySelector('[data-words-out]').textContent = document.querySelector('[data-min-out]') ? n() : `${n()} palavras`;
    });
    form.querySelectorAll('[data-count]').forEach((el) => el.addEventListener('input', () => { el.closest('label').querySelector('[data-count-out]').textContent = `${el.value.length} de ${el.maxLength}`; }));
    form.addEventListener('submit', () => { dirty = false; });
    window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
  }
  // Inserir link: usa as palavras marcadas no texto, ou entra onde está o cursor
  const link = document.querySelector('[data-link-form]'); const text = form?.elements.texto;
  if (link && text) {
    let at = [0, 0]; let used = false; const err = link.querySelector('[data-link-error]');
    text.addEventListener('focus', () => { used = true; });
    const keep = () => { at = used || text.selectionEnd ? [text.selectionStart, text.selectionEnd] : [text.value.length, text.value.length]; };
    document.querySelector('[data-link-open]').addEventListener('click', () => { keep(); link.elements.palavras.value = text.value.slice(at[0], at[1]).replace(/\s+/g, ' ').trim(); link.elements.endereco.value = ''; err.hidden = true; });
    link.addEventListener('click', (e) => {
      const b = e.target.closest('[data-link-pick]'); if (!b) return;
      link.elements.endereco.value = b.dataset.linkPick; link.querySelectorAll('[data-link-pick]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (!link.elements.palavras.value) link.elements.palavras.focus();
    });
    link.addEventListener('submit', (e) => {
      e.preventDefault();
      const words = link.elements.palavras.value.replace(/[[\]\n]/g, ' ').replace(/\s+/g, ' ').trim(); const url = link.elements.endereco.value.trim().replace(/\(/g, '%28').replace(/\)/g, '%29');
      if (!words || !(/^https?:\/\/[^\s<>"]+\.[^\s<>"]+$/i.test(url) || /^\/[a-z0-9][a-z0-9/-]*$/i.test(url))) { err.textContent = words ? 'Endereço inválido. Cole o link completo, como https://…' : 'Escreva as palavras que viram o link.'; err.hidden = false; return; }
      const raw = text.value.slice(at[0], at[1]); const pre = raw.match(/^\s*/)[0]; const post = raw.trim() ? raw.match(/\s*$/)[0] : '';
      text.setRangeText(`${pre}[${words}](${url})${post}`, at[0], at[1], 'end');
      text.dispatchEvent(new Event('input', { bubbles: true })); link.closest('dialog').close(); text.focus();
    });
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
