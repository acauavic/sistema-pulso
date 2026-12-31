// Automação no Instagram (janela de publicar): ao ligar e ao digitar a palavra, a chamada do Instagram passa a pedir essa palavra
// ("Comente PALAVRA e receba no direct..."); desligar volta a chamada que estava. Funciona em qualquer formulário com [data-auto-box].
(function () {
  const clean = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase().slice(0, 30);
  document.querySelectorAll('[data-auto-box]').forEach((box) => {
    const form = box.closest('form'); if (!form) return;
    const on = box.querySelector('[data-auto-on]'); const word = box.querySelector('[data-auto-word]'); const echo = box.querySelector('[data-auto-echo]');
    const cta = form.querySelector('[data-fill-cta="instagram"]');
    let before = cta ? cta.value : null; let wrote = null; // o que a automação escreveu na chamada: só isso ela desfaz
    const reason = box.getAttribute('data-auto-reason') || 'o link do episódio completo'; // o que a pessoa recebe, com o assunto do corte
    // o que fazer: o direct, a resposta no comentário ou os dois; só aparece o que vale
    const action = box.querySelector('[data-auto-action]');
    const shape = () => {
      if (!action) return;
      const only = action.value === 'resposta'; const pub = box.querySelector('[data-auto-public]');
      box.querySelector('[data-auto-dm]').hidden = only; box.querySelector('[data-auto-cta]').hidden = only; pub.hidden = action.value === 'dm';
      pub.querySelector('textarea').required = only && on.checked; // sem resposta escrita não há o que fazer
    };
    const sync = () => {
      const w = clean(word.value);
      if (echo) echo.textContent = w || 'PALAVRA';
      form.querySelectorAll('[data-auto-row]').forEach((row) => { // agenda em massa: a palavra de cada corte
        row.hidden = !on.checked || Boolean(action && action.value === 'resposta'); row.querySelector('[data-auto-row-word]').textContent = w || row.dataset.autoRow;
      });
      if (!cta) return;
      if (on.checked && w && !(action && action.value === 'resposta')) { if (cta.value !== wrote) before = cta.value; wrote = `Comente ${w} e receba no direct ${reason}.`; cta.value = wrote; }
      else if (wrote !== null && cta.value === wrote) { cta.value = before; wrote = null; }
    };
    // Novo post: o item escolhido é de episódio que ainda não estreou? Mostra o texto de antes da estreia.
    const pre = box.querySelector('[data-auto-pre]');
    if (pre && form.matches('[data-compose]')) {
      const days = JSON.parse(pre.dataset.premieres || '{}');
      const show = () => {
        const item = form.querySelector('input[type="radio"][data-episode]:checked'); const id = item && item.dataset.episode; const hit = Boolean(id) && id in days;
        pre.hidden = !hit; box.querySelector('[data-auto-after]').textContent = hit ? 'Mensagem depois da estreia' : 'Mensagem do direct';
        if (hit) pre.querySelector('[data-auto-pre-note]').textContent = days[id] ? `O episódio ainda não estreou: vai ao ar ${days[id]}.` : 'O episódio ainda não estreou e está sem data de veiculação: a linha com o dia não vai.';
      };
      form.addEventListener('change', (e) => { if (e.target.matches('input[type="radio"][data-episode]')) show(); }); show();
    }
    if (action) { action.addEventListener('change', () => { shape(); sync(); }); on.addEventListener('change', shape); shape(); }
    word.addEventListener('input', () => { word.value = word.value.toUpperCase(); sync(); });
    on.addEventListener('change', () => { if (on.checked) box.open = true; sync(); });
  });
  // "Sugerir variações com IA": acrescenta linhas ao campo, sem apagar o que já está escrito
  document.querySelectorAll('[data-ai-replies]').forEach((btn) => {
    const wrap = btn.closest('[data-auto-replies]'); const field = wrap.querySelector('textarea'); const status = wrap.querySelector('[data-ai-replies-status]'); const form = btn.closest('form');
    const lines = () => field.value.split('\n').map((l) => l.trim()).filter(Boolean);
    btn.addEventListener('click', async () => {
      if (lines().length >= 10) { status.textContent = 'Já são 10 variações. Apague alguma para trocar.'; return; }
      const item = form.querySelector('input[type="radio"][data-episode]:checked'); const title = form.querySelector('[data-ai-clip]');
      const act = form.querySelector('[data-auto-action], [name="action"]');
      const body = new URLSearchParams({ atual: field.value, acao: act ? act.value : '', corte: (item && item.dataset.clip) || (title && title.dataset.aiClip) || '', episodio: (item && item.dataset.episode) || '' });
      btn.disabled = true; status.textContent = 'Escrevendo…';
      try {
        const res = await fetch('/ia/respostas', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'x-csrf-token': document.querySelector('meta[name="csrf"]')?.content || '' }, body });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) throw new Error(out.error || 'A IA não respondeu agora. Tente de novo.');
        const had = lines(); const now = [...had, ...out.respostas.filter((r) => !had.includes(r))].slice(0, 10);
        field.value = now.join('\n'); field.rows = Math.min(10, Math.max(4, now.length)); field.dispatchEvent(new Event('input', { bubbles: true }));
        status.textContent = `${now.length - had.length} ${now.length - had.length === 1 ? 'variação nova' : 'variações novas'}. Edite ou apague o que quiser.`;
      } catch (err) { status.textContent = err.message; }
      btn.disabled = false;
    });
  });
})();
