// Galeria de escolha de fotos ([data-pick-gallery]; hoje, "Fotos no portal" do convidado). As caixas de marcar são do formulário:
// aqui entram as colunas (guardadas neste navegador, uma escolha para o celular e outra para o computador), os filtros, marcar em
// bloco (tudo o que está à vista, ou o intervalo com Shift) e a foto ampliada, que marca sem voltar para a grade.
(function () {
  const phone = window.matchMedia('(max-width: 700px)');
  document.querySelectorAll('[data-pick-gallery]').forEach((dlg) => {
    const $ = (s) => dlg.querySelector(s);
    const grid = $('[data-pg-grid]'); const items = [...grid.children];
    const box = (li) => li.querySelector('input[type="checkbox"]');
    const range = $('[data-pg-cols]'); const view = $('[data-pg-view]'); const big = $('[data-pg-big]'); const mark = $('[data-pg-mark]'); const all = $('[data-pg-all]');
    let filter = ''; let last = null; let cur = null;
    const seen = () => items.filter((li) => !li.hidden);

    // ---- colunas
    const key = () => `pulso-galeria-colunas:${phone.matches ? 'celular' : 'computador'}`;
    const cols = (n) => {
      grid.style.setProperty('--pg-cols', n); range.value = n; $('[data-pg-cols-n]').textContent = n;
      grid.querySelectorAll('img').forEach((img) => { // poucas colunas: a foto fica maior que a miniatura (480 px), entra a versão de 1600
        const large = !phone.matches && n <= 3; const src = img.src.split('?')[0] + (large ? '?t=p' : '');
        if (img.src !== src) img.src = src;
      });
    };
    const setup = () => {
      range.min = phone.matches ? 1 : 2; range.max = phone.matches ? 5 : 10;
      let saved = null; try { saved = Number(localStorage.getItem(key())); } catch { /* sem armazenamento */ }
      cols(saved >= Number(range.min) && saved <= Number(range.max) ? saved : phone.matches ? 3 : 6);
    };
    range.addEventListener('input', () => {
      const at = seen().find((li) => li.offsetTop + li.offsetHeight > grid.scrollTop + grid.offsetTop); // a foto do topo continua no topo
      cols(Number(range.value));
      if (at && grid.scrollTop > 0) grid.scrollTop = at.offsetTop - grid.offsetTop;
      try { localStorage.setItem(key(), range.value); } catch { /* sem armazenamento */ }
    });
    phone.addEventListener('change', setup);

    // ---- contagem e filtros
    const refresh = () => {
      const n = items.filter((li) => box(li).checked).length; const vis = seen();
      $('[data-pg-count]').textContent = `${n} de ${items.length} ${n === 1 ? 'marcada' : 'marcadas'}`;
      $('[data-pg-n]').textContent = n;
      const full = vis.length > 0 && vis.every((li) => box(li).checked);
      all.textContent = full ? 'desmarcar todas' : 'marcar todas'; all.hidden = !vis.length;
      $('[data-pg-empty]').hidden = vis.length > 0; grid.hidden = !vis.length;
      if (cur) { const on = box(cur).checked; mark.textContent = on ? 'Marcada · tirar do portal' : 'Marcar para o portal'; mark.setAttribute('aria-pressed', String(on)); }
    };
    dlg.querySelectorAll('[data-pg-filter]').forEach((b) => b.addEventListener('click', () => {
      filter = b.dataset.pgFilter; last = null;
      dlg.querySelectorAll('[data-pg-filter]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      // em "Marcadas", a que for desmarcada continua à vista até trocar de filtro: dá para voltar atrás
      items.forEach((li) => { li.hidden = filter === 'marcadas' ? !box(li).checked : Boolean(filter) && li.dataset.kind !== filter; });
      refresh(); grid.scrollTop = 0;
    }));
    all.addEventListener('click', () => { const vis = seen(); const on = !vis.every((li) => box(li).checked); vis.forEach((li) => { box(li).checked = on; }); refresh(); });

    // ---- marcar (com Shift, o intervalo desde o último clique)
    let shift = false;
    grid.addEventListener('click', (e) => { shift = e.shiftKey || (e.target.matches('input') && shift && e.detail === 0); }, true);
    grid.addEventListener('change', (e) => {
      const li = e.target.closest('li'); const vis = seen(); const a = vis.indexOf(last); const b = vis.indexOf(li);
      if (shift && a >= 0 && b >= 0) vis.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => { box(x).checked = e.target.checked; });
      last = li; shift = false; refresh();
    });

    // ---- foto ampliada
    const show = (li) => {
      cur = li; const img = li.querySelector('img'); const vis = seen();
      big.src = `${img.src.split('?')[0]}?t=p`; big.alt = img.alt;
      $('[data-pg-pos]').textContent = `${vis.indexOf(li) + 1} de ${vis.length}`;
      view.hidden = false; view.focus({ preventScroll: true }); refresh();
    };
    const close = () => { const li = cur; view.hidden = true; big.removeAttribute('src'); cur = null; if (li) { li.scrollIntoView({ block: 'nearest' }); li.querySelector('[data-pg-open]').focus({ preventScroll: true }); } };
    const step = (d) => { const vis = seen(); const next = vis[(vis.indexOf(cur) + d + vis.length) % vis.length]; if (next) show(next); };
    const toggle = () => { box(cur).checked = !box(cur).checked; last = cur; refresh(); };
    grid.addEventListener('click', (e) => { const b = e.target.closest('[data-pg-open]'); if (b) show(b.closest('li')); });
    view.addEventListener('click', (e) => { const b = e.target.closest('[data-pg-step]'); if (b) step(Number(b.dataset.pgStep)); });
    $('[data-pg-close]').addEventListener('click', close); mark.addEventListener('click', toggle);
    dlg.addEventListener('keydown', (e) => {
      if (view.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); toggle(); }
    });
    dlg.addEventListener('cancel', (e) => { if (e.target === dlg && !view.hidden) { e.preventDefault(); close(); } }); // o voltar do celular também: volta para a galeria antes de fechar a janela
    dlg.addEventListener('close', () => { if (!view.hidden) close(); });

    $('[data-pg-tools]').hidden = false; dlg.querySelectorAll('[data-pg-open]').forEach((b) => { b.hidden = false; });
    setup(); refresh();
  });
})();
