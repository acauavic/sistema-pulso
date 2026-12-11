// Roteiros: o que melhora com JS (sem ele tudo funciona por formulário). Tema, barra que ganha linha ao rolar, folha do "…"
// (foco dentro, fundo inerte, Esc/Fechar/clique fora, foco volta), gaveta da lista no PC, copiar, editor, check de gravado com
// 6 s para desfazer, aviso que pausa com o mouse ou o foco, botão que não aceita toque duplo e o teleprompter.
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var body = document.body;
  var calmo = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var suave = calmo ? 'auto' : 'smooth';

  // ---- aviso rápido: some em 6 s (pausa com mouse ou foco); erro fica até fechar ----
  var tAviso; var avisoEl = $('#toast');
  function esconder() { if (avisoEl) avisoEl.classList.remove('on'); }
  function agendar() { clearTimeout(tAviso); tAviso = setTimeout(esconder, 6000); }
  function aviso(tx, desfazer, erro) {
    if (!avisoEl) return;
    $('[data-toast-tx]', avisoEl).textContent = tx;
    var bt = $('[data-toast-bt]', avisoEl);
    bt.hidden = !desfazer; bt.onclick = function () { esconder(); if (desfazer) desfazer(); };
    var fecha = $('[data-toast-fecha]', avisoEl); if (fecha) fecha.hidden = !erro;
    avisoEl.classList.add('on'); avisoEl.classList.toggle('erro', Boolean(erro));
    clearTimeout(tAviso); if (!erro) agendar();
  }
  if (avisoEl) {
    avisoEl.addEventListener('mouseenter', function () { clearTimeout(tAviso); });
    avisoEl.addEventListener('focusin', function () { clearTimeout(tAviso); });
    avisoEl.addEventListener('mouseleave', function () { if (!avisoEl.classList.contains('erro')) agendar(); });
    var f = $('[data-toast-fecha]', avisoEl); if (f) f.addEventListener('click', esconder);
  }
  var flash = $('[data-flash]');
  if (flash) { if (flash.getAttribute('data-flash') === 'error') aviso(flash.textContent.trim(), null, true); else aviso(flash.textContent.trim()); flash.remove(); }

  // ---- tema: segue o sistema até a pessoa escolher ----
  var escolhido = function () { try { return localStorage.getItem('rt-tema'); } catch (e) { return null; } };
  if (window.matchMedia) {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', function (ev) {
      if (!escolhido()) document.documentElement.setAttribute('data-theme', ev.matches ? 'light' : 'dark');
    });
  }
  $$('[data-tema]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', t);
      try { localStorage.setItem('rt-tema', t); } catch (e) { /* ok */ }
      var d = b.closest('details'); if (d) fechar(d);
    });
  });

  // ---- barra do topo ----
  var nav = $('[data-nav]');
  if (nav) { var rolou = function () { nav.classList.toggle('rolou', window.scrollY > 40); }; window.addEventListener('scroll', rolou, { passive: true }); rolou(); }

  // ---- folhas (<details class="menu">): uma por vez; foco entra; fundo inerte; Esc, Fechar e clique fora fecham; foco volta ----
  var fundo = function () { return $$('body > *').filter(function (el) { return !el.contains(document.activeElement) && el.id !== 'toast'; }); };
  function fechar(d) {
    if (!d.open) return;
    var folha = $('.folha', d);
    if (calmo || !folha) { d.open = false; return; }
    if (folha.classList.contains('saindo')) return;
    folha.classList.add('saindo');
    setTimeout(function () { folha.classList.remove('saindo'); d.open = false; }, 180);
  }
  $$('details.menu').forEach(function (d) {
    var sum = $('summary', d); var folha = $('.folha', d);
    var topo = folha && $('.topo', folha);
    if (folha) {
      folha.setAttribute('role', 'dialog'); folha.setAttribute('aria-modal', 'true');
      var tit = topo && $('strong', topo);
      if (tit) { tit.id = tit.id || 'folha-' + Math.random().toString(36).slice(2, 8); folha.setAttribute('aria-labelledby', tit.id); }
    }
    if (topo && !$('[data-fecha]', topo)) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'bt'; b.setAttribute('data-fecha', ''); b.textContent = 'Fechar';
      b.addEventListener('click', function () { fechar(d); });
      topo.appendChild(b);
    }
    sum.addEventListener('click', function (ev) { if (d.open) { ev.preventDefault(); fechar(d); } }); // fechar pelo botão também anima
    d.addEventListener('toggle', function () {
      if (d.open) {
        $$('details.menu[open]').forEach(function (o) { if (o !== d) fechar(o); });
        body.classList.add('travado');
        $$('main, #lado, .ctl, .vista').forEach(function (el) { if (!el.contains(d)) el.inert = true; });
        var barra = d.closest('.nav'); if (barra) Array.prototype.forEach.call(barra.children, function (el) { if (el !== d) el.inert = true; });
        var primeiro = folha && $('a, button:not([data-fecha]), input, select, textarea', folha);
        if (primeiro) primeiro.focus();
      } else {
        body.classList.remove('travado');
        $$('[inert]').forEach(function (el) { el.inert = false; });
        if (folha && folha.contains(document.activeElement)) sum.focus();
        else if (document.activeElement === body) sum.focus();
      }
    });
  });
  document.addEventListener('click', function (ev) {
    $$('details.menu[open]').forEach(function (d) {
      var folha = $('.folha', d);
      if (folha && !folha.contains(ev.target) && !$('summary', d).contains(ev.target)) { fechar(d); ev.preventDefault(); }
    });
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var open = $$('details.menu[open]');
    if (open.length) { open.forEach(fechar); ev.stopPropagation(); }
  }, true);
  // Item que leva a um bloco da página (Comentar, Pedir ajuste): fecha a folha, abre o bloco e põe o foco no campo.
  $$('.folha a.item[href^="#"]').forEach(function (a) {
    a.addEventListener('click', function () {
      var d = a.closest('details'); if (d) fechar(d);
      var alvo = document.getElementById(a.getAttribute('href').slice(1));
      if (alvo && alvo.tagName === 'DETAILS') alvo.open = true;
      setTimeout(function () { var c = alvo && $('textarea', alvo); if (c) c.focus(); }, 60);
    });
  });
  if (location.hash === '#ajuste') { var aj = $('#ajuste'); if (aj) aj.open = true; }

  // ---- botão que envia não aceita toque duplo ----
  document.addEventListener('submit', function (ev) {
    var f = ev.target; if (!f || f.hasAttribute('data-check') || ev.defaultPrevented) return;
    setTimeout(function () { $$('button[type="submit"], button:not([type])', f).concat(f.id ? $$('button[form="' + f.id + '"]') : []).forEach(function (b) { b.disabled = true; b.setAttribute('aria-busy', 'true'); }); }, 0);
  });

  // ---- copiar ----
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-copia]'); if (!b) return;
    var tx = b.getAttribute('data-copia');
    (navigator.clipboard ? navigator.clipboard.writeText(tx) : Promise.reject()).then(function () { aviso('Copiado'); }, function () { aviso('Não deu para copiar. Selecione o texto e copie.', null, true); });
  });

  // ---- editor do texto ----
  var form = $('[data-editor-form]');
  if (form) {
    var ed = $('[data-editor]', form);
    $$('[data-cmd]', form).forEach(function (b) { b.addEventListener('click', function () { ed.focus(); document.execCommand(b.getAttribute('data-cmd')); }); });
    var sujo = false; ed.addEventListener('input', function () { sujo = true; });
    form.addEventListener('submit', function () { var out = $('[data-editor-out]', form); out.disabled = false; out.value = ed.innerHTML; sujo = false; });
    window.addEventListener('beforeunload', function (ev) { if (sujo) { ev.preventDefault(); ev.returnValue = ''; } });
    ed.focus();
  }

  // ---- check de gravado: aparece na hora; o pedido sai quando o aviso some (6 s) ou quando a pessoa sai da página.
  // Cada check pendente tem o próprio envio; tocar de novo no mesmo check (ou "Desfazer") cancela. Vale também na gaveta.
  var pendentes = [];
  function enviar(p) {
    if (p.feito) return;
    p.feito = true; clearTimeout(p.timer);
    pendentes = pendentes.filter(function (x) { return x !== p; });
    var dados = new URLSearchParams(new FormData(p.form));
    fetch(p.form.action, { method: 'POST', body: dados, credentials: 'same-origin', keepalive: true, headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return r.ok ? {} : { error: 'Não deu para marcar.' }; }); })
      .then(function (o) { if (o && o.error) { p.voltar(); aviso(o.error, null, true); } else p.fixar(); }, function () { p.voltar(); aviso('Sem conexão: não foi marcado.', null, true); });
  }
  function cancelar(p) { if (p.feito) return; clearTimeout(p.timer); p.feito = true; pendentes = pendentes.filter(function (x) { return x !== p; }); p.voltar(); }
  window.addEventListener('pagehide', function () { pendentes.slice().forEach(enviar); });
  document.addEventListener('submit', function (ev) {
    var f = ev.target; if (!f || !f.hasAttribute('data-check')) return;
    ev.preventDefault();
    var ja = pendentes.filter(function (x) { return x.form === f; })[0];
    if (ja) { cancelar(ja); aviso('Desfeito'); return; }
    var b = $('button', f); var marcar = !(b && b.getAttribute('aria-checked') === 'true');
    var li = f.closest('li');
    var aplicar = function (sim) { if (b && b.getAttribute('role') === 'checkbox') b.setAttribute('aria-checked', String(sim)); if (li) li.classList.toggle('gravado', sim); };
    aplicar(marcar);
    var p = { form: f, feito: false, voltar: function () { aplicar(!marcar); }, fixar: function () { if (b && marcar && !f.querySelector('[name="acao"]')) b.disabled = true; } };
    p.timer = setTimeout(function () { enviar(p); }, 6000);
    pendentes.push(p);
    var d = f.closest('details'); if (d) fechar(d);
    aviso(marcar ? 'Marcado como gravado' : 'Desmarcado', function () { cancelar(p); });
  });

  // ---- gaveta da lista (PC): botão, mouse na borda esquerda, Esc e clique fora; carregando e erro ----
  var lado = $('#lado'); var btLado = $('[data-lado]');
  if (lado && btLado && window.matchMedia('(min-width: 1024px)').matches) {
    lado.hidden = false;
    var estado = 'vazia'; var fixa = false;
    var carregar = function () {
      if (estado === 'carregando' || estado === 'pronta') return;
      estado = 'carregando'; lado.setAttribute('aria-busy', 'true');
      lado.innerHTML = '<p class="vazio" role="status">Carregando a lista…</p>';
      fetch(lado.getAttribute('data-lista') + '?atual=' + encodeURIComponent(location.pathname), { credentials: 'same-origin' })
        .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
        .then(function (h) { lado.innerHTML = h; estado = 'pronta'; lado.removeAttribute('aria-busy'); var cur = $('[aria-current="page"]', lado); if (cur) cur.scrollIntoView({ block: 'center' }); })
        .catch(function () {
          estado = 'erro'; lado.removeAttribute('aria-busy');
          lado.innerHTML = '<p class="vazio" role="alert">Não deu para carregar a lista.</p><button type="button" class="bt sec" data-tentar>Tentar de novo</button>';
          $('[data-tentar]', lado).addEventListener('click', function (ev) { ev.stopPropagation(); carregar(); });
        });
    };
    var abrir = function (sim) {
      lado.classList.toggle('aberta', sim); btLado.setAttribute('aria-expanded', String(sim));
      if (sim) { carregar(); if (fixa) setTimeout(function () { var a = $('a.ir', lado); if (a) a.focus(); }, 80); }
      else if (lado.contains(document.activeElement)) btLado.focus();
    };
    btLado.addEventListener('click', function (ev) { ev.stopPropagation(); fixa = !lado.classList.contains('aberta'); abrir(fixa); });
    var borda = document.createElement('div'); borda.className = 'borda'; borda.setAttribute('aria-hidden', 'true'); body.appendChild(borda);
    borda.addEventListener('mouseenter', function () { abrir(true); });
    lado.addEventListener('mouseleave', function () { if (!fixa) abrir(false); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && lado.classList.contains('aberta')) { fixa = false; abrir(false); } });
    document.addEventListener('click', function (ev) { if (lado.classList.contains('aberta') && !lado.contains(ev.target)) { fixa = false; abrir(false); } });
  }

  // ---- teleprompter ----
  var tp = $('[data-tp]');
  if (tp) {
    var v = $('[data-tp-vista]', tp); var rolo = $('[data-tp-rolo]', tp);
    var cfg = { vel: 40, tam: 1, esp: false };
    try { cfg = Object.assign(cfg, JSON.parse(localStorage.getItem('rt-tp') || '{}')); } catch (e) { /* ok */ }
    var guardar = function () { try { localStorage.setItem('rt-tp', JSON.stringify(cfg)); } catch (e) { /* ok */ } };
    var mostrar = function () {
      rolo.style.setProperty('--tam', cfg.tam);
      rolo.classList.toggle('esp', cfg.esp);
      var o = $('[data-tp-out="vel"]', tp); if (o) o.value = cfg.vel / 10;
      var t = $('[data-tp-out="tam"]', tp); if (t) t.value = Math.round(cfg.tam * 100) + '%';
      var e = $('[data-tp-esp]', tp); if (e) e.setAttribute('aria-checked', String(cfg.esp));
    };
    mostrar();
    var rodando = false; var raf = 0; var ultimo = 0; var resto = 0; var tQuieto;
    var bPlay = $('[data-tp-acao="play"]', tp);
    var acordar = function () { tp.classList.remove('quieto'); clearTimeout(tQuieto); if (rodando) tQuieto = setTimeout(function () { tp.classList.add('quieto'); }, 2500); };
    var passo = function (t) {
      resto += cfg.vel * (t - ultimo) / 1000; ultimo = t;
      var px = Math.floor(resto); if (px) { v.scrollTop += px; resto -= px; }
      if (v.scrollTop + v.clientHeight >= v.scrollHeight - 2) { play(); return; }
      raf = requestAnimationFrame(passo);
    };
    var play = function () {
      rodando = !rodando; tp.classList.toggle('rodando', rodando);
      $('[data-ic-play]', bPlay).hidden = rodando; $('[data-ic-pausa]', bPlay).hidden = !rodando;
      bPlay.setAttribute('aria-label', rodando ? 'Pausar' : 'Iniciar'); bPlay.title = rodando ? 'Pausar (espaço)' : 'Iniciar (espaço)';
      if (rodando) { ultimo = performance.now(); resto = 0; raf = requestAnimationFrame(passo); acordar(); } else { cancelAnimationFrame(raf); tp.classList.remove('quieto'); }
    };
    var pulo = function (d) { v.scrollBy({ top: d * window.innerHeight * 0.3, behavior: suave }); };
    var muda = function (k, d) {
      if (k === 'vel') cfg.vel = Math.min(200, Math.max(10, cfg.vel + d));
      else cfg.tam = Math.round(Math.min(2, Math.max(0.6, cfg.tam + d)) * 10) / 10;
      guardar(); mostrar();
    };
    tp.addEventListener('pointermove', acordar);
    tp.addEventListener('focusin', acordar);
    v.addEventListener('click', function (ev) { if (!ev.target.closest('button,a,form')) play(); });
    bPlay.addEventListener('click', play);
    $('[data-tp-acao="inicio"]', tp).addEventListener('click', function () { v.scrollTo({ top: 0, behavior: suave }); });
    $('[data-tp-acao="tras"]', tp).addEventListener('click', function () { pulo(-1); });
    $('[data-tp-acao="frente"]', tp).addEventListener('click', function () { pulo(1); });
    $$('[data-tp-vel]', tp).forEach(function (b) { b.addEventListener('click', function () { muda('vel', Number(b.getAttribute('data-tp-vel'))); }); });
    $$('[data-tp-tam]', tp).forEach(function (b) { b.addEventListener('click', function () { muda('tam', Number(b.getAttribute('data-tp-tam'))); }); });
    var esp = $('[data-tp-esp]', tp); if (esp) esp.addEventListener('click', function () { cfg.esp = !cfg.esp; guardar(); mostrar(); });
    var cheia = $('[data-tp-cheia]', tp);
    if (cheia) cheia.addEventListener('click', function () {
      var p = document.fullscreenElement ? document.exitFullscreen() : (document.documentElement.requestFullscreen ? document.documentElement.requestFullscreen() : null);
      if (p && p.catch) p.catch(function () { /* navegador recusou */ });
    });
    // Atalhos só quando o foco não está num controle (Espaço num botão aciona o botão, não o play).
    document.addEventListener('keydown', function (ev) {
      if ($('details.menu[open]')) return;
      if (ev.key === 'Escape') { location.href = tp.getAttribute('data-voltar'); return; }
      if (ev.target.closest('input,textarea,select,button,a,summary,[contenteditable="true"]')) return;
      var k = ev.key; acordar();
      if (k === ' ') { ev.preventDefault(); play(); }
      else if (k === 'ArrowLeft') pulo(-1); else if (k === 'ArrowRight') pulo(1);
      else if (k === 'ArrowUp') { ev.preventDefault(); muda('vel', 10); } else if (k === 'ArrowDown') { ev.preventDefault(); muda('vel', -10); }
      else if (k === 'Home') v.scrollTo({ top: 0 });
    });
  }
}());
