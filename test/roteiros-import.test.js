// Roteiros: leitura do markdown dos roteiros de 14/12 e importação para o projeto (sem duplicar ao rodar de novo).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { parseRoteiro } = require('../src/services/roteiroParse');
const { render } = require('../src/services/roteiroRender');

const DIR = path.join(__dirname, 'fixtures', 'roteiros');
const read = (n) => fs.readFileSync(path.join(DIR, fs.readdirSync(DIR).find((f) => f.startsWith(n))), 'utf8');
const SP = [{ tag: 'BENTO' }, { tag: 'SANG' }, { tag: 'OS DOIS' }];

describe('roteiros: leitura e importação', () => {
  before(async () => { await h.resetDb(); });
  after(async () => { await h.db.close(); });

  it('parse do 04 traz títulos, miniaturas, capítulos, telão e Shorts', () => {
    const p = parseRoteiro(read('04'));
    assert.equal(p.num, '04'); assert.equal(p.nome, 'Testosterona na mulher');
    assert.equal(p.producao.titulos.length, 3); assert.match(p.producao.titulos[0], /^TESTOSTERONA na mulher/);
    assert.equal(p.producao.miniaturas.length, 2); assert.equal(p.producao.capitulos.length, 7);
    assert.equal(p.telao.length, 3); assert.equal(p.telao[1].fonte, 'Davis e colegas, J Clin Endocrinol Metab, 2019');
    assert.equal(p.shorts.length, 3); assert.equal(p.producao.palavra, 'testosterona na mulher');
    assert.match(p.roteiroHtml, /<p><strong>1\. .+ \(0:30 a 2:00\) · BENTO<\/strong><\/p><ul><li>/);
  });

  it('os 10 roteiros renderizam com pontos', () => {
    for (const f of fs.readdirSync(DIR).filter((n) => !n.startsWith('._'))) { // '._': o macOS cria no SSD exFAT
      const html = render(parseRoteiro(fs.readFileSync(path.join(DIR, f), 'utf8')).roteiroHtml, SP);
      assert.match(html, /class="ponto"/, f);
    }
  });

  it('importa 10 vídeos com roteiro em revisão, Shorts e a sessão na ordem; rodar de novo não duplica', async () => {
    const { importDir } = require('../src/scripts/importRoteiros');
    const dry = await importDir({ dir: DIR, project: 'projeto-100', sessionDate: '2026-12-14', dryRun: true });
    assert.equal(dry.videos, 10);
    assert.equal((await h.db.query('SELECT count(*)::int n FROM pautas')).rows[0].n, 0, 'dry-run não grava');
    const r = await importDir({ dir: DIR, project: 'projeto-100', sessionDate: '2026-12-14' });
    assert.equal(r.created, 10); assert.equal(r.pautas, 10); assert.equal(r.shorts, 30);
    const order = (await h.db.query('SELECT number FROM episodes WHERE session_id = $1 ORDER BY session_position', [r.session])).rows.map((x) => x.number);
    assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal((await h.db.query("SELECT count(*)::int n FROM pautas WHERE state = 'aprovacao' AND kind = 'roteiro'")).rows[0].n, 10);
    const again = await importDir({ dir: DIR, project: 'projeto-100', sessionDate: '2026-12-14' });
    assert.equal(again.created, 0); assert.equal(again.pautas, 0); assert.equal(again.shorts, 0); assert.equal(again.session, r.session);
  });
});
