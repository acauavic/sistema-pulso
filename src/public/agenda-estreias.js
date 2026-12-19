// Ajustar agenda (/calendario/estreias). Em cima, o plano (trocar, empurrar, alertas), que também roda no Node para os testes;
// embaixo, a tela: arrastar, "Mudar data", desfazer, revisar e salvar.
(function (root, factory) {
  const plan = factory();
  if (typeof module === 'object' && module.exports) module.exports = plan;
  else if (root.document) root.addEventListener('DOMContentLoaded', () => ui(plan));

  function ui(P) {
    const box = document.querySelector('[data-estreias]');
    if (!box) return;
    const data = JSON.parse(box.dataset.estreias);
    const items = data.items; const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
    const start = Object.fromEntries(items.map((i) => [i.key, i.day]));
    let days = { ...start }; const past = []; const warned = new Set(); let saved = false;
    const $ = (s, r = box) => r.querySelector(s);
    const dlg = (id) => document.getElementById(id);
    const csrf = document.querySelector('meta[name="csrf"]')?.content || '';
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const nameOf = (i) => `${i.label} ${i.title}`;
    const changed = () => items.filter((i) => days[i.key] !== start[i.key]);
    const postsText = (i) => `${i.posts.n} ${i.posts.n === 1 ? 'post agendado' : 'posts agendados'} ${i.posts.first === i.posts.last ? `para ${P.label(i.posts.first)}` : `de ${P.label(i.posts.first)} a ${P.label(i.posts.last)}`}`;
    const postsLink = (i) => { const a = el('a', '', 'ver os posts'); a.href = `/conteudo?vista=agenda&periodo=semana&dia=${i.posts.first}`; a.target = '_blank'; a.rel = 'noopener'; return a; };
    const say = (t) => { $('[data-est-live]').textContent = t; };

    // ---- lista
    function card(i) {
      const c = $('[data-est-card]', document).content.firstElementChild.cloneNode(true);
      const moved = days[i.key] !== start[i.key]; const late = !i.fixed && days[i.key] && days[i.key] < data.today;
      c.dataset.key = i.key; c.draggable = !i.fixed; c.classList.toggle('is-fixed', Boolean(i.fixed)); c.classList.toggle('is-moved', moved);
      $('[data-c-meta]', c).textContent = [data.tags[i.project] && `[ ${data.tags[i.project]} ]`, i.label, i.state, late ? 'ATRASADO' : '', i.sponsors.join(', ')].filter(Boolean).join(' · ').toUpperCase();
      if (late) $('[data-c-meta]', c).classList.add('bad-text');
      const a = $('[data-c-title]', c); a.textContent = i.title; a.href = i.url; a.draggable = false;
      const was = $('[data-c-was]', c); was.hidden = !moved; was.textContent = start[i.key] ? `era ${P.label(start[i.key])}` : 'estava sem data';
      const posts = $('[data-c-posts]', c);
      if (i.posts && !i.fixed) {
        posts.hidden = false; posts.classList.toggle('warn', moved);
        posts.textContent = moved ? `${postsText(i)}: continuam nesses dias · ` : postsText(i);
        if (moved) posts.append(postsLink(i));
      }
      const b = $('[data-c-move]', c); b.hidden = Boolean(i.fixed); b.setAttribute('aria-label', `Mudar a data de ${nameOf(i)}`);
      return c;
    }
    function render(focusKey) {
      const list = $('[data-est-list]'); list.textContent = '';
      $('[data-est-empty]').hidden = items.length > 0;
      const none = items.filter((i) => !days[i.key]);
      if (none.length) {
        const s = el('section', 'est-month'); s.append(el('h2', 'mono', 'Sem data de estreia'));
        const w = el('div', 'est-none'); none.forEach((i) => w.append(card(i))); s.append(w); list.append(s);
      }
      let month = ''; let sec = null;
      for (const day of P.rows(items, days, data.usual, data.today)) {
        if (day.slice(0, 7) !== month) { month = day.slice(0, 7); sec = el('section', 'est-month'); sec.append(el('h2', 'mono', P.month(day))); list.append(sec); }
        const here = items.filter((i) => days[i.key] === day);
        const row = el('div', 'est-row'); row.dataset.day = day; row.classList.toggle('is-past', day < data.today);
        const d = el('span', 'est-day mono', P.label(day)); row.append(d);
        const cell = el('div', 'est-cell');
        if (here.length) here.forEach((i) => cell.append(card(i))); else cell.append(el('span', 'small muted est-open', 'vago'));
        row.append(cell); sec.append(row);
      }
      const n = changed().length;
      $('[data-est-bar]').hidden = !past.length && !n;
      $('[data-est-count]').textContent = n === 1 ? '1 MUDANÇA' : `${n} MUDANÇAS`;
      $('[data-est-undo]').disabled = !past.length; $('[data-est-review]').disabled = !n; $('[data-est-reset]').hidden = !n;
      if (focusKey) $(`[data-key="${focusKey}"] [data-c-move]`)?.focus();
    }
    function apply(next, key) {
      past.push(days); days = next; render(key);
      const i = byKey[key]; say(`${nameOf(i)} agora em ${P.label(days[key])}. ${changed().length} mudanças para salvar.`);
    }

    // ---- soltar: dia vago muda na hora; ocupado, ou com posts agendados, pergunta antes
    let pending = null;
    function tryMove(key, day) {
      const i = byKey[key];
      if (!i || i.fixed || !day || day === days[key]) return;
      if (day < data.today) { say('Esse dia já passou.'); return; }
      const others = items.filter((o) => o.key !== key && o.project === i.project && days[o.key] === day);
      const free = others.filter((o) => !o.fixed);
      const askPosts = i.posts && !warned.has(key);
      if (!others.length && !askPosts) return void apply({ ...days, [key]: day }, key);
      pending = { key, day, other: free[0] && free[0].key };
      const d = dlg('est-soltar');
      $('[data-d-title]', d).textContent = others.length ? `${P.label(day).replace(/^./, (c) => c.toUpperCase())} já tem ${nameOf(others[0])}` : `${i.label} tem posts agendados`;
      const notes = $('[data-d-notes]', d); notes.textContent = '';
      const note = (x) => { const p = el('p', 'notice m-0', `${nameOf(x)} tem ${postsText(x)}. Eles não mudam de dia junto com o episódio: confira se ainda fazem sentido · `); p.append(postsLink(x)); notes.append(p); };
      if (i.posts) note(i);
      free.filter((o) => o.posts).forEach(note);
      if (others.length && !free.length) notes.append(el('p', 'small muted m-0', 'Esse episódio já foi publicado e fica onde está.'));
      const show = (k, on) => { $(`[data-d-do="${k}"]`, d).hidden = !on; };
      show('trocar', Boolean(free.length && days[key] && days[key] >= data.today)); show('empurrar', Boolean(free.length)); show('mover', !others.length); show('juntos', Boolean(others.length));
      if (free.length) $('[data-d-swap]', d).textContent = `Trocar os dois: ${free[0].label} vai para ${days[key] ? P.label(days[key]) : ''}`;
      d.showModal();
    }
    dlg('est-soltar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-d-do]'); if (!b || !pending) return;
      const { key, day, other } = pending; const how = b.dataset.dDo; pending = null; dlg('est-soltar').close();
      if (byKey[key].posts) warned.add(key);
      if (how === 'trocar') apply({ ...days, [key]: day, [other]: days[key] }, key);
      else if (how === 'empurrar') apply(P.push(items, days, key, day), key);
      else apply({ ...days, [key]: day }, key);
    });

    // ---- arrastar
    let drag = null;
    const over = (row) => box.querySelectorAll('.est-row.over').forEach((r) => r !== row && r.classList.remove('over'));
    box.addEventListener('dragstart', (e) => { const c = e.target.closest?.('.est-card'); if (!c || !c.draggable) return; drag = c.dataset.key; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag); });
    box.addEventListener('dragend', () => { box.querySelector('.dragging')?.classList.remove('dragging'); over(null); drag = null; });
    box.addEventListener('dragover', (e) => { const r = drag && e.target.closest('.est-row'); over(r); if (!r || r.classList.contains('is-past')) return; e.preventDefault(); r.classList.add('over'); });
    box.addEventListener('drop', (e) => { const r = drag && e.target.closest('.est-row'); if (!r) return; e.preventDefault(); const k = drag; over(null); tryMove(k, r.dataset.day); });

    // ---- mudar data (toque e teclado)
    let editing = null;
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c-move]'); if (!b) return;
      const i = byKey[b.closest('.est-card').dataset.key]; const d = dlg('est-mudar'); editing = i.key;
      $('[data-m-title]', d).textContent = nameOf(i);
      const input = $('input[name="dia"]', d); input.min = data.today; input.value = days[i.key] && days[i.key] >= data.today ? days[i.key] : '';
      const wrap = $('[data-m-free]', d); wrap.textContent = '';
      P.free(items, days, i.project, data.usual, data.today).slice(0, 4).forEach((x) => { const f = el('button', 'cal-chip', P.label(x)); f.type = 'button'; f.addEventListener('click', () => { d.close(); tryMove(editing, x); }); wrap.append(f); });
      $('[data-m-free-box]', d).hidden = !wrap.childElementCount;
      d.showModal();
    });
    $('[data-est-form]', document).addEventListener('submit', (e) => { e.preventDefault(); const v = e.target.elements.dia.value; dlg('est-mudar').close(); tryMove(editing, v); });

    // ---- desfazer, revisar, salvar
    $('[data-est-undo]').addEventListener('click', () => { if (past.length) { days = past.pop(); render(); say('Desfeito.'); } });
    $('[data-est-reset]').addEventListener('click', () => { past.push(days); days = { ...start }; render(); say('Mudanças descartadas. Use Desfazer para trazer de volta.'); });
    $('[data-est-review]').addEventListener('click', () => {
      const d = dlg('est-revisar'); const list = $('[data-r-list]', d); list.textContent = '';
      const todo = changed().sort((a, b) => days[a.key].localeCompare(days[b.key]));
      for (const i of todo) {
        const li = el('li'); li.append(el('strong', '', nameOf(i)), el('span', 'mono small', `${start[i.key] ? P.label(start[i.key]) : 'sem data'} → ${P.label(days[i.key])}`));
        for (const w of P.alerts(i, items, days, data.usual)) { const p = el('p', 'notice small m-0', w.text); if (w.kind === 'posts') { p.append(' · ', postsLink(i)); } li.append(p); }
        list.append(li);
      }
      $('[data-r-error]', d).hidden = true;
      $('[data-r-save]', d).textContent = todo.length === 1 ? 'Salvar 1 mudança' : `Salvar ${todo.length} mudanças`;
      d.showModal();
    });
    $('[data-r-save]', document).addEventListener('click', async (e) => {
      const b = e.target; const err = $('[data-r-error]', document); const text = b.textContent;
      const fail = (msg, extra = [], reload = false) => {
        err.textContent = ''; err.append(el('p', 'm-0', msg));
        if (extra.length) { const u = el('ul'); extra.forEach((x) => u.append(el('li', '', x))); err.append(u); }
        if (reload) { const r = el('button', 'btn sm', 'Recarregar'); r.type = 'button'; r.addEventListener('click', () => { saved = true; location.reload(); }); err.append(r); }
        err.hidden = false; b.disabled = false; b.textContent = text;
      };
      b.disabled = true; b.textContent = 'Salvando…';
      try {
        const mudancas = JSON.stringify(changed().map((i) => ({ key: i.key, from: start[i.key], to: days[i.key] })));
        const res = await fetch('/calendario/estreias', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'x-csrf-token': csrf }, body: new URLSearchParams({ mudancas }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok || !r.ok) return void fail(r.error || 'Não deu para salvar. Tente de novo.', r.conflicts || [], res.status === 409);
        saved = true; location.href = r.url;
      } catch { fail('Sem conexão. Nada foi salvo. Tente de novo.'); }
    });
    window.addEventListener('beforeunload', (e) => { if (!saved && changed().length) { e.preventDefault(); e.returnValue = ''; } });
    render();
  }
}(typeof self !== 'undefined' ? self : this, () => {
  const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const MONTH = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const at = (iso) => new Date(`${iso}T12:00:00Z`);
  const dow = (iso) => at(iso).getUTCDay();
  const add = (iso, n) => { const d = at(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const label = (iso) => `${WEEK[dow(iso)]} ${iso.slice(8)}/${iso.slice(5, 7)}`;
  const month = (iso) => `${MONTH[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

  // Dias de publicação de um projeto, de hoje até `to`.
  function slots(weekday, today, to) {
    const out = []; let d = add(today, (weekday - dow(today) + 7) % 7);
    for (; d <= to; d = add(d, 7)) out.push(d);
    return out;
  }
  const lastDay = (items, days, today) => items.map((i) => days[i.key]).filter(Boolean).concat(today).sort().pop();
  // Linhas da tela: os dias de publicação (ocupados e vagos, até 4 semanas depois da última estreia) e os dias com algo fora deles.
  function rows(items, days, usual, today) {
    const projects = [...new Set(items.map((i) => i.project))];
    const end = add(lastDay(items, days, today), 28);
    return [...new Set([...projects.flatMap((p) => slots(usual[p], today, end)), ...items.map((i) => days[i.key]).filter(Boolean)])].sort();
  }
  const free = (items, days, project, usual, today) => slots(usual[project], today, add(lastDay(items, days, today), 28))
    .filter((d) => !items.some((i) => i.project === project && days[i.key] === d));

  // Encaixa `key` em `day` e empurra quem estava lá uma semana, em cadeia, até a primeira semana vaga. Publicado não sai do lugar:
  // quem é empurrado pula a semana dele.
  function push(items, days, key, day) {
    const next = { ...days, [key]: day }; const project = items.find((i) => i.key === key).project;
    const mates = items.filter((i) => i.project === project && i.key !== key);
    let out = mates.filter((i) => !i.fixed && next[i.key] === day); let d = day;
    for (let guard = 0; out.length && guard < 520; guard += 1) {
      d = add(d, 7);
      const there = mates.filter((i) => next[i.key] === d && !out.includes(i));
      if (there.some((i) => i.fixed)) continue;
      for (const i of out) next[i.key] = d;
      out = there;
    }
    return next;
  }

  // O que a revisão avisa sobre um item que mudou.
  function alerts(i, items, days, usual) {
    const day = days[i.key]; const out = [];
    if (i.posts) out.push({ kind: 'posts', text: `${i.posts.n === 1 ? '1 post agendado continua' : `${i.posts.n} posts agendados continuam`} ${i.posts.first === i.posts.last ? `em ${label(i.posts.first)}` : `de ${label(i.posts.first)} a ${label(i.posts.last)}`}: ${i.posts.n === 1 ? 'ele não muda' : 'eles não mudam'} de dia junto com o episódio` });
    if (i.sponsors.length) out.push({ kind: 'patrocinador', text: `${i.sponsors.join(' e ')} ${i.sponsors.length > 1 ? 'veem' : 'vê'} esta data no portal do patrocinador. Vale avisar.` });
    if (i.portalFixed) out.push({ kind: 'portal', text: `O portal do convidado tem a data fixada à mão em ${label(i.portalFixed)} e não acompanha. Mude na aba Portal do convidado.` });
    if (i.recorded && day <= i.recorded) out.push({ kind: 'gravacao', text: `A gravação está marcada para ${label(i.recorded)}: a estreia ficaria antes dela ou no mesmo dia.` });
    if (dow(day) !== usual[i.project]) out.push({ kind: 'dia', text: `Cai em ${LONG[dow(day)]}; os episódios costumam sair em ${LONG[usual[i.project]]}.` });
    const same = items.filter((o) => o.key !== i.key && o.project === i.project && days[o.key] === day);
    if (same.length) out.push({ kind: 'mesmo_dia', text: `No mesmo dia de ${same.map((o) => `${o.label} ${o.title}`).join(' e ')}.` });
    return out;
  }
  return { label, month, add, rows, free, push, alerts };
}));
