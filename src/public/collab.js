// Colaboração no painel: busca global (Ctrl/⌘ + K), bolinha de responsável, menções em comentários, contador de notificações
// e o quadro de tarefas. Sem inline script (CSP 'self').
(function () {
  const csrf = document.querySelector('meta[name="csrf"]')?.content || '';
  let team = [];
  try { team = JSON.parse(document.getElementById('team-users')?.textContent || '[]'); } catch { team = []; }
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new Error(j.error || `erro ${r.status}`); return j; });

  // ---------------------------------------------------------------- busca global
  const palette = document.querySelector('[data-palette]');
  if (palette) {
    const input = palette.querySelector('[data-palette-input]');
    const box = palette.querySelector('[data-palette-results]');
    let items = []; let active = 0; let timer = null; let lastQ = null; let seq = 0;
    const RECENT_KEY = 'pulso-busca-recentes';
    const recents = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
    const remember = (it) => { try { const list = [it, ...recents().filter((r) => r.url !== it.url)].slice(0, 6); localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* sem storage */ } };

    function render(groups) {
      items = []; box.innerHTML = '';
      if (!groups.length) { box.innerHTML = '<p class="palette-empty">Nada encontrado. Tente outra palavra ou o nome da pessoa.</p>'; return; }
      for (const g of groups) {
        const h = document.createElement('div'); h.className = 'palette-group'; h.textContent = g.label; box.appendChild(h);
        for (const it of g.items) {
          const i = items.length; items.push(it);
          const el = document.createElement('a');
          el.className = 'palette-item'; el.href = it.url || '#'; el.dataset.i = i; el.setAttribute('role', 'option');
          el.innerHTML = `<span class="pi-title">${esc(it.title)}</span><span class="pi-sub">${esc(it.sub || '')}</span>`;
          box.appendChild(el);
        }
      }
      setActive(0);
    }
    function setActive(i) {
      active = Math.max(0, Math.min(items.length - 1, i));
      box.querySelectorAll('.palette-item').forEach((el) => el.classList.toggle('on', Number(el.dataset.i) === active));
      box.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' });
    }
    // enquanto a busca responde: linhas-esqueleto (só se ainda não há resultado na janela)
    const skeletonRows = () => { if (!box.querySelector('.palette-item')) box.innerHTML = `<div class="palette-skel" aria-hidden="true">${'<span class="skel"></span>'.repeat(5)}</div>`; };
    // A mesma busca de novo (apagou e redigitou, abriu a janela outra vez) sai da memória por 1 min; a anterior em andamento é cancelada.
    const memo = new Map(); let ctrl = null;
    let shownQ = null; let enterPending = false; // a busca que está na tela; Enter com resultado velho espera a resposta nova
    async function load(q) {
      const my = ++seq;
      if (ctrl) ctrl.abort();
      const wait = setTimeout(skeletonRows, 120);
      try {
        const hit = memo.get(q);
        let data;
        if (hit && Date.now() - hit.at < 60_000) data = hit.data;
        else {
          ctrl = new AbortController();
          const res = await fetch(`/busca?q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
          data = await res.json();
          if (res.ok) memo.set(q, { at: Date.now(), data });
        }
        if (my !== seq) return;
        let groups = data.groups || [];
        if (!q) { const rec = recents(); if (rec.length) groups = [{ label: 'Abertos recentemente', items: rec }, ...groups]; }
        render(groups);
        shownQ = q; box.classList.remove('is-stale'); box.removeAttribute('aria-busy');
        if (enterPending) { enterPending = false; if (items.length) choose(active, false); }
      } catch (err) { if (my === seq && err.name !== 'AbortError') box.innerHTML = '<p class="palette-empty">Não foi possível buscar agora.</p>'; } finally { clearTimeout(wait); }
    }
    function choose(i, newTab) {
      const it = items[i]; if (!it) return;
      if (it.js === 'theme') { document.querySelector('[data-theme-toggle]')?.click(); palette.close(); return; }
      if (it.js === 'logout') { document.querySelector('form[action="/logout"]')?.submit(); return; }
      if (!it.url) return;
      if (it.kind !== 'acao') remember({ title: it.title, sub: it.sub, url: it.url, kind: it.kind });
      if (newTab) window.open(it.url, '_blank'); else { palette.close(); window.PulsoSkeleton?.show(it.url); window.location.href = it.url; }
    }
    const open = () => { if (palette.open) return; palette.showModal(); input.value = ''; lastQ = ''; load(''); setTimeout(() => input.focus(), 10); };
    document.querySelectorAll('[data-palette-open]').forEach((b) => b.addEventListener('click', open));
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.open ? palette.close() : open(); }
      else if (e.key === '/' && !palette.open && !e.target.closest('input, textarea, select, [contenteditable]')) { e.preventDefault(); open(); }
    });
    input.addEventListener('input', () => {
      clearTimeout(timer); const q = input.value.trim();
      const stale = q !== shownQ; box.classList.toggle('is-stale', stale); if (stale) box.setAttribute('aria-busy', 'true');
      timer = setTimeout(() => { lastQ = q; load(q); }, 250); // espera a pessoa parar de digitar
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const q = input.value.trim();
        if (q !== shownQ) { enterPending = true; clearTimeout(timer); lastQ = q; load(q); return; } // não abre o resultado da busca anterior
        choose(active, e.metaKey || e.ctrlKey);
      }
    });
    box.addEventListener('click', (e) => { const el = e.target.closest('.palette-item'); if (!el) return; e.preventDefault(); choose(Number(el.dataset.i), e.metaKey || e.ctrlKey); });
    box.addEventListener('mousemove', (e) => { const el = e.target.closest('.palette-item'); if (el) setActive(Number(el.dataset.i)); });
    palette.addEventListener('click', (e) => { if (e.target === palette) palette.close(); });
  }

  // ---------------------------------------------------------------- bolinha de responsável (como no ClickUp)
  let pop = null;
  const closePop = () => { pop?.remove(); pop = null; };
  function openPicker(dot) {
    closePop();
    pop = document.createElement('div');
    pop.className = 'dot-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Escolher responsável');
    pop.innerHTML = '<input type="search" placeholder="Buscar pessoa…" aria-label="Buscar pessoa"><ul role="listbox"></ul>';
    document.body.appendChild(pop);
    const r = dot.getBoundingClientRect();
    pop.style.top = `${window.scrollY + r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - 260))}px`;
    const list = pop.querySelector('ul'); const search = pop.querySelector('input');
    const draw = () => {
      const q = norm(search.value);
      const people = team.filter((u) => !q || norm(u.name).includes(q));
      list.innerHTML = `<li><button type="button" data-pick=""><span class="dot-av is-empty">–</span> Sem responsável</button></li>` +
        people.map((u) => `<li><button type="button" data-pick="${esc(u.id)}" class="${u.id === dot.dataset.user ? 'on' : ''}"><span class="dot-av">${esc(u.ini)}</span> ${esc(u.name)}</button></li>`).join('');
    };
    draw(); search.focus();
    search.addEventListener('input', draw);
    search.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); if (e.key === 'Enter') { e.preventDefault(); list.querySelector('[data-pick]:not([data-pick=""])')?.click(); } });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-pick]'); if (!b) return;
      const userId = b.dataset.pick || null;
      try {
        const res = await post('/responsavel', { tipo: dot.dataset.tipo, id: dot.dataset.id, user_id: userId });
        const u = res.user;
        dot.dataset.user = u ? u.id : '';
        dot.classList.toggle('is-empty', !u);
        dot.querySelector('.dot-av').textContent = u ? (team.find((t) => t.id === u.id)?.ini || u.name[0]) : '+';
        const name = dot.querySelector('.dot-name'); if (name) name.textContent = u ? u.name : 'Sem responsável';
        dot.title = u ? `Responsável: ${u.name} (clique para trocar)` : 'Sem responsável (clique para escolher)';
        closePop();
      } catch (err) { window.alert(err.message); }
    });
  }
  document.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-dot]');
    if (dot) { e.preventDefault(); e.stopPropagation(); if (pop && pop.dataset.for === dot.dataset.id + dot.dataset.tipo) { closePop(); return; } openPicker(dot); pop.dataset.for = dot.dataset.id + dot.dataset.tipo; return; }
    if (pop && !e.target.closest('.dot-pop')) closePop();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
  // a bolinha dentro de um card arrastável/clicável não deve abrir o card
  document.querySelectorAll('[data-dot]').forEach((d) => { d.addEventListener('mousedown', (e) => e.stopPropagation()); d.setAttribute('draggable', 'false'); });

  // ---------------------------------------------------------------- menções (@) nos comentários
  document.querySelectorAll('[data-mention]').forEach((area) => {
    const list = area.parentElement.querySelector('[data-mention-list]');
    let start = -1; let pos = 0; let opts = [];
    const hide = () => { list.hidden = true; start = -1; };
    const pick = (u) => {
      const before = area.value.slice(0, start); const after = area.value.slice(area.selectionStart);
      area.value = `${before}@${u.name} ${after}`;
      const caret = before.length + u.name.length + 2; area.setSelectionRange(caret, caret); area.focus(); hide();
    };
    area.addEventListener('input', () => {
      const upto = area.value.slice(0, area.selectionStart);
      const m = upto.match(/(^|\s)@([\p{L}\p{N} ]{0,30})$/u);
      if (!m) { hide(); return; }
      start = upto.length - m[2].length - 1;
      const q = norm(m[2]);
      opts = team.filter((u) => norm(u.name).startsWith(q) || norm(u.name).includes(` ${q}`)).slice(0, 6);
      if (!opts.length) { hide(); return; }
      pos = 0;
      list.innerHTML = opts.map((u, i) => `<li role="option" data-i="${i}" class="${i === 0 ? 'on' : ''}"><span class="dot-av">${esc(u.ini)}</span>${esc(u.name)}</li>`).join('');
      list.hidden = false;
    });
    area.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); area.form.requestSubmit(); return; }
      if (list.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pos = (pos + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; list.querySelectorAll('li').forEach((li, i) => li.classList.toggle('on', i === pos)); }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(opts[pos]); }
      else if (e.key === 'Escape') hide();
    });
    list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(opts[Number(li.dataset.i)]); } });
    area.addEventListener('blur', () => setTimeout(hide, 150));
  });

  // ---------------------------------------------------------------- avisos em tempo real (SSE) + contador de notificações
  // O servidor empurra cada notificação nova (/eventos). Se a conexão cair, o navegador reconecta sozinho;
  // por garantia o contador também é conferido a cada 2 minutos e quando a aba volta a ficar visível.
  // o contador aparece no menu lateral, na barra de baixo do celular e no ícone do app instalado (Badging API)
  const badges = document.querySelectorAll('[data-unread]');
  const badge = badges[0];
  const toasts = document.querySelector('[data-toasts]');
  const setTitle = (n) => { document.title = document.title.replace(/^\(\d+\) /, ''); if (n) document.title = `(${n}) ${document.title}`; };
  const setAppBadge = (n) => { try { if (n) navigator.setAppBadge?.(n)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {}); } catch { /* sem suporte */ } };
  const setUnread = (n) => { if (!badge) return; badges.forEach((b) => { b.textContent = n; b.hidden = !n; }); setTitle(n); setAppBadge(n); };
  if (badge) setAppBadge(Number(badge.textContent || 0));
  const refresh = async () => {
    if (document.hidden || !badge) return;
    try { const data = await (await fetch('/notificacoes/resumo', { headers: { Accept: 'application/json' } })).json(); setUnread(data.unread); } catch { /* tenta de novo depois */ }
  };
  // Som das mensagens: dois toques curtos feitos na hora (Web Audio, sem arquivo). O navegador só libera o som depois do primeiro
  // toque/clique na página, por isso o contexto nasce ali. Desligável em Notificações > Alertas neste aparelho (fica no aparelho).
  const SOUND_KEY = 'pulso-som-mensagens';
  const soundOn = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } };
  let audio = null;
  const unlock = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* sem áudio */ } };
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, unlock, { once: true, passive: true, capture: true }));
  window.pulsoChime = () => {
    if (!soundOn()) return;
    try {
      unlock(); if (!audio || audio.state !== 'running') return;
      const t0 = audio.currentTime;
      [[880, 0], [1318.5, 0.13]].forEach(([freq, at]) => {
        const o = audio.createOscillator(); const g = audio.createGain();
        o.type = 'sine'; o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(0.28, t0 + at + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.32);
        o.connect(g).connect(audio.destination); o.start(t0 + at); o.stop(t0 + at + 0.34);
      });
    } catch { /* sem áudio */ }
    try { navigator.vibrate?.([160, 70, 160]); } catch { /* sem vibração */ }
  };
  window.pulsoSound = { key: SOUND_KEY, on: soundOn, set: (on) => { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* sem armazenamento */ } if (on) { unlock(); window.pulsoChime(); } } };
  document.querySelectorAll('[data-sound-toggle]').forEach((box) => { box.checked = soundOn(); box.addEventListener('change', () => window.pulsoSound.set(box.checked)); });

  // Aviso flutuante (o "aviso na tela"): fecha no X ou sozinho em 10 s (mensagem: 15 s, com destaque) e pausa enquanto o mouse ou o
  // foco está nele, para dar tempo de ler. Clicar no texto abre o item. Avisos do mesmo grupo (t.group, ex.: cortes que ficaram
  // prontos) se juntam num só ("3 cortes prontos", t.groupTitle com {n}) em vez de empilhar, e o tempo recomeça a cada um novo.
  const toastGroups = new Map();
  const iconX = () => {
    const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg');
    [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']].forEach(([k, v]) => svg.setAttribute(k, v));
    ['M18 6 6 18', 'm6 6 12 12'].forEach((d) => { const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.appendChild(path); });
    return svg;
  };
  const fillToast = (box, t, n) => {
    const main = box.querySelector('.toast-main');
    const many = n > 1 && t.groupTitle;
    main.replaceChildren();
    if (t.tone === 'chat') { const k = document.createElement('span'); k.className = 'kicker'; k.textContent = 'Mensagem'; main.appendChild(k); }
    const strong = document.createElement('strong'); strong.textContent = many ? t.groupTitle.replace('{n}', n) : t.title; main.appendChild(strong);
    const text = many ? (t.groupBody || t.title) : t.body;
    if (text) { const p = document.createElement('span'); p.textContent = text; main.appendChild(p); }
    const href = many ? (t.groupUrl || t.url) : t.url;
    if (main.tagName === 'A' && href) main.href = href;
  };
  window.pulsoToast = (t) => {
    if (!toasts || !t || !t.title) return;
    const life = t.tone === 'chat' ? 15000 : 10000;
    let box = t.group ? toastGroups.get(t.group) : null;
    if (box && !box.isConnected) { toastGroups.delete(t.group); box = null; }
    if (box) { box.pulsoCount += 1; fillToast(box, t, box.pulsoCount); box.pulsoRestart(); return; }
    box = document.createElement('div');
    box.className = `toast ${t.tone || ''}`;
    box.setAttribute('role', 'status');
    const main = document.createElement(t.url || t.groupUrl ? 'a' : 'div'); main.className = 'toast-main';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'toast-close'; close.setAttribute('aria-label', 'Fechar aviso'); close.appendChild(iconX());
    box.append(main, close);
    box.pulsoCount = 1; fillToast(box, t, 1);
    let left = life; let started = 0; let timer = null; let gone = false;
    const remove = () => { if (gone) return; gone = true; clearTimeout(timer); if (t.group && toastGroups.get(t.group) === box) toastGroups.delete(t.group); box.classList.add('out'); setTimeout(() => box.remove(), 300); };
    const run = () => { clearTimeout(timer); started = Date.now(); timer = setTimeout(remove, left); };
    const pause = () => { clearTimeout(timer); left = Math.max(2000, left - (Date.now() - started)); };
    box.pulsoRestart = () => { left = life; if (!box.matches(':hover, :focus-within')) run(); };
    box.addEventListener('mouseenter', pause); box.addEventListener('mouseleave', run);
    box.addEventListener('focusin', pause); box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) run(); });
    close.addEventListener('click', remove);
    toasts.appendChild(box);
    if (t.group) toastGroups.set(t.group, box);
    run();
  };
  if (window.EventSource) {
    const es = new EventSource('/eventos');
    window.pulsoEvents = es; // a tela de mensagens escuta a mesma conexão
    // contador de Mensagens no menu, em qualquer tela
    const chatBadges = document.querySelectorAll('[data-chat-unread]');
    let chatTimer = null;
    const refreshChatBadge = () => { clearTimeout(chatTimer); chatTimer = setTimeout(async () => {
      try { const r = await (await fetch('/mensagens/nao-lidas', { headers: { Accept: 'application/json' } })).json(); chatBadges.forEach((b) => { b.textContent = String(r.n); b.hidden = !r.n; }); } catch { /* na próxima */ }
    }, 400); };
    if (chatBadges.length) { es.addEventListener('chat', refreshChatBadge); es.addEventListener('open', refreshChatBadge); }
    es.addEventListener('notification', (e) => {
      let n; try { n = JSON.parse(e.data); } catch { return; }
      if (badge) setUnread(Number(badge.textContent || 0) + 1);
      window.pulsoToast({ title: n.title, body: n.body, url: n.url });
      window.pulsoBrowserAlert?.(n); // aba em segundo plano: alerta do sistema (push.js)
    });
    // avisos que deixaram de valer (a tarefa começou ou terminou) ou que mudaram no lugar ("8 cortes novos"): o contador se refaz
    es.addEventListener('notifications-read', () => refresh());
    es.addEventListener('notifications-changed', () => refresh());
    // aviso só na tela (não vai para o sino): resultado do que a própria pessoa fez
    es.addEventListener('toast', (e) => { let t; try { t = JSON.parse(e.data); } catch { return; } window.pulsoToast(t); });
    // Mensagem não é Notificação: não soma no sino; tem o aviso próprio (destaque e som) e o contador de Mensagens
    es.addEventListener('chat-alert', (e) => {
      let n; try { n = JSON.parse(e.data); } catch { return; }
      if (chatBadges.length) refreshChatBadge();
      const here = location.pathname === n.url && document.visibilityState === 'visible';
      if (!here) window.pulsoToast({ title: n.title, body: n.body, url: n.url, tone: 'chat' });
      if (!here && !(Date.now() - (window.pulsoLastChatChime || 0) < 20000)) window.pulsoChime(); // a tela de Mensagens já tocou quando a mensagem chegou
      window.pulsoBrowserAlert?.({ ...n, id: `c${n.id}`, kind: 'mensagem' });
    });
  }
  setInterval(refresh, 120_000);
  document.addEventListener('visibilitychange', refresh);

  // ---------------------------------------------------------------- tarefas: status rápido (bloqueada pede motivo) e quadro
  // O motivo do bloqueio é pedido numa janela do próprio sistema (partials/task-block.ejs). Sem a janela na página (telas antigas),
  // cai na caixinha do navegador. Devolve o motivo, ou null quando a pessoa desiste.
  const blockDlg = document.getElementById('modal-bloquear');
  const askReason = () => new Promise((resolve) => {
    if (!blockDlg) { const r = window.prompt('Por que a tarefa está bloqueada? (o motivo fica visível para a equipe)'); resolve(r && r.trim() ? r.trim() : null); return; }
    const form = blockDlg.querySelector('form');
    const input = form.querySelector('[name="reason"]');
    let value = null;
    const onSubmit = () => { value = input.value.trim() || null; }; // method="dialog": enviar já fecha a janela
    const onClose = () => { form.removeEventListener('submit', onSubmit); blockDlg.removeEventListener('close', onClose); resolve(value); };
    form.addEventListener('submit', onSubmit);
    blockDlg.addEventListener('close', onClose);
    input.value = '';
    blockDlg.showModal();
    input.focus();
  });
  const withReason = (form, reason) => {
    let input = form.querySelector('input[name="block_reason"]');
    if (!input) { input = document.createElement('input'); input.type = 'hidden'; input.name = 'block_reason'; form.appendChild(input); }
    input.value = reason;
  };
  document.querySelectorAll('select[data-status-select]').forEach((sel) => {
    const original = sel.value;
    sel.addEventListener('change', async () => {
      const form = sel.form;
      if (sel.value === 'bloqueada') {
        const reason = await askReason();
        if (!reason) { sel.value = original; return; }
        withReason(form, reason);
      }
      form.submit();
    });
  });

  // menu do cartão ("Mover para"): mover sem arrastar, no celular e pelo teclado. Bloquear pede o motivo antes de enviar.
  document.querySelectorAll('form[data-block-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      if (form.dataset.blockOk === '1') return;
      e.preventDefault();
      const reason = await askReason();
      if (!reason) return;
      withReason(form, reason);
      form.dataset.blockOk = '1';
      form.submit();
    });
  });

  document.querySelector('dialog[data-open-on-load]')?.showModal();
  // formulário da tarefa: o campo "motivo" aparece quando o status é Bloqueada
  document.querySelectorAll('[data-block-toggle]').forEach((sel) => {
    const field = sel.form.querySelector('[data-block-reason]');
    const sync = () => { field.hidden = sel.value !== 'bloqueada'; field.querySelector('input').required = sel.value === 'bloqueada'; };
    sel.addEventListener('change', sync); sync();
  });

  const board = document.querySelector('[data-task-board]');
  if (board) {
    let dragged = null;
    board.addEventListener('dragstart', (e) => { const card = e.target.closest('[data-task]'); if (!card) return; dragged = card; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    board.addEventListener('dragend', () => { dragged?.classList.remove('dragging'); dragged = null; board.querySelectorAll('.drop').forEach((c) => c.classList.remove('drop')); });
    board.querySelectorAll('[data-status-col]').forEach((col) => {
      col.addEventListener('dragover', (e) => { if (!dragged) return; e.preventDefault(); col.classList.add('drop'); });
      col.addEventListener('dragleave', () => col.classList.remove('drop'));
      col.addEventListener('drop', async (e) => {
        e.preventDefault(); col.classList.remove('drop');
        if (!dragged) return;
        const card = dragged; const status = col.dataset.statusCol; const from = card.closest('[data-status-col]');
        if (from === col) return;
        let reason = null;
        if (status === 'bloqueada') { reason = await askReason(); if (!reason) return; }
        col.querySelector('[data-cards]').prepend(card);
        try {
          await post(`/tarefas/${card.dataset.task}/status`, { status, block_reason: reason });
          const count = (c) => c.querySelector('[data-count]'); [from, col].forEach((c) => { count(c).textContent = c.querySelectorAll('[data-task]').length; });
          card.classList.toggle('is-blocked', status === 'bloqueada');
          const r = card.querySelector('[data-reason]'); if (r) { r.textContent = reason ? `Bloqueada: ${reason}` : ''; r.hidden = !reason; }
        } catch (err) { from.querySelector('[data-cards]').prepend(card); window.alert(err.message); }
      });
    });
  }
})();
