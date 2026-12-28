// Roteiros: o texto salvo (HTML limpo) ganha, só na exibição, selo de falante, falas e números em negrito e cabeçalho de ponto.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../src/services/roteiroRender');

const SP = [{ tag: 'BENTO' }, { tag: 'SANG' }, { tag: 'OS DOIS' }];

describe('roteiros: renderização', () => {
  it('etiqueta fora de aspas vira selo; dentro de aspas fica', () => {
    assert.match(render('<p>BENTO pergunta</p>', SP), /<span class="fala fb">BENTO<\/span> pergunta/);
    assert.doesNotMatch(render('<p>"fala do BENTO"</p>', SP), /class="fala/);
    assert.match(render('<p>OS DOIS riem</p>', SP), /<span class="fala fd">OS DOIS<\/span>/);
  });
  it('aspas e números com unidade em negrito', () => {
    assert.match(render('<p>Ele diz "Tem estudo?"</p>', SP), /<b class="q">"Tem estudo\?"<\/b>/);
    assert.match(render('<p>14 anos a mais e 47% menos</p>', SP), /<b>14 anos<\/b> a mais e <b>47%<\/b> menos/);
    assert.doesNotMatch(render('<table><tr><td>14 anos</td></tr></table>', SP), /<b>14/);
  });
  it('cabeçalho de ponto vira bloco com número, tempo e quem fala', () => {
    const t = render('<p><strong>2. O estudo (2:00 a 4:00) · SANG</strong></p><ul><li>BENTO: "SANG, e aí?" 47% menor e 1.711 adultos</li></ul>', SP);
    assert.match(t, /<div class="ponto"><span class="pn">2<\/span><span class="pt">O estudo<\/span><span class="tm">2:00 a 4:00<\/span><span class="pq"><span class="fala fs">SANG<\/span><\/span><\/div>/);
    assert.match(t, /<li class="lf fb"><span class="fala fb">BENTO<\/span>: <b class="q">"SANG, e aí\?"<\/b> <b>47%<\/b> menor e <b>1.711 adultos<\/b>/);
  });
  it('Abertura, Fecho e a dica', () => {
    const t = render('<p><strong>Abertura (0:00 a 0:07) · BENTO.</strong> "Doutor, adianta?" Ele vira. Nada antes disso: sem cumprimento, sem apresentação, sem vinheta.</p><p><strong>Fecho (10:00 a 11:00)</strong></p>', SP);
    assert.match(t, /<div class="ponto"><span class="pt">Abertura<\/span><span class="tm">0:00 a 0:07<\/span>/);
    assert.match(t, /<p class="fx"><b class="q">"Doutor, adianta\?"<\/b><br>Ele vira\./);
    assert.match(t, /<span class="dica">Nada antes disso/);
    assert.match(t, /<span class="pt">Fecho<\/span><span class="tm">10:00 a 11:00<\/span>/);
  });
  it('projeto sem falantes não cria selo; texto vazio devolve vazio', () => {
    assert.doesNotMatch(render('<p>BENTO</p>', []), /fala/);
    assert.equal(render('', SP), '');
  });
});
