// Natal que Pulsa: os fluxos de doação numa camada por cima da página (cartinha e PIX), o copiar do PIX, o vídeo que carrega
// no clique e a linha de batimento que se atualiza sozinha. Sem JavaScript, os links e formulários levam às páginas dos passos.
(function () {
  'use strict';
  const BASE = '/natal';
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const wait = (ms) => new Promise((r) => setTimeout(r, reduced ? 0 : ms));
  const FALHA = 'Não conseguimos falar com o site agora. Confira a internet e tente de novo.';

  // Origem da visita (o link do Instagram leva utm_source etc.): vai junto com a doação, só as chaves utm_.
  const UTM = (() => {
    const out = {};
    try {
      const q = new URLSearchParams(window.location.search);
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach((k) => { const v = q.get(k); if (v) out[k] = v.slice(0, 100); });
    } catch { /* sem origem */ }
    return Object.keys(out).length ? out : null;
  })();

  async function post(path, body) {
    let res;
    try {
      res = await fetch(BASE + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body || {}) });
    } catch { return { ok: false, error: FALHA }; }
    try { return await res.json(); } catch { return { ok: false, error: FALHA }; }
  }

  // ---------------------------------------------------------------- copiar o PIX (camada e página do passo)
  // O código copia e cola e, como reserva, a chave CNPJ (sem pontuação, que é como os bancos aceitam).
  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-copy]');
    if (!btn) return;
    const box = btn.closest('.np-pixbox');
    const row = btn.closest('.np-copy-row');
    const input = row && row.querySelector('input');
    const status = box && box.querySelector('[data-copy-status]');
    const value = input && (input.dataset.copyValue || input.value);
    if (!value) return;
    const chave = btn.dataset.copy === 'chave';
    let ok = false;
    try { await navigator.clipboard.writeText(value); ok = true; } catch {
      input.focus(); input.select(); try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.textContent = ok ? (chave ? 'Chave copiada' : 'Código copiado') : 'Selecione e copie';
    const valorEl = box && box.querySelector('[data-pix-valor]');
    const valor = valorEl ? valorEl.textContent : '';
    if (status) {
      if (!ok) status.textContent = 'Não deu para copiar sozinho: toque no campo, selecione tudo e copie.';
      else status.textContent = chave ? `Chave copiada. No app do banco, escolha PIX com chave CNPJ e digite o valor exato: R$ ${valor}.` : 'Agora abra o app do seu banco e cole na opção PIX Copia e Cola.';
    }
    if (!ok) { input.focus(); input.select(); }
    clearTimeout(btn.copyTimer);
    btn.copyTimer = setTimeout(() => { btn.textContent = btn.dataset.label; }, 4000);
  });

  // ---------------------------------------------------------------- linha de batimento: nomes novos a cada minuto, com pausa
  const line = $('[data-line]');
  const pause = $('[data-line-pause]');
  if (pause && line) {
    const track = line.closest('.np-line-track');
    pause.hidden = false;
    pause.addEventListener('click', () => {
      const paused = !track.classList.contains('is-paused');
      track.classList.toggle('is-paused', paused);
      pause.setAttribute('aria-pressed', String(paused));
      pause.textContent = paused ? 'Continuar' : 'Pausar';
    });
  }
  if (line && line.firstElementChild) {
    const template = line.firstElementChild.cloneNode(true);
    let current = '';
    const render = (names) => {
      const base = names.concat(['o seu nome aqui']);
      const ten = [];
      while (ten.length < Math.max(10, base.length)) base.forEach((n) => { if (ten.length < Math.max(10, base.length)) ten.push(n); });
      const items = ten.concat(ten).map((n, i) => {
        const li = template.cloneNode(true);
        li.querySelector('.np-hand').textContent = n;
        const dot = li.querySelector('circle');
        if (dot) dot.setAttribute('class', `np-dot-${i % 3}`);
        if (i >= ten.length) li.setAttribute('aria-hidden', 'true'); else li.removeAttribute('aria-hidden');
        li.classList.toggle('np-line-rep', i >= base.length);
        return li;
      });
      line.replaceChildren(...items);
    };
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`${BASE}/linha.json`, { headers: { Accept: 'application/json' } });
        const { nomes } = await res.json();
        const key = JSON.stringify(nomes);
        if (current && key !== current) render(nomes);
        current = key;
      } catch { /* tenta de novo no próximo minuto */ }
    };
    refresh();
    setInterval(refresh, 60_000);
  }

  // ---------------------------------------------------------------- fluxos na camada
  const dialog = $('[data-flow-dialog]');
  if (!dialog || typeof dialog.showModal !== 'function') return; // sem <dialog>: os links levam às páginas dos passos
  const form = $('[data-donate-form]', dialog);
  const valores = $('[data-valores]', dialog);
  const outroInput = $('[data-outro]', dialog);
  const state = { mode: 'cartinha', cartinha: null, token: null, pending: null };
  const STEP = { envelope: 1, carta: 1, esgotou: 1, valor: 1, dados: 2, pix: 3, feito: 3 };

  // Troca de tela: onde o navegador sabe, a tela antiga some e a nova aparece num fade só (sem corte seco).
  let onScreen = false;
  function show(screen) {
    const swap = () => {
      $$('[data-screen]', dialog).forEach((s) => { s.hidden = s.dataset.screen !== screen; });
      const n = STEP[screen];
      $$('[data-step]', dialog).forEach((li) => {
        li.classList.toggle('is-on', Number(li.dataset.step) <= n);
        if (Number(li.dataset.step) === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      });
      $('[data-step1-label]', dialog).textContent = state.mode === 'cartinha' ? '01 CARTINHA' : '01 VALOR';
      dialog.scrollTop = 0;
      const focus = $(`[data-screen="${screen}"] h2:not([hidden])`, dialog);
      if (focus) { focus.setAttribute('tabindex', '-1'); focus.focus({ preventScroll: true }); }
    };
    if (onScreen && !reduced && document.startViewTransition) document.startViewTransition(swap); else swap();
    onScreen = true;
  }
  function fillCarta(c) {
    state.cartinha = c;
    $$('[data-c]', dialog).forEach((el) => { el.textContent = c[el.dataset.c] || ''; });
    const card = $('.np-carta', dialog);
    if (card) { card.style.animation = 'none'; void card.offsetWidth; card.style.animation = ''; }
  }
  function setError(el, msg) { if (!el) return; el.textContent = msg || ''; el.hidden = !msg; }

  // Botão voltar do celular (quem vem do Instagram usa muito): fecha a camada em vez de sair do site.
  let viaHistory = false;
  window.addEventListener('popstate', () => { if (dialog.open) { viaHistory = true; dialog.close(); } });
  if (history.state && history.state.natalFlow) history.replaceState(null, '');
  dialog.addEventListener('close', () => {
    document.body.classList.remove('np-flow-open'); onScreen = false;
    if (!viaHistory && history.state && history.state.natalFlow) history.back();
    viaHistory = false;
  });
  $('[data-flow-close]', dialog).addEventListener('click', () => dialog.close());

  function pickValor(v) {
    const radio = $(`[data-valores] input[name="valor"][value="${v}"]`, dialog);
    if (radio) radio.checked = true;
    syncOutro();
  }
  function open(mode, opts = {}) {
    // PIX gerado e não informado: voltar para ele (sem criar outra doação), a não ser que a pessoa tenha escolhido outro valor
    const resume = state.pending && state.pending.mode === mode && !opts.valor;
    state.mode = mode;
    if (!resume) { state.token = null; state.pending = null; }
    setError($('[data-draw-error]', dialog)); setError($('[data-form-error]', dialog)); setError($('[data-paid-error]', dialog));
    const env = $('[data-envelope]', dialog); if (env) env.classList.remove('is-opening');
    if (!dialog.open) {
      dialog.showModal();
      document.body.classList.add('np-flow-open');
      history.pushState({ natalFlow: true }, '');
    }
    if (resume) { show('pix'); return; }
    if (mode === 'pix') { if (opts.valor) pickValor(opts.valor); updateValor(); }
    show(mode === 'cartinha' ? 'envelope' : 'valor');
    if (mode === 'pix' && opts.valor === 'outro') outroInput.focus();
  }

  document.addEventListener('click', (ev) => {
    const link = ev.target.closest('[data-flow]');
    if (!link) return;
    ev.preventDefault();
    open(link.dataset.flow === 'pix' ? 'pix' : 'cartinha', { valor: link.dataset.valor });
  });
  dialog.addEventListener('click', (ev) => {
    const again = ev.target.closest('[data-again]');
    if (again) { ev.preventDefault(); state.pending = null; open('cartinha'); return; }
    const sw = ev.target.closest('[data-switch]');
    if (sw) open(sw.dataset.switch);
  });
  $('[data-change-value]', dialog).addEventListener('click', () => { state.pending = null; show('valor'); updateValor(); });

  // cartinha: sorteia, abre o envelope e mostra o pedido
  async function draw(path) {
    const btn = path === 'pegar' ? $('[data-draw]', dialog) : $('[data-another]', dialog);
    const label = btn.textContent;
    btn.disabled = true; if (btn.dataset.busyLabel) btn.textContent = btn.dataset.busyLabel;
    const r = await post(`/cartinha/${path}`);
    btn.disabled = false; btn.textContent = label;
    if (r.esgotou) { show('esgotou'); return; }
    if (!r.ok) { setError($('[data-draw-error]', dialog), r.error || FALHA); if (path === 'outra') show('envelope'); return; }
    setError($('[data-draw-error]', dialog));
    if (path === 'pegar') {
      $('[data-envelope]', dialog).classList.add('is-opening');
      await wait(1500);
    }
    fillCarta(r.cartinha);
    show('carta');
  }
  $('[data-draw]', dialog).addEventListener('click', () => draw('pegar'));
  $('[data-another]', dialog).addEventListener('click', () => draw('outra'));

  // PIX livre: valor escolhido ou digitado
  function syncOutro() {
    const outro = $('[data-valores] input[value="outro"]', dialog);
    valores.classList.toggle('is-outro', Boolean(outro && outro.checked)); // o campo aparece mesmo sem :has() (WebView antiga)
  }
  function valorAtual() {
    const checked = $('[data-valores] input[name="valor"]:checked', dialog);
    if (!checked) return '';
    return checked.value === 'outro' ? (outroInput.value || '').trim() : checked.value;
  }
  function updateValor() { $('[data-valor-label]', dialog).textContent = valorAtual() || '…'; }
  $$('[data-valores] input[name="valor"]', dialog).forEach((r) => r.addEventListener('change', () => {
    syncOutro(); updateValor();
    if (r.value === 'outro') outroInput.focus();
  }));
  outroInput.addEventListener('input', () => {
    outroInput.value = outroInput.value.replace(/[^0-9]/g, ''); // reais inteiros: os centavos (R$ 0,33) entram sozinhos
    $('[data-valores] input[value="outro"]', dialog).checked = true;
    syncOutro(); updateValor();
  });
  const toCents = (s) => {
    const raw = String(s || '').replace(/[R$\s]/g, '');
    const n = /,/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/\.(?=\d{3}(\D|$))/g, '');
    return /^\d+(\.\d{1,2})?$/.test(n) ? Math.round(Number(n) * 100) : NaN;
  };

  $$('[data-go="dados"]', dialog).forEach((btn) => btn.addEventListener('click', () => {
    const tipo = form.querySelector('[name="tipo"]');
    if (state.mode === 'cartinha') {
      tipo.value = 'cartinha';
      $('[data-dados-label]', dialog).textContent = `CARTINHA•${state.cartinha.numero} · R$ ${state.cartinha.valor}`;
    } else {
      const v = valorAtual(); const c = toCents(v);
      if (!(c >= 1000 && c <= 5000000)) { setError($('[data-valor-error]', dialog), 'Escolha um valor entre R$ 10 e R$ 50.000.'); if ($('[data-valores] input[value="outro"]:checked', dialog)) outroInput.focus(); return; }
      setError($('[data-valor-error]', dialog));
      tipo.value = 'pix';
      const checked = $('[data-valores] input[name="valor"]:checked', dialog);
      $('[data-valor-hidden]', form).value = checked.value;
      $('[data-outro-hidden]', form).value = checked.value === 'outro' ? v : '';
      $('[data-dados-label]', dialog).textContent = `DOAÇÃO DE R$ ${v}`;
    }
    show('dados');
    const tsBox = form.querySelector('[data-turnstile]');
    if (tsBox && window.PulsoTurnstile) window.PulsoTurnstile.render(tsBox); // o widget nasce com a tela visível
    const first = form.querySelector('input[name="nome"]'); if (first && !first.value) first.focus();
  }));

  // dados → PIX
  function parseSvg(text) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || svg.querySelector('script, foreignObject')) return null;
    return document.importNode(svg, true);
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('[data-form-error]', form);
    $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
    const data = Object.fromEntries(new FormData(form).entries());
    data.aparecer = form.querySelector('[name="aparecer"]').checked ? '1' : '';
    data.lgpd = form.querySelector('[name="lgpd"]').checked ? '1' : '';
    if (UTM) data.utm = UTM;
    const btn = form.querySelector('[type="submit"]');
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = btn.dataset.busyLabel || 'Enviando…';
    const box = form.querySelector('[data-turnstile]');
    if (box && window.PulsoTurnstile) {
      try { data['cf-turnstile-response'] = await window.PulsoTurnstile.token(box); } catch { /* o servidor responde com a frase */ }
    }
    const r = await post('/doacao', data);
    btn.disabled = false; btn.textContent = label;
    if (box && window.PulsoTurnstile) window.PulsoTurnstile.reset(box);
    if (!r.ok) {
      setError(err, r.error || FALHA);
      const field = r.field && form.querySelector(`[name="${r.field}"]`);
      if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
      if (r.field === 'cartinha') { setTimeout(() => open('cartinha'), 1800); }
      return;
    }
    setError(err);
    state.token = r.token;
    state.pending = { mode: state.mode, nome: data.aparecer ? data.nome : '', valor: r.valor };
    $$('[data-pix-valor]', dialog).forEach((el) => { el.textContent = r.valor; });
    $('[data-pix-label]', dialog).textContent = state.mode === 'cartinha' ? `CARTINHA•${state.cartinha.numero}` : 'ÚLTIMO PASSO';
    $('[data-pix-code]', dialog).value = r.copiaECola;
    $('[data-pix-txid]', dialog).textContent = r.txid;
    $('[data-copy-status]', dialog).textContent = '';
    const svg = parseSvg(r.qrSvg);
    $('[data-pix-qr]', dialog).replaceChildren(...(svg ? [svg] : []));
    if (svg) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `QR Code do PIX de R$ ${r.valor}`); }
    $('[data-change-value]', dialog).hidden = state.mode !== 'pix';
    show('pix');
  });

  // "Já fiz o PIX" → obrigado
  $('[data-paid]', dialog).addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    const r = await post(`/doacao/${encodeURIComponent(state.token)}/feito`);
    btn.disabled = false;
    if (!r.ok) { setError($('[data-paid-error]', dialog), r.error || FALHA); return; }
    const cartinha = state.mode === 'cartinha';
    $('[data-thanks-label]', dialog).textContent = cartinha ? `CARTINHA•${state.cartinha.numero} ADOTADA` : `DOAÇÃO DE R$ ${state.pending ? state.pending.valor : ''}`;
    $$('[data-thanks-title]', dialog).forEach((h) => { h.hidden = h.dataset.thanksTitle !== (cartinha ? 'cartinha' : 'pix'); });
    $('[data-thanks-name]', dialog).textContent = r.nome || 'o seu nome';
    const again = $('[data-again]', dialog);
    if (again) again.textContent = cartinha ? 'Adotar outra cartinha' : 'Adotar uma cartinha também';
    state.pending = null;
    form.reset();
    show('feito');
  });
}());
