// Janela "Foto" (partials/image-picker.ejs): busca com licença, geração por IA e uso da escolhida. A primeira abertura pede a sugestão
// (termos e cena) e já busca. Na matéria e na notícia a página recarrega; no editor de capas, sai o evento "pulso:imagem".
(() => {
  const box = document.querySelector('[data-images]'); if (!box) return;
  const $ = (s) => box.querySelector(s); const alvo = box.dataset.images;
  const csrf = document.querySelector('meta[name="csrf"]')?.content || document.querySelector('[name=_csrf]')?.value || '';
  const grid = $('[data-img-grid]'); const status = $('[data-img-status]'); const input = $('[data-img-search] input'); const apply = $('[data-img-apply]'); const err = $('[data-img-error]');
  let started = false; let picked = null; let alt = ''; let run = 0;
  const post = async (url, data) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'x-csrf-token': csrf }, body: new URLSearchParams({ alvo, ...data }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) throw new Error(json.error || 'Não deu certo agora. Tente de novo.');
    return json;
  };
  const say = (e) => (e instanceof TypeError ? 'Sem conexão. Tente de novo.' : e.message);

  function pick(p) {
    picked = p; err.hidden = true; apply.disabled = !p; $('[data-img-picked]').hidden = !p;
    if (!p) return;
    $('[data-img-credit]').textContent = p.credit;
    const a = $('[data-img-page]'); a.hidden = !p.page; if (p.page) a.href = p.page;
    const d = $('[data-img-alt]'); if (d && !d.dataset.touched) d.value = p.made ? alt : ''; // foto de banco: quem escolheu descreve o que vê
  }
  $('[data-img-alt]')?.addEventListener('input', (e) => { e.target.dataset.touched = '1'; });

  async function search(q) {
    const n = run += 1; input.value = q; grid.textContent = ''; grid.setAttribute('aria-busy', 'true'); status.hidden = false; status.textContent = 'Procurando fotos com licença…'; if (picked && !picked.made) pick(null);
    box.querySelectorAll('[data-img-chips] button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === q)));
    try {
      const res = await fetch(`/imagens/buscar?${new URLSearchParams({ alvo, q })}`, { headers: { Accept: 'application/json' } });
      const json = await res.json().catch(() => ({}));
      if (n !== run) return;
      if (!res.ok || !json.ok) throw new Error(json.error || 'A busca não respondeu. Tente de novo.');
      status.textContent = json.results.length ? 'Fotos com licença para uso comercial. O crédito entra sozinho na peça.' : 'Nenhuma foto com licença para isso. Tente uma palavra mais simples, em inglês, ou gere com IA.';
      json.results.forEach((r) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'img-opt'; b.setAttribute('aria-pressed', 'false'); b.title = r.title; b.setAttribute('aria-label', `${r.title}. ${r.credit}`);
        const img = document.createElement('img'); img.src = `/imagens/previa?t=${encodeURIComponent(r.token)}`; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.addEventListener('error', () => { if (picked?.t === r.token) pick(null); b.remove(); });
        const cap = document.createElement('span'); cap.className = 'mono small'; cap.textContent = r.license; b.append(img, cap);
        b.addEventListener('click', () => { grid.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); pick({ t: r.token, credit: r.credit, page: r.page }); });
        grid.append(b);
      });
    } catch (e) { if (n === run) status.textContent = say(e); } finally { if (n === run) grid.removeAttribute('aria-busy'); }
  }
  $('[data-img-search]').addEventListener('submit', (e) => { e.preventDefault(); if (input.value.trim()) search(input.value.trim()); });

  async function start() {
    if (started) return; started = true;
    try {
      const s = await post('/imagens/sugestao', {}); alt = s.alt || '';
      const scene = $('[data-img-scene]'); if (!scene.value) scene.value = s.scene || '';
      if (s.iaOff) { const o = $('[data-img-off]'); o.textContent = s.iaOff; o.hidden = false; $('[data-img-make]').disabled = true; }
      const chips = $('[data-img-chips]');
      (s.searches || []).forEach((q) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm ghost'; b.textContent = q; b.addEventListener('click', () => search(q)); chips.append(b); });
      chips.hidden = !chips.children.length;
      if (!input.value && s.searches?.[0]) await search(s.searches[0]); else if (!run) status.textContent = '';
    } catch (e) { started = false; status.textContent = say(e); }
  }
  document.querySelectorAll('[data-modal-open="modal-foto"], [data-modal-trigger="modal-foto"]').forEach((b) => b.addEventListener('click', start));

  const tabs = [...box.querySelectorAll('[data-img-tab]')];
  tabs.forEach((t) => t.addEventListener('click', () => {
    tabs.forEach((x) => { x.classList.toggle('on', x === t); x.setAttribute('aria-selected', String(x === t)); });
    box.querySelectorAll('[data-img-pane]').forEach((p) => { p.hidden = p.dataset.imgPane !== t.dataset.imgTab; });
    $('[data-img-use]').hidden = t.dataset.imgTab === 'envio';
    pick(t.dataset.imgTab === 'ia' ? made : null); if (t.dataset.imgTab === 'busca') grid.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  }));

  let made = null; const make = $('[data-img-make]'); const real = $('[data-img-real]');
  box.querySelectorAll('[name=estilo]').forEach((r) => r.addEventListener('change', () => { real.hidden = box.querySelector('[name=estilo]:checked').value !== 'foto' || alvo.startsWith('blog:'); }));
  make.addEventListener('click', async () => {
    const st = $('[data-img-make-status]'); make.disabled = true; apply.disabled = true; st.classList.remove('bad-text'); st.textContent = 'Desenhando. Leva de 10 a 40 segundos…';
    try {
      const r = await post('/imagens/gerar', { cena: $('[data-img-scene]').value, estilo: box.querySelector('[name=estilo]:checked').value });
      const fig = $('[data-img-made]'); const img = fig.querySelector('img'); img.width = r.w; img.height = r.h; img.src = r.src; fig.hidden = false;
      made = { made: true, imagem: r.id, credit: r.credit }; st.textContent = ''; make.querySelector('span').textContent = 'Gerar outra';
      if (!$('[data-img-pane="ia"]').hidden) pick(made);
    } catch (e) { st.textContent = say(e); st.classList.add('bad-text'); apply.disabled = !picked; } finally { make.disabled = false; }
  });

  apply.addEventListener('click', async () => {
    if (!picked) return;
    const label = apply.textContent; apply.disabled = true; apply.textContent = 'Colocando…'; err.hidden = true;
    try {
      const r = await post('/imagens/usar', { ...(picked.made ? { imagem: picked.imagem } : { t: picked.t }), descricao: $('[data-img-alt]')?.value || '', tambem: $('[data-img-also]')?.checked ? '1' : '0' });
      if (!r.frame) { window.location.reload(); return; }
      window.dispatchEvent(new CustomEvent('pulso:imagem', { detail: r })); box.close();
    } catch (e) { err.textContent = say(e); err.hidden = false; }
    apply.disabled = false; apply.textContent = label;
  });
})();
