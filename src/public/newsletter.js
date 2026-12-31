// Newsletter no Studio: o editor em blocos (arrastar, soltar, salvar sozinho, prévia ao lado, sugestões da IA),
// o acompanhamento do envio e duas confirmações condicionais. Carregado só nas telas da newsletter.
(function () {
  'use strict';
  const csrf = document.querySelector('meta[name="csrf"]')?.content || '';
  const post = (url, data) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'x-csrf-token': csrf }, body: new URLSearchParams(data) })
    .then((r) => r.json().catch(() => ({ ok: false, error: 'O servidor não respondeu direito. Tente de novo.' })));

  // ---------------------------------------------------------------- confirmações
  // <form data-confirm-when="quando=agora" data-confirm="…">: só pergunta quando o campo tem aquele valor (o app.js pergunta sempre).
  document.querySelectorAll('form[data-confirm-when]').forEach((form) => {
    const text = form.getAttribute('data-confirm'); const [name, value] = form.dataset.confirmWhen.split('=');
    form.removeAttribute('data-confirm');
    form.addEventListener('submit', (e) => { const el = form.elements[name]; if (el && el.value === value && !window.confirm(text)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  });
  document.querySelectorAll('button[data-confirm-click]').forEach((b) => b.addEventListener('click', (e) => { if (!window.confirm(b.dataset.confirmClick)) e.preventDefault(); }));

  // ---------------------------------------------------------------- envio em andamento: a página se atualiza sozinha
  if (document.querySelector('[data-nl-live="1"]')) setTimeout(() => { if (!document.querySelector('dialog[open]')) window.location.reload(); }, 6000);

  // ---------------------------------------------------------------- o editor
  const root = document.querySelector('[data-nl-editor]');
  if (!root) return;
  const locked = root.hasAttribute('data-locked');
  const list = root.querySelector('[data-nl-blocks]');
  const subject = root.querySelector('[data-nl-subject]'); const preheader = root.querySelector('[data-nl-preheader]');
  const state = root.querySelector('[data-nl-state]'); const frame = root.querySelector('[data-nl-frame]'); const box = root.querySelector('[data-nl-box]');
  const empty = root.querySelector('[data-nl-empty]'); const total = root.querySelector('[data-nl-total]'); const count = root.querySelector('[data-nl-count]');
  const blocksOf = () => [...list.querySelectorAll(':scope > [data-nl-block]')];
  const newId = () => `b${Math.random().toString(36).slice(2, 9).padEnd(7, '0')}`;

  // O que cada bloco vale agora, lido dos campos.
  function read(li) {
    const b = { id: li.dataset.id, tipo: li.dataset.tipo, off: li.classList.contains('off') };
    li.querySelectorAll('[data-k]').forEach((el) => {
      if (el.hasAttribute('data-list')) b[el.dataset.k] = [...el.querySelectorAll('.nl-picked > li')].map((x) => Number(x.dataset.id));
      else b[el.dataset.k] = el.hasAttribute('data-int') ? (Number(el.value) || null) : el.value;
    });
    return b;
  }
  // O resumo ao lado do nome do bloco: o começo do texto, ou o que foi escolhido.
  function summarize(li) {
    const out = li.querySelector('[data-nl-sum]'); if (!out) return;
    let text = '';
    const sel = li.querySelector('select[data-int]'); if (sel && sel.value) text = sel.selectedOptions[0].textContent;
    const picked = li.querySelectorAll('.nl-picked > li'); if (!text && picked.length) text = `${picked.length} ${picked.length === 1 ? 'matéria' : 'matérias'}`;
    if (!text) { const f = [...li.querySelectorAll('input[data-k]:not([type=url]), textarea[data-k]')].find((el) => el.value.trim()); if (f) text = f.value.trim(); }
    if (!text && li.querySelector('.nl-list')) text = 'nenhuma matéria escolhida';
    out.textContent = text.replace(/\s+/g, ' ').slice(0, 70);
  }
  function refresh() {
    const n = blocksOf().length; if (total) total.textContent = n; if (empty) empty.hidden = n > 0;
    blocksOf().forEach(summarize);
    if (count && subject) { const len = subject.value.trim().length; count.textContent = len ? `${len} caracteres${len > 60 ? ' · no celular aparece até uns 40' : ''}` : ''; }
    const s = root.querySelector('[data-nl-inbox-subject]'); if (s && subject) s.textContent = subject.value.trim() || 'Assunto da edição';
    const p = root.querySelector('[data-nl-inbox-pre]'); if (p && preheader) p.textContent = preheader.value.trim();
  }
  refresh();
  if (locked) { root.querySelectorAll('.nl-edit-main input, .nl-edit-main textarea, .nl-edit-main select, .nl-edit-main button:not([data-nl-toggle])').forEach((el) => { el.disabled = true; }); list.querySelectorAll('[draggable]').forEach((el) => el.setAttribute('draggable', 'false')); }

  // ---------------------------------------------------------------- salvar sozinho
  let timer = null; let saving = false; let again = false; let dirty = false; let view = 'cel'; let version = root.dataset.version || ''; let stale = false;
  const say = (text, bad) => { if (state) { state.textContent = text; state.classList.toggle('bad-text', Boolean(bad)); } };
  const payload = () => ({ assunto: subject ? subject.value : '', previa: preheader ? preheader.value : '', blocos: JSON.stringify(blocksOf().map(read)), versao: version });
  function showPreview() {
    if (!frame) return;
    const url = `${root.dataset.preview}?${view === 'txt' ? 'texto=1&' : ''}t=${Date.now()}`;
    let y = 0; try { y = frame.contentWindow.scrollY || 0; } catch { /* outra origem: sem posição */ }
    frame.addEventListener('load', () => { try { frame.contentWindow.scrollTo(0, y); } catch { /* idem */ } }, { once: true });
    try { frame.contentWindow.location.replace(url); } catch { frame.src = url; }
  }
  async function save() {
    if (locked) return true;
    if (stale) return false; // outra pessoa mudou a edição: não salva por cima; a tela pede para recarregar
    if (saving) { again = true; return false; }
    saving = true; clearTimeout(timer); say('Salvando…');
    let ok = false;
    try {
      const r = await post(root.dataset.save, payload());
      if (r.ok) {
        ok = true; dirty = again; if (r.versao) version = r.versao;
        const hh = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        say(r.back ? `Salvo às ${hh}. Como o conteúdo mudou, a edição voltou para a montagem e precisa de nova aprovação.` : `Salvo às ${hh}${r.blocking ? ` · ${r.blocking} ${r.blocking === 1 ? 'item trava' : 'itens travam'} a aprovação` : ''}`);
        const badge = document.querySelector('[data-nl-status]'); if (badge && r.back) { badge.textContent = 'em montagem'; badge.className = 'badge b-amber'; }
        showPreview();
      } else { if (r.conflict) stale = true; say(r.error || 'Não deu para salvar. Tente de novo.', true); }
    } catch { say('Sem conexão: o que você mudou ainda não foi salvo. Tento de novo quando você mexer.', true); }
    saving = false;
    if (again) { again = false; return save(); }
    return ok;
  }
  const touch = (now) => { if (locked || stale) return; dirty = true; refresh(); clearTimeout(timer); timer = setTimeout(save, now ? 150 : 900); };
  root.addEventListener('input', (e) => { if (e.target.closest('[data-nl-subject], [data-nl-preheader], [data-k]')) touch(); });
  root.addEventListener('change', (e) => { if (e.target.matches('select[data-k]')) touch(true); });
  window.addEventListener('pagehide', () => { if (dirty && !locked && !stale) fetch(root.dataset.save, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-csrf-token': csrf }, body: new URLSearchParams(payload()) }).catch(() => {}); });
  const next = root.querySelector('[data-nl-next]');
  if (next) next.addEventListener('click', async (e) => { if (!dirty && !saving) return; e.preventDefault(); if (await save()) window.location.href = next.href; });

  // ---------------------------------------------------------------- prévia: celular, computador, só texto
  root.querySelectorAll('[data-nl-view]').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.nlView; root.querySelectorAll('[data-nl-view]').forEach((x) => x.classList.toggle('on', x === b));
    box.classList.toggle('cel', view === 'cel'); box.classList.toggle('pc', view === 'pc'); box.classList.toggle('txt', view === 'txt'); showPreview();
  }));
  const toBlock = (id) => { try { const el = frame.contentDocument.getElementById(`b-${id}`); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch { /* prévia ainda carregando */ } };

  // ---------------------------------------------------------------- ações do bloco
  function open(li, on) {
    const body = li.querySelector('.nl-block-body'); const btn = li.querySelector('[data-nl-toggle]');
    const show = on === undefined ? body.hidden : on;
    body.hidden = !show; btn.setAttribute('aria-expanded', String(show)); li.classList.toggle('open', show);
    if (show) toBlock(li.dataset.id);
  }
  function move(li, dir) {
    const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling; if (!sib) return;
    if (dir < 0) list.insertBefore(li, sib); else list.insertBefore(sib, li);
    touch(true);
  }
  function add(tipo, before) {
    const tpl = root.querySelector(`template[data-nl-tpl="${tipo}"]`); if (!tpl) return null;
    if (blocksOf().length >= 30) { say('A edição chegou ao limite de 30 blocos.', true); return null; }
    const li = tpl.content.firstElementChild.cloneNode(true); li.dataset.id = newId();
    list.insertBefore(li, before || null); open(li, true); touch(true);
    const first = li.querySelector('.nl-block-body input, .nl-block-body textarea, .nl-block-body select'); if (first) first.focus({ preventScroll: true });
    li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return li;
  }
  root.addEventListener('click', (e) => {
    const t = e.target; const li = t.closest('[data-nl-block]');
    const chip = t.closest('[data-nl-add]'); if (chip && !locked) { add(chip.dataset.nlAdd); return; }
    if (!li) return;
    if (t.closest('[data-nl-toggle]')) { open(li); return; }
    if (locked) return;
    if (t.closest('[data-nl-up]')) move(li, -1);
    else if (t.closest('[data-nl-down]')) move(li, 1);
    else if (t.closest('[data-nl-eye]')) { const off = li.classList.toggle('off'); const b = t.closest('[data-nl-eye]'); b.setAttribute('aria-pressed', String(off)); b.setAttribute('aria-label', off ? 'Mostrar no e-mail' : 'Esconder do e-mail'); touch(true); }
    else if (t.closest('[data-nl-remove]')) { if (window.confirm('Tirar este bloco da edição? O texto que estava nele se perde.')) { li.remove(); touch(true); } }
    else if (t.closest('[data-list-remove]')) { t.closest('.nl-picked > li').remove(); touch(true); }
    else if (t.closest('[data-list-up]')) { const row = t.closest('.nl-picked > li'); if (row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling); touch(true); }
    else if (t.closest('[data-list-down]')) { const row = t.closest('.nl-picked > li'); if (row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row); touch(true); }
  });
  // Acrescentar matéria à lista do Resumão ou das Duas colunas.
  root.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-list-add]'); if (!sel || !sel.value) return;
    const wrap = sel.closest('[data-list]'); const ul = wrap.querySelector('.nl-picked'); const max = Number(wrap.dataset.max) || 8;
    const id = sel.value; const label = sel.selectedOptions[0].textContent; sel.value = '';
    if (ul.querySelector(`li[data-id="${id}"]`)) return;
    if (ul.children.length >= max) { say(`Este bloco leva até ${max} matérias.`, true); return; }
    const row = document.createElement('li'); row.dataset.id = id;
    const name = document.createElement('span'); name.textContent = label; row.appendChild(name);
    const acts = document.createElement('span'); acts.className = 'nl-acts';
    [['data-list-up', 'Subir', '↑'], ['data-list-down', 'Descer', '↓'], ['data-list-remove', 'Tirar', '×']].forEach(([attr, lbl, ch]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn'; b.setAttribute(attr, ''); b.setAttribute('aria-label', lbl); b.textContent = ch; acts.appendChild(b); });
    row.appendChild(acts); ul.appendChild(row); touch(true);
  });

  // ---------------------------------------------------------------- arrastar e soltar (blocos da lista e blocos novos da paleta)
  let drag = null; // { li } ou { tipo }
  const marker = document.createElement('li'); marker.className = 'nl-drop'; marker.setAttribute('aria-hidden', 'true');
  const clear = () => { marker.remove(); list.classList.remove('dragging'); blocksOf().forEach((x) => x.classList.remove('moving')); drag = null; };
  root.addEventListener('dragstart', (e) => {
    if (locked) return;
    const chip = e.target.closest && e.target.closest('[data-nl-add]'); const li = e.target.closest && e.target.closest('[data-nl-block]');
    if (chip) drag = { tipo: chip.dataset.nlAdd };
    else if (li && !e.target.closest('input, textarea, select')) { drag = { li }; li.classList.add('moving'); }
    else return;
    e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', 'bloco'); } catch { /* alguns navegadores recusam */ }
    list.classList.add('dragging');
  });
  // Campo de texto dentro de um bloco não arrasta o bloco (senão não dá para selecionar o texto).
  root.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-nl-block]'); if (li && !locked) li.setAttribute('draggable', e.target.closest('input, textarea, select, .nl-block-body') ? 'false' : 'true'); });
  list.addEventListener('dragover', (e) => {
    if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const over = [...list.querySelectorAll(':scope > [data-nl-block]:not(.moving)')].find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    list.insertBefore(marker, over || null);
  });
  list.addEventListener('drop', (e) => {
    if (!drag) return; e.preventDefault();
    const before = marker.parentNode === list ? marker.nextElementSibling : null; const d = drag; clear();
    if (d.li) { if (before !== d.li) list.insertBefore(d.li, before); touch(true); } else add(d.tipo, before);
  });
  root.addEventListener('dragend', clear);

  // ---------------------------------------------------------------- sugestões da IA: a pessoa escolhe com um toque
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-nl-ia]'); if (!btn || locked) return;
    const wrap = btn.closest('[data-nl-ia-box]'); const status = wrap.querySelector('[data-nl-ia-status]'); const out = wrap.querySelector('[data-nl-ia-options]');
    const li = btn.closest('[data-nl-block]');
    const target = btn.dataset.target === 'subject' ? subject : btn.dataset.target === 'preheader' ? preheader : li && li.querySelector(`[data-k="${btn.dataset.target}"]`);
    if (!target) return;
    btn.disabled = true; status.textContent = 'Pensando…'; out.textContent = '';
    if (dirty) await save();
    let r; try { r = await post(root.dataset.ia, { campo: btn.dataset.nlIa }); } catch { r = { ok: false, error: 'Sem conexão. Tente de novo.' }; }
    btn.disabled = false;
    if (!r.ok || !(r.opcoes || []).length) { status.textContent = r.error || 'A IA não trouxe sugestão agora. Tente de novo.'; return; }
    status.textContent = 'Toque numa para usar:';
    r.opcoes.forEach((text) => { const o = document.createElement('button'); o.type = 'button'; o.className = 'nl-ia-option'; o.textContent = text;
      o.addEventListener('click', () => { const before = target.value; target.value = text; status.textContent = ''; out.textContent = '';
        if (before.trim() && before !== text) { const undo = document.createElement('button'); undo.type = 'button'; undo.className = 'link small'; undo.textContent = 'desfazer'; undo.addEventListener('click', () => { target.value = before; undo.remove(); touch(true); }); status.appendChild(undo); }
        touch(true); });
      out.appendChild(o); });
  });
}());
