// Roteiros: o que melhora com JS (sem ele tudo funciona por formulário). Tema, barra que ganha linha ao rolar, folha do "…"
// fecha com Esc e clique fora, gaveta da lista no PC, copiar, editor do texto, check de gravado com 6 s para desfazer, teleprompter.
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var body = document.body;

  // ---- aviso rápido ----
  var tAviso;
  function aviso(tx, desfazer) {
    var el = $('#toast'); if (!el) return;
    $('[data-toast-tx]', el).textContent = tx;
    var bt = $('[data-toast-bt]', el);
    bt.hidden = !desfazer; bt.onclick = function () { el.classList.remove('on'); if (desfazer) desfazer(); };
    el.classList.add('on'); clearTimeout(tAviso); tAviso = setTimeout(function () { el.classList.remove('on'); }, 6000);
  }
  var flash = $('[data-flash]'); if (flash) setTimeout(function () { flash.classList.remove('on'); }, 5000);

  // ---- tema ----
  $$('[data-tema]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', t);
      try { localStorage.setItem('rt-tema', t); } catch (e) { /* ok */ }
      var d = b.closest('details'); if (d) d.open = false;
    });
  });

  // ---- barra do topo ----
  var nav = $('[data-nav]');
  if (nav) { var f = function () { nav.classList.toggle('rolou', window.scrollY > 40); }; window.addEventListener('scroll', f, { passive: true }); f(); }

  // ---- folhas (<details class="menu">): uma por vez; Esc e clique fora fecham ----
  $$('details.menu').forEach(function (d) {
    d.addEventListener('toggle', function () { if (d.open) $$('details.menu[open]').forEach(function (o) { if (o !== d) o.open = false; }); });
  });
  document.addEventListener('click', function (ev) {
    $$('details.menu[open]').forEach(function (d) {
      var folha = $('.folha', d);
      if (folha && !folha.contains(ev.target) && !$('summary', d).contains(ev.target)) { d.open = false; ev.preventDefault(); }
    });
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var open = $$('details.menu[open]');
    if (open.length) { open.forEach(function (d) { d.open = false; }); ev.stopPropagation(); }
  }, true);
  // Item do menu que leva a um bloco da página (Comentar, Pedir ajuste): abre o bloco e põe o foco.
  $$('.folha a.item[href^="#"]').forEach(function (a) {
    a.addEventListener('click', function () {
      var d = a.closest('details'); if (d) d.open = false;
      var alvo = document.getElementById(a.getAttribute('href').slice(1));
      if (alvo && alvo.tagName === 'DETAILS') alvo.open = true;
      setTimeout(function () { var c = alvo && $('textarea', alvo); if (c) c.focus(); }, 60);
    });
  });
  if (location.hash === '#ajuste') { var aj = $('#ajuste'); if (aj) aj.open = true; }

  // ---- copiar ----
  $$('[data-copia]').forEach(function (b) {
    b.addEventListener('click', function () {
      var tx = b.getAttribute('data-copia');
      (navigator.clipboard ? navigator.clipboard.writeText(tx) : Promise.reject()).then(function () { aviso('Copiado'); }, function () { aviso('Não deu para copiar. Selecione o texto e copie.'); });
    });
  });

  // ---- editor do texto ----
  var form = $('[data-editor-form]');
  if (form) {
    var ed = $('[data-editor]', form);
    $$('[data-cmd]', form).forEach(function (b) { b.addEventListener('click', function () { ed.focus(); document.execCommand(b.getAttribute('data-cmd')); }); });
    form.addEventListener('submit', function () { var out = $('[data-editor-out]', form); out.disabled = false; out.value = ed.innerHTML; });
    var sujo = false; ed.addEventListener('input', function () { sujo = true; });
    form.addEventListener('submit', function () { sujo = false; });
    window.addEventListener('beforeunload', function (ev) { if (sujo) { ev.preventDefault(); ev.returnValue = ''; } });
    ed.focus();
  }

  // ---- check de gravado: aparece na hora; o pedido sai quando o aviso some (6 s) ou quando a pessoa sai da página.
  // Cada check pendente tem o próprio envio; "Desfazer" no aviso cancela o último. Envio por fetch (keepalive), sem trocar de página.
  var pendentes = [];
  function enviar(p) {
    if (p.feito) return;
    p.feito = true; clearTimeout(p.timer);
    pendentes = pendentes.filter(function (x) { return x !== p; });
    var dados = new URLSearchParams(new FormData(p.form));
    fetch(p.form.action, { method: 'POST', body: dados, credentials: 'same-origin', keepalive: true, headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return r.ok ? {} : { error: 'Não deu para marcar.' }; }); })
      .then(function (o) { if (o && o.error) { p.voltar(); aviso(o.error); } }, function () { p.voltar(); aviso('Sem conexão: o vídeo não foi marcado.'); });
  }
  window.addEventListener('pagehide', function () { pendentes.slice().forEach(enviar); });
  $$('form[data-check]').forEach(function (f) {
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var b = $('button', f); var marcar = !(b && b.getAttribute('aria-checked') === 'true');
      var li = f.closest('li');
      var aplicar = function (sim) { if (b && b.getAttribute('role') === 'checkbox') b.setAttribute('aria-checked', String(sim)); if (li) li.classList.toggle('gravado', sim); };
      aplicar(marcar);
      var p = { form: f, feito: false, voltar: function () { aplicar(!marcar); } };
      p.timer = setTimeout(function () { enviar(p); }, 6000);
      pendentes.push(p);
      var d = f.closest('details'); if (d) d.open = false;
      aviso(marcar ? 'Marcado como gravado' : 'Desmarcado', function () {
        if (p.feito) return;
        clearTimeout(p.timer); p.feito = true;
        pendentes = pendentes.filter(function (x) { return x !== p; }); p.voltar();
      });
    });
  });

  // ---- gaveta da lista (PC): botão, mouse na borda esquerda, Esc e clique fora ----
  var lado = $('#lado'); var btLado = $('[data-lado]');
  if (lado && btLado && window.matchMedia('(min-width: 1024px)').matches) {
    lado.hidden = false;
    var carregada = false; var fixa = false;
    var carregar = function () {
      if (carregada) return; carregada = true;
      fetch(lado.getAttribute('data-lista') + '?atual=' + encodeURIComponent(location.pathname), { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.text() : ''; }).then(function (h) { lado.innerHTML = h; var cur = $('[aria-current="page"]', lado); if (cur) cur.scrollIntoView({ block: 'center' }); });
    };
    var abrir = function (sim) { lado.classList.toggle('aberta', sim); btLado.setAttribute('aria-expanded', String(sim)); if (sim) carregar(); };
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
    try { var salvo = JSON.parse(localStorage.getItem('rt-tp') || '{}'); cfg = Object.assign(cfg, salvo); } catch (e) { /* ok */ }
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
    var quieto = function () { tp.classList.remove('quieto'); clearTimeout(tQuieto); if (rodando) tQuieto = setTimeout(function () { tp.classList.add('quieto'); }, 2500); };
    var passo = function (t) {
      resto += cfg.vel * (t - ultimo) / 1000; ultimo = t;
      var px = Math.floor(resto); if (px) { v.scrollTop += px; resto -= px; }
      if (v.scrollTop + v.clientHeight >= v.scrollHeight - 2) { play(); return; }
      raf = requestAnimationFrame(passo);
    };
    var play = function () {
      rodando = !rodando; tp.classList.toggle('rodando', rodando);
      $('[data-ic-play]', bPlay).hidden = rodando; $('[data-ic-pausa]', bPlay).hidden = !rodando;
      bPlay.setAttribute('aria-label', rodando ? 'Pausar' : 'Iniciar');
      if (rodando) { ultimo = performance.now(); resto = 0; raf = requestAnimationFrame(passo); quieto(); } else { cancelAnimationFrame(raf); tp.classList.remove('quieto'); }
    };
    var pulo = function (d) { v.scrollBy({ top: d * window.innerHeight * 0.3, behavior: 'smooth' }); };
    var muda = function (k, d) {
      if (k === 'vel') cfg.vel = Math.min(200, Math.max(10, cfg.vel + d));
      else cfg.tam = Math.round(Math.min(2, Math.max(0.6, cfg.tam + d)) * 10) / 10;
      guardar(); mostrar();
    };
    tp.addEventListener('pointermove', quieto);
    v.addEventListener('click', function (ev) { if (!ev.target.closest('button,a,form')) play(); });
    bPlay.addEventListener('click', play);
    $('[data-tp-acao="inicio"]', tp).addEventListener('click', function () { v.scrollTo({ top: 0, behavior: 'smooth' }); });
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
    document.addEventListener('keydown', function (ev) {
      if ($('details.menu[open]') || ev.target.closest('input,textarea,[contenteditable="true"]')) return;
      var k = ev.key;
      if (k === ' ') { ev.preventDefault(); play(); }
      else if (k === 'ArrowLeft') pulo(-1); else if (k === 'ArrowRight') pulo(1);
      else if (k === 'ArrowUp') { ev.preventDefault(); muda('vel', 10); } else if (k === 'ArrowDown') { ev.preventDefault(); muda('vel', -10); }
      else if (k === 'Home') v.scrollTo({ top: 0 });
      else if (k === 'Escape') location.href = tp.getAttribute('data-voltar');
    });
  }
}());
