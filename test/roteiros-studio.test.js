// Roteiros como app dentro do Studio: "Voltar ao Studio" leva à última tela do Studio; o Início mostra a próxima gravação;
// a busca (Ctrl K) acha roteiros e abre o app no roteiro.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];

describe('roteiros: portas do Studio', () => {
  let app; let gestao; let session; let p4;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    const r = await require('../src/scripts/importRoteiros').importDir({ dir: path.join(__dirname, 'fixtures', 'roteiros'), project: 'projeto-100', sessionDate: '2099-12-14' });
    session = r.session;
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
    p4 = await one('SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 4');
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('"Voltar ao Studio" leva à tela do Studio de onde a pessoa veio', async () => {
    await gestao.get('/roteiros', { headers: { referer: `${app.base}/convidados?view=lista` } });
    await gestao.get(`/roteiros/${p4.id}`, { headers: { referer: `${app.base}/roteiros` } }); // navegar dentro do app não troca a volta
    const r = await gestao.get('/roteiros/voltar');
    assert.equal(r.status, 302); assert.equal(r.location, '/convidados?view=lista');
    assert.match((await gestao.get('/roteiros')).text, /href="\/roteiros\/voltar"/);
  });

  it('sem tela anterior, ou com endereço de fora, volta para o Início', async () => {
    const c = h.client(app.base); await c.login('g@t.com');
    assert.equal((await c.get('/roteiros/voltar')).location, '/');
    await c.get('/roteiros', { headers: { referer: 'https://outro.site/convidados' } });
    assert.equal((await c.get('/roteiros/voltar')).location, '/');
  });

  it('o Início mostra a próxima gravação com o andamento e abre o app nela', async () => {
    await h.db.query("UPDATE pautas SET state = 'aprovada' WHERE id = $1", [p4.id]);
    const r = await gestao.get('/');
    assert.match(r.text, /Próxima gravação/);
    assert.match(r.text, /1 de 10 roteiros aprovados/);
    assert.match(r.text, new RegExp(`href="/roteiros\\?sessao=${session}&amp;projeto=2"`));
  });

  it('a busca acha roteiro pelo título, pelo número e pelo texto, e abre o app no roteiro', async () => {
    const search = require('../src/services/search');
    const u = await one("SELECT * FROM users WHERE email = 'g@t.com'");
    for (const q of ['testosterona mulher', 'roteiro 4', 'intracrinologia']) {
      const r = await search.search(q, u, [1, 2]);
      const g = r.groups.find((x) => x.label === 'Roteiros');
      assert.ok(g, `grupo Roteiros para "${q}"`);
      assert.ok(g.items.some((i) => i.url === `/roteiros/${p4.id}` && /Testosterona na mulher/.test(i.title)), q);
    }
    const fora = await search.search('testosterona mulher', u, [1]);
    assert.ok(!fora.groups.some((x) => x.label === 'Roteiros'), 'fora do recorte não aparece');
  });
});
