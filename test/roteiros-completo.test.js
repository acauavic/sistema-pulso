// Roteiros: o que fecha o módulo (criar roteiro, mandar para revisão, adicionar Short, quadro e duração, histórico dos Shorts,
// revogar link de outro projeto e o atalho para montar a gravação).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];

describe('roteiros: completar o módulo', () => {
  let app; let gestao; let revisor; let session;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    await h.createUser({ name: 'Pri Produtora', email: 'p@t.com', role: 'produtora', projects: [2] });
    const r = await require('../src/scripts/importRoteiros').importDir({ dir: path.join(__dirname, 'fixtures', 'roteiros'), project: 'projeto-100', sessionDate: '2099-12-14' });
    session = r.session;
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
    revisor = h.client(app.base); await revisor.login('p@t.com');
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('a importação guarda quadro e duração, e o roteiro mostra', async () => {
    const m = await one('SELECT m.formato FROM episode_metadata m JOIN episodes e ON e.id = m.episode_id WHERE e.project_id = 2 AND e.number = 4');
    assert.equal(m.formato, 'Pergunta 100 · 12 min');
    const p = await one('SELECT p.id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 4');
    assert.match((await gestao.get(`/roteiros/${p.id}`)).text, /Vídeo 04 · Pergunta 100 · 12 min/);
  });

  it('novo roteiro cria o vídeo com o próximo número, na gravação, em escrita', async () => {
    const page = await gestao.get('/roteiros/novo?projeto=2');
    assert.equal(page.status, 200);
    const r = await gestao.act('/roteiros/novo', { titulo: 'Sono depois dos 60', projeto: 2, sessao: session, formato: 'Tem estudo? · 10 min' }, { from: '/roteiros/novo?projeto=2' });
    assert.equal(r.status, 302);
    const ep = await one("SELECT * FROM episodes WHERE project_id = 2 AND title = 'Sono depois dos 60'");
    assert.equal(ep.number, 11); assert.equal(ep.session_id, session); assert.equal(ep.session_position, 11); assert.equal(ep.format, 'video');
    const p = await one("SELECT * FROM pautas WHERE episode_id = $1 AND kind = 'roteiro'", [ep.id]);
    assert.equal(p.state, 'elaboracao');
    assert.match(r.location, new RegExp(`/roteiros/${p.id}\\?editar=1`));
  });

  it('roteiro em escrita vai para revisão pela equipe e aparece para quem entra por link', async () => {
    const p = await one("SELECT p.id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.title = 'Sono depois dos 60'");
    const page = await gestao.get(`/roteiros/${p.id}`);
    assert.match(page.text, /Enviar para revisão/);
    await gestao.act(`/roteiros/${p.id}/estado`, { mover: 'enviar' }, { from: `/roteiros/${p.id}` });
    assert.equal((await one('SELECT state FROM pautas WHERE id = $1', [p.id])).state, 'aprovacao');
    assert.ok(await one("SELECT id FROM pauta_events WHERE pauta_id = $1 AND message LIKE 'Enviado para revisão%'", [p.id]));
  });

  it('adicionar Short pela produção', async () => {
    const p = await one('SELECT p.id, p.episode_id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 1');
    const r = await gestao.act(`/roteiros/${p.id}/shorts`, { trecho: 'O hábito que mais pesa', origem: 'a_parte' }, { from: `/roteiros/${p.id}/producao/shorts` });
    assert.equal(r.status, 302);
    const s = await one("SELECT * FROM roteiro_shorts WHERE episode_id = $1 AND trecho = 'O hábito que mais pesa'", [p.episode_id]);
    assert.equal(s.origem, 'a_parte'); assert.equal(s.position, 3); assert.equal(s.state, 'aprovacao');
  });

  it('mudar estado de Short entra no histórico do roteiro', async () => {
    const p = await one('SELECT p.id, p.episode_id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 1');
    const s = await one("SELECT id FROM roteiro_shorts WHERE episode_id = $1 AND origem = 'a_parte'", [p.episode_id]);
    await gestao.act(`/roteiros/shorts/${s.id}`, { acao: 'gravado', feito: '1' }, { from: `/roteiros/shorts/${s.id}` });
    await gestao.act(`/roteiros/shorts/${s.id}`, { acao: 'descartar' }, { from: `/roteiros/shorts/${s.id}` });
    const ev = (await h.db.query('SELECT message FROM pauta_events WHERE pauta_id = $1', [p.id])).rows.map((r) => r.message).join('\n');
    assert.match(ev, /Short 4: gravado/); assert.match(ev, /Short 4: descartado/);
  });

  it('a página do vídeo no Studio abre com o roteiro descartado', async () => {
    const p = await one('SELECT p.id, p.episode_id FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 9');
    await gestao.act(`/roteiros/${p.id}/estado`, { mover: 'descartar' }, { from: `/roteiros/${p.id}` });
    const r = await gestao.get(`/episodios/${p.episode_id}`);
    assert.equal(r.status, 200);
    assert.match(r.text, /Descartado/);
  });

  it('a lista leva a montar a gravação e a criar roteiro', async () => {
    const r = await gestao.get('/roteiros?projeto=2');
    assert.match(r.text, new RegExp(`href="/sessoes/${session}"`)); assert.match(r.text, /href="\/roteiros\/novo/);
  });

  it('revogar link de um projeto que não é o do menu funciona e avisa', async () => {
    const l = await one("INSERT INTO project_access_links (project_id, name, role, token_hash) VALUES (2, 'Dr. Sang', 'revisor', 'hx') RETURNING id");
    await h.db.query('UPDATE users SET last_project_id = 1 WHERE email = $1', ['g@t.com']);
    const r = await gestao.act(`/roteiros/links/${l.id}/revogar`, {}, { from: '/roteiros/links?projeto=2' });
    assert.equal(r.status, 302);
    assert.ok((await one('SELECT revoked_at FROM project_access_links WHERE id = $1', [l.id])).revoked_at);
  });
});
