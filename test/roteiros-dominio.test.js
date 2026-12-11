// Roteiros: com o endereço próprio do projeto (public_host), o link pessoal sai com ele, abre nele e não vai para o painel.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('roteiros: link no domínio do projeto', () => {
  let app; let gestao; let token;
  const HOST = 'p100.test';
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    await h.db.query('UPDATE projects SET public_host = $1 WHERE id = 2', [HOST]);
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
  });
  after(async () => {
    await h.db.query('UPDATE projects SET public_host = NULL WHERE id = 2');
    await app.close(); await h.db.close();
  });

  it('a mensagem leva o endereço do projeto', async () => {
    const r = await gestao.act('/roteiros/links', { nome: 'Dr. José Bento', papel: 'revisor', projeto: 2 }, { from: '/roteiros/links?projeto=2' });
    const m = r.text.match(/https:\/\/p100\.test\/acesso\/([A-Za-z0-9_-]{40,64})/);
    assert.ok(m, 'link no domínio do projeto'); token = m[1];
  });

  it('no domínio do projeto o link abre e a lista aparece (não vai para o painel)', async () => {
    const c = h.client(app.base);
    const r = await c.get(`/acesso/${token}`, { headers: { 'x-forwarded-host': HOST } });
    assert.equal(r.status, 302); assert.equal(r.location, '/acesso/roteiros');
    const lista = await c.get('/acesso/roteiros', { headers: { 'x-forwarded-host': HOST } });
    assert.equal(lista.status, 200); assert.match(lista.text, /Roteiros/);
  });

  it('aberto no domínio do painel, o link vai para o domínio do projeto', async () => {
    const r = await h.client(app.base).get(`/acesso/${token}`);
    assert.equal(r.status, 302); assert.equal(r.location, `https://${HOST}/acesso/${token}`);
  });
});
