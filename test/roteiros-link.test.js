// Roteiros por link pessoal: quem revisa entra sem senha, aprova e comenta; leitor só lê; ninguém de link marca gravado;
// revogar derruba a sessão; o cookie do link não abre o painel nem outro projeto.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];
const tokenOf = (text) => (text.match(/\/acesso\/([A-Za-z0-9_-]{40,64})/) || [])[1];
const csrfOf = (text) => (text.match(/name="csrf" content="([a-f0-9]+)"/) || [])[1];

describe('roteiros: link pessoal', () => {
  let app; let gestao; let bento; let pedro; let p1; let outro; let bentoToken; let gil;
  const enter = async (token, ua = 'Mozilla/5.0') => {
    const c = h.client(app.base);
    const r = await c.get(`/acesso/${token}`, { ua });
    return { c, r };
  };
  const post = async (c, url, form, from) => {
    const page = await c.get(from);
    return c.post(url, { _csrf: csrfOf(page.text), ...form });
  };

  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    gil = await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    await require('../src/scripts/importRoteiros').importDir({ dir: path.join(__dirname, 'fixtures', 'roteiros'), project: 'projeto-100', sessionDate: '2099-12-14' });
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
    p1 = await one('SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 1');
    const ep = await one("INSERT INTO episodes (title, number, project_id, status, format) VALUES ('Do Pulso', 900, 1, 'pre_producao', 'podcast') RETURNING id");
    outro = await one("INSERT INTO pautas (project_id, episode_id, kind, state, body_html, body) VALUES (1, $1, 'roteiro', 'aprovacao', '<p>x</p>', 'x') RETURNING id", [ep.id]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('a equipe cria o link e recebe a mensagem com /acesso/<token>, uma vez', async () => {
    const r = await gestao.act('/roteiros/links', { nome: 'Dr. José Bento', papel: 'revisor', projeto: 2 }, { from: '/roteiros/links?projeto=2' });
    assert.equal(r.status, 200);
    bentoToken = tokenOf(r.text);
    assert.ok(bentoToken, 'mensagem traz o link');
    assert.doesNotMatch((await gestao.get('/roteiros/links?projeto=2')).text, new RegExp(bentoToken), 'o token não aparece de novo');
    const l = await one('SELECT * FROM project_access_links WHERE name = $1', ['Dr. José Bento']);
    assert.notEqual(l.token_hash, bentoToken);
    const r2 = await gestao.act('/roteiros/links', { nome: 'Pedro', papel: 'leitor', projeto: 2 }, { from: '/roteiros/links?projeto=2' });
    pedro = (await enter(tokenOf(r2.text))).c;
  });

  it('bot de prévia não ganha sessão; pessoa abre e cai na lista sem o token na URL', async () => {
    const bot = await enter(bentoToken, 'WhatsApp/2.23');
    assert.equal(bot.r.status, 200); assert.equal(bot.r.headers.get('set-cookie'), null);
    const { c, r } = await enter(bentoToken);
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/acesso/roteiros');
    assert.match(r.headers.get('set-cookie'), /rt_acesso=.*Path=\/acesso; HttpOnly; SameSite=Lax/);
    bento = c;
    const lista = await bento.get('/acesso/roteiros');
    assert.equal(lista.status, 200);
    assert.match(lista.text, /Cinco hábitos/);
    assert.match(lista.headers.get('x-robots-tag'), /noindex/);
    assert.doesNotMatch(lista.text, /class="sidebar"|Gil Gestão/);
  });

  it('revisor aprova pelo link; a equipe recebe aviso e o histórico guarda o nome', async () => {
    const r = await post(bento, `/acesso/roteiros/${p1.id}/resposta`, { resposta: 'aprovar' }, `/acesso/roteiros/${p1.id}`);
    assert.equal(r.status, 302);
    assert.equal((await one('SELECT state FROM pautas WHERE id = $1', [p1.id])).state, 'aprovada');
    assert.ok(await one("SELECT id FROM notifications WHERE user_id = $1 AND title LIKE '%aprovado por Dr. José Bento%'", [gil.id || gil]));
    assert.ok(await one("SELECT id FROM pauta_events WHERE pauta_id = $1 AND message LIKE 'Aprovado por Dr. José Bento%' AND external_link_id IS NOT NULL", [p1.id]));
  });

  it('edição por link fica no histórico com o nome', async () => {
    const cur = await one('SELECT updated_at FROM pautas WHERE id = $1', [p1.id]);
    const r = await post(bento, `/acesso/roteiros/${p1.id}/texto`, { body_html: '<p>Ajustei uma vírgula</p>', base: new Date(cur.updated_at).toISOString() }, `/acesso/roteiros/${p1.id}?editar=1`);
    assert.equal(r.status, 302);
    assert.ok(await one("SELECT id FROM pauta_events WHERE pauta_id = $1 AND message LIKE 'Editou o texto · Dr. José Bento%'", [p1.id]));
  });

  it('ninguém de link marca gravado; leitor não escreve', async () => {
    assert.equal((await post(bento, `/acesso/roteiros/${p1.id}/gravado`, {}, `/acesso/roteiros/${p1.id}`)).status, 403);
    assert.equal((await post(pedro, `/acesso/roteiros/${p1.id}/comentario`, { texto: 'oi' }, `/acesso/roteiros/${p1.id}`)).status, 403);
    assert.equal((await pedro.get(`/acesso/roteiros/${p1.id}`)).status, 200, 'leitor lê');
    assert.doesNotMatch((await pedro.get(`/acesso/roteiros/${p1.id}`)).text, />Aprovar</);
  });

  it('roteiro de outro projeto é 404; o cookie do link não abre o painel', async () => {
    assert.equal((await bento.get(`/acesso/roteiros/${outro.id}`)).status, 404);
    const painel = await bento.get('/roteiros');
    assert.equal(painel.status, 302); assert.match(painel.headers.get('location'), /\/login/);
  });

  it('Short de vídeo com roteiro ainda em escrita não abre pelo link', async () => {
    const p2 = await one('SELECT p.id, p.episode_id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 2');
    await h.db.query("UPDATE pautas SET state = 'elaboracao' WHERE id = $1", [p2.id]);
    const s = await one('SELECT id FROM roteiro_shorts WHERE episode_id = $1 LIMIT 1', [p2.episode_id]);
    assert.equal((await bento.get(`/acesso/roteiros/shorts/${s.id}`)).status, 404);
    await h.db.query("UPDATE pautas SET state = 'aprovacao' WHERE id = $1", [p2.id]);
  });

  it('revisor não recupera roteiro descartado pela equipe', async () => {
    const p3 = await one('SELECT p.id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 3');
    await h.db.query("UPDATE pautas SET state = 'descartada' WHERE id = $1", [p3.id]);
    assert.equal((await post(bento, `/acesso/roteiros/${p3.id}/estado`, { mover: 'revisar' }, `/acesso/roteiros/${p3.id}`)).status, 403);
  });

  it('quem entra por link não vê a Produção (material da equipe)', async () => {
    assert.equal((await bento.get(`/acesso/roteiros/${p1.id}/producao/titulos`)).status, 404);
    assert.doesNotMatch((await bento.get(`/acesso/roteiros/${p1.id}?aba=producao`)).text, /Títulos|Miniaturas|>Produção</);
  });

  it('POST sem o token do formulário é recusado', async () => {
    assert.equal((await bento.post(`/acesso/roteiros/${p1.id}/comentario`, { texto: 'oi' })).status, 403);
  });

  it('revogar derruba a sessão aberta e o link para de abrir', async () => {
    const l = await one("SELECT id FROM project_access_links WHERE name = 'Dr. José Bento'");
    await gestao.act(`/roteiros/links/${l.id}/revogar`, {}, { from: '/roteiros/links?projeto=2' });
    const r = await bento.get('/acesso/roteiros');
    assert.equal(r.status, 401); assert.match(r.text, /Link encerrado/);
    assert.equal((await enter(bentoToken)).r.status, 404);
  });
});
