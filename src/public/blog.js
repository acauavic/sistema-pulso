// Blog pulso.news: só o "Copiar link". Sem JavaScript o botão não aparece e o resto da página funciona igual.
document.querySelectorAll('[data-copy]').forEach((b) => {
  if (!navigator.clipboard) return;
  b.hidden = false;
  const t = b.querySelector('span'); let timer;
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); t.textContent = 'Link copiado'; } catch { t.textContent = 'Não copiou'; }
    clearTimeout(timer); timer = setTimeout(() => { t.textContent = 'Copiar link'; }, 3000);
  });
});

// Newsletter. Tudo aqui é opcional: sem JavaScript os formulários funcionam igual, só não há contagem, faixa nem volta automática.
(function () {
  // 1) o bloco de inscrição apareceu na tela: avisa uma vez (é o "viram" de Blog > Crescimento)
  var seen = document.querySelectorAll('[data-nl-seen]');
  var tell = function (f, p) { try { navigator.sendBeacon('/newsletter/visto', new URLSearchParams({ f: f, p: p || '' })); } catch (e) { /* sem contagem */ } };
  if (seen.length && 'IntersectionObserver' in window && navigator.sendBeacon) {
    var io = new IntersectionObserver(function (list) { list.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); tell(e.target.dataset.nlSeen, e.target.dataset.nlPost); } }); }, { threshold: 0.5 });
    seen.forEach(function (el) { io.observe(el); });
  }
  // 2) faixa do celular: depois de metade da leitura; fechou, não volta por 30 dias
  var bar = document.querySelector('[data-nl-bar]');
  if (bar && window.matchMedia('(max-width: 700px)').matches) {
    var KEY = 'pulso-news-faixa'; var until = 0; try { until = Number(localStorage.getItem(KEY)) || 0; } catch (e) { /* sem memória */ }
    if (Date.now() > until) {
      var show = function () {
        var h = document.documentElement; if ((h.scrollTop + window.innerHeight) / h.scrollHeight < 0.5) return;
        window.removeEventListener('scroll', show); bar.hidden = false; tell('faixa', bar.dataset.nlPost);
      };
      window.addEventListener('scroll', show, { passive: true });
      bar.querySelector('[data-nl-bar-close]').addEventListener('click', function () { bar.hidden = true; try { localStorage.setItem(KEY, String(Date.now() + 30 * 86400000)); } catch (e) { /* sem memória */ } });
    }
  }
  // 3) depois de confirmar: volta sozinha para onde a pessoa estava, com contagem e um jeito de ficar
  var go = document.querySelector('[data-nl-go]');
  if (go && Number(go.dataset.nlSeconds) > 0) {
    var left = Number(go.dataset.nlSeconds); var text = go.querySelector('[data-nl-go-text]'); var stay = go.querySelector('[data-nl-stay]'); var base = text.textContent.replace(/^Continue por aqui: /, '').replace(/\.$/, '');
    var paint = function () { text.textContent = 'Voltando para ' + base + ' em ' + left + (left === 1 ? ' segundo.' : ' segundos.'); };
    var stop = function (msg) { clearInterval(timer); stay.hidden = true; text.textContent = msg; };
    var timer = setInterval(function () { left -= 1; if (left <= 0) { clearInterval(timer); window.location.href = go.dataset.nlGo; return; } paint(); }, 1000);
    stay.hidden = false; paint();
    stay.addEventListener('click', function () { stop('Tudo certo. Você fica nesta página.'); });
    document.querySelectorAll('[data-nl-pause]').forEach(function (el) { el.addEventListener('pointerdown', function () { stop('Continue por aqui: ' + base + '.'); }); el.addEventListener('focusin', function () { stop('Continue por aqui: ' + base + '.'); }); });
  }
})();
