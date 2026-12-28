// Roteiros integrado ao Studio: Short gravado vira pedido de corte ao editor; títulos e capa chegam à Finalização; atalhos no vídeo
// e na sessão; os mesmos nomes de estado nos dois lados.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];

describe('roteiros: integração com o Studio', () => {
  let app; let gestao; let session; let p1; let p2;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    const r = await require('../src/scripts/importRoteiros').importDir({ dir: path.join(__dirname, 'fixtures', 'roteiros'), project: 'projeto-100', sessionDate: '2099-12-14' });
    session = r.session;
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
    p1 = await one('SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 1');
    p2 = await one('SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 2');
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('vídeo gravado: cada Short de corte vira pedido de corte ao editor, ligado ao Short', async () => {
    await gestao.act(`/roteiros/${p1.id}/gravado`, { voltar: '/roteiros' }, { from: '/roteiros' });
    const shorts = (await h.db.query('SELECT * FROM roteiro_shorts WHERE episode_id = $1 ORDER BY position', [p1.episode_id])).rows;
    assert.equal(shorts.length, 3);
    for (const s of shorts) {
      assert.ok(s.request_id, 'Short ligado ao pedido');
      const req = await one('SELECT * FROM content_requests WHERE id = $1', [s.request_id]);
      assert.equal(req.kind, 'corte'); assert.equal(req.episode_id, p1.episode_id); assert.equal(req.project_id, 2);
      assert.equal(req.format, 'vertical'); assert.equal(req.status, 'pedido');
      assert.match(req.briefing, new RegExp(s.trecho.slice(0, 10).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    const page = await gestao.get(`/roteiros/shorts/${shorts[0].id}`);
    assert.match(page.text, new RegExp(`/conteudo/pedidos/${shorts[0].request_id}`));
  });

  it('gravar de novo não duplica pedidos; Short gravado à parte vira pedido quando marcado', async () => {
    const antes = (await one("SELECT count(*)::int n FROM content_requests WHERE kind = 'corte'")).n;
    await require('../src/services/roteiros').pedirCortes(p1.episode_id, null);
    assert.equal((await one("SELECT count(*)::int n FROM content_requests WHERE kind = 'corte'")).n, antes);
    const s = await one("INSERT INTO roteiro_shorts (project_id, episode_id, position, origem, trecho, state) VALUES (2, $1, 5, 'a_parte', 'Gravado à parte', 'aprovada') RETURNING id", [p2.episode_id]);
    await gestao.act(`/roteiros/shorts/${s.id}`, { acao: 'gravado', feito: '1' }, { from: `/roteiros/shorts/${s.id}` });
    assert.ok((await one('SELECT request_id FROM roteiro_shorts WHERE id = $1', [s.id])).request_id);
  });

  it('o primeiro título e o texto da primeira miniatura chegam à Finalização sem sobrescrever o que existe', async () => {
    const m = await one('SELECT yt_title, thumb_text FROM episode_metadata WHERE episode_id = $1', [p1.episode_id]);
    assert.equal(m.yt_title, 'Esses 5 HÁBITOS estão dando 14 ANOS DE VIDA A MAIS para as pessoas');
    assert.equal(m.thumb_text, '+14 ANOS');
    await h.db.query("UPDATE episode_metadata SET yt_title = 'Meu título' WHERE episode_id = $1", [p1.episode_id]);
    await require('../src/services/roteiros').saveProduction({ episodeId: p1.episode_id, fields: { title_options: ['Outro'] } });
    assert.equal((await one('SELECT yt_title FROM episode_metadata WHERE episode_id = $1', [p1.episode_id])).yt_title, 'Meu título');
  });

  it('a página do vídeo e a sessão levam ao Roteiros e ao teleprompter', async () => {
    const ep = await gestao.get(`/episodios/${p2.episode_id}`);
    assert.match(ep.text, new RegExp(`href="/roteiros/${p2.id}"`)); assert.match(ep.text, new RegExp(`href="/roteiros/${p2.id}/teleprompter"`));
    const ses = await gestao.get(`/sessoes/${session}`);
    assert.match(ses.text, new RegExp(`href="/roteiros/${p2.id}"`)); assert.match(ses.text, new RegExp(`href="/roteiros/${p2.id}/teleprompter"`));
  });

  it('os mesmos nomes de estado no Studio e no Roteiros', async () => {
    const pautas = require('../src/services/pautas');
    const rt = require('../src/services/roteiros');
    assert.equal(pautas.STATES.aprovacao.label, 'Para revisar'); assert.equal(rt.LABELS.revisar, 'Para revisar');
    assert.equal(pautas.STATES.ajustes.label, 'Ajuste pedido'); assert.equal(rt.LABELS.ajustar, 'Ajuste pedido');
    assert.equal(pautas.STATES.elaboracao.label, 'Em escrita'); assert.equal(pautas.STATES.aprovada.label, 'Aprovado');
    const ep = await gestao.get(`/episodios/${p2.episode_id}`);
    assert.match(ep.text, /Para revisar/);
  });
});
