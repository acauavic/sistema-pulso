// "Enviar capa pronta" (corte e episódio): escolhe a imagem e manda direto (sem formulário). O botão leva o endereço em
// data-cover-upload; a frase ao lado (data-cover-upload-msg) mostra o andamento e o erro. Deu certo: a página volta com o aviso.
(function () {
  const csrf = document.querySelector('meta[name="csrf"]')?.content || '';
  const MAX = 12 * 1024 * 1024;
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cover-upload]');
    if (!btn) return;
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const msg = btn.parentElement.querySelector('[data-cover-upload-msg]');
      const say = (t, bad) => { if (msg) { msg.textContent = t; msg.classList.toggle('bad-text', Boolean(bad)); msg.classList.toggle('muted', !bad); } };
      if (file.size > MAX) { say('A imagem passa de 12 MB. Exporte em JPG.', true); return; }
      btn.classList.add('cover-upload-busy'); btn.setAttribute('aria-busy', 'true'); say('Enviando…');
      try {
        const res = await fetch(btn.dataset.coverUpload, { method: 'POST', headers: { 'x-csrf-token': csrf, 'Content-Type': file.type || 'application/octet-stream', Accept: 'application/json' }, body: file });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) throw new Error(json.error || 'Não deu para enviar a capa. Tente de novo.');
        say('Capa enviada.'); window.location.href = json.back || window.location.href;
      } catch (err) {
        say(err.message, true); btn.classList.remove('cover-upload-busy'); btn.removeAttribute('aria-busy');
      }
    });
    input.click();
  });
})();
