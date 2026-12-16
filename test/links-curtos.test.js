// Links curtos do próprio painel (SHORT_LINK_HOST): o domínio do encurtador só redireciona, conta cliques, manda o desconhecido
// para o site e anota; os convites de antes voltam pela migração 117; o resto do sistema usa pelo services/yourls.js.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const h = require('./helpers');
const config = require('../src/config');
const yourls = require('../src/services/yourls');
const links = require('../src/services/shortLinks');

const TOOL = '/gestao/ferramentas/qr-codes';

describe('links curtos no painel', () => {
  let app; let gil; const was = { ...config.yourls };
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const open = (path, { host = 'link.teste.com', ua = 'Mozilla/5.0 (iPhone)', method = 'GET' } = {}) => fetch(`${app.base}${path}`, { method, redirect: 'manual', headers: { 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'user-agent': ua } });
  const clicks = async (k) => (await q('SELECT clicks FROM short_links WHERE keyword = $1', [k]))[0]?.clicks;

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    Object.assign(config.yourls, { base: 'https://link.teste.com', key: '', internal: true });
    await h.createUser({ name: 'Gil Gestão', email: 'gil@t.com', role: 'gestao' });
    await h.createUser({ name: 'Edu Editor', email: 'edu@t.com', role: 'produtora' });
    gil = h.client(app.base); await gil.login('gil@t.com');
  });
  after(async () => { Object.assign(config.yourls, was); await app.close(); await h.db.close(); });

  it('a migração devolve o link curto de cada convidado, no endereço do convite dele', async () => {
    await q("INSERT INTO guests (name, invite_token, short_url, short_keyword, project_id) VALUES ('Maria Souza', 'tok-maria', 'https://link.podcastpulso.com/Maria', 'maria', 1), ('Sem Link', 'tok-sem', NULL, NULL, 1)");
    const sql = fs.readFileSync(`${__dirname}/../src/db/migrations/117_links_curtos.sql`, 'utf8');
    await h.db.query(sql); await h.db.query(sql); // rodar de novo não duplica
    assert.deepEqual((await q('SELECT keyword, url FROM short_links')), [{ keyword: 'maria', url: '/convite/tok-maria' }]);
    const r = await open('/maria');
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), `${config.publicBaseUrl}/convite/tok-maria`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  it('maiúscula, barra no fim e parâmetros não atrapalham; robô e HEAD não contam clique', async () => {
    const n = await clicks('maria');
    for (const p of ['/Maria', '/maria/', '/maria?utm_source=x']) assert.match((await open(p)).headers.get('location'), /\/convite\/tok-maria$/);
    assert.equal((await open('/maria', { method: 'HEAD' })).status, 302);
    assert.equal((await open('/maria', { ua: 'WhatsApp/2.23' })).status, 302);
    assert.equal(await clicks('maria'), n + 3);
  });

  it('nada do painel abre nesse domínio, e o domínio do painel não vira encurtador', async () => {
    for (const p of ['/', '/login', '/convidados', '/convite/tok-maria', '/%E0%A4%A']) {
      const r = await open(p); assert.equal(r.status, 302, p); assert.equal(r.headers.get('location'), config.siteBaseUrl, p);
    }
    assert.equal((await open('/login', { method: 'POST' })).status, 405);
    assert.doesNotMatch((await open('/maria', { host: 'localhost' })).headers.get('location') || '', /convite/);
  });

  it('endereço desconhecido vai para o site e aparece em Sem destino; com destino, sai de lá e funciona', async () => {
    for (let i = 0; i < 2; i++) assert.equal((await open('/america')).headers.get('location'), config.siteBaseUrl);
    await open('/wp-login'); await open('/robo', { ua: 'Googlebot/2.1' });
    assert.deepEqual((await q("SELECT keyword, hits FROM short_link_misses WHERE keyword IN ('america','wp-login','robo')")), [{ keyword: 'america', hits: 2 }]);
    assert.match((await gil.get(TOOL)).text, /link\.teste\.com\/america/);
    await gil.act(TOOL, { nome: 'america', destino: 'https://patrocinador.com.br/pulso', titulo: 'QR da moldura' }, { from: TOOL });
    assert.equal((await open('/america')).headers.get('location'), 'https://patrocinador.com.br/pulso');
    assert.equal((await q("SELECT 1 FROM short_link_misses WHERE keyword = 'america'")).length, 0);
  });

  it('o convite novo ganha nome livre e nunca ocupa um endereço sem destino (pode ser de um QR Code impresso)', async () => {
    await q("INSERT INTO short_link_misses (keyword, hits) VALUES ('healthscale', 0)");
    const [g] = await q("INSERT INTO guests (name, project_id) VALUES ('Maria Lima', 1) RETURNING *");
    const r = await require('../src/services/guests').generateInvite(g, null);
    assert.equal(r.shortUrl, 'https://link.teste.com/marialima'); assert.equal(r.warning, null);
    assert.equal((await open('/marialima')).headers.get('location'), r.longUrl);
    assert.equal((await q("SELECT guest_id FROM short_links WHERE keyword = 'marialima'"))[0].guest_id, g.id);
    const c = await yourls.shorten('https://x.com/a', { keywords: ['healthscale', 'x-a'] });
    assert.equal(c.keyword, 'x-a');
    assert.equal((await yourls.shorten('https://x.com/a', { keywords: ['outro'] })).keyword, 'x-a', 'o mesmo destino devolve o mesmo link');
  });

  it('cliques, destino e teste de conexão usam a tabela do painel', async () => {
    await open('/x-a');
    assert.equal(await yourls.clicks('https://link.teste.com/x-a'), 1);
    assert.equal(await yourls.clicks('https://link.teste.com/nada'), null);
    assert.equal(await yourls.expand('https://link.teste.com/x-a'), 'https://x.com/a');
    assert.ok((await yourls.ping()).total_links >= 3);
  });

  it('editar muda o destino e mantém o QR Code; destino ruim, nome repetido e convite são recusados', async () => {
    const [l] = await q("SELECT id FROM short_links WHERE keyword = 'america'");
    await gil.act(`${TOOL}/${l.id}`, { destino: 'patrocinador.com.br/novo', titulo: 'QR' }, { from: TOOL });
    assert.equal((await open('/america')).headers.get('location'), 'https://patrocinador.com.br/novo');
    for (const u of ['javascript:alert(1)', '', 'ftp://x.com', 'https://link.teste.com/america']) assert.ok((await links.save(l.id, { url: u })).error, u);
    assert.match((await links.save(null, { keyword: 'America', url: 'https://a.com' })).error, /já existe/);
    assert.match((await links.save(null, { keyword: 'com espaço', url: 'https://a.com' })).error, /inválido/);
    const [m] = await q("SELECT id FROM short_links WHERE keyword = 'maria'");
    assert.ok((await links.save(m.id, { url: 'https://a.com' })).error);
    const png = await links.qrPng('america'); assert.equal(png.subarray(1, 4).toString(), 'PNG');
    const r = await gil.get(`${TOOL}/${l.id}/qr.png`); assert.equal(r.status, 200);
  });

  it('a ferramenta: criar mostra o QR Code na hora; trocar o destino não muda a imagem', async () => {
    assert.match((await gil.get('/gestao')).text, /href="\/gestao\/ferramentas\/qr-codes"/);
    assert.equal((await gil.get('/gestao/links')).location, TOOL);
    const r = await gil.act(TOOL, { nome: 'cartaz', destino: 'https://a.com/um', titulo: 'Cartaz da recepção' }, { from: TOOL });
    const [l] = await q("SELECT id FROM short_links WHERE keyword = 'cartaz'");
    assert.equal(r.location, `${TOOL}?qr=${l.id}`);
    const page = (await gil.get(r.location)).text;
    assert.match(page, /data-open-on-load/); assert.match(page, /Cartaz da recepção/); assert.match(page, /qr\.png\?baixar=1/);
    assert.doesNotMatch((await gil.get(`${TOOL}?qr=abc`)).text, /data-open-on-load/);
    const before = (await gil.get(`${TOOL}/${l.id}/qr.svg`)).text; assert.match(before, /^<svg/);
    await gil.act(`${TOOL}/${l.id}`, { destino: 'https://b.com/dois', titulo: 'Cartaz da recepção' }, { from: TOOL });
    assert.equal((await gil.get(`${TOOL}/${l.id}/qr.svg`)).text, before);
    assert.equal((await open('/cartaz')).headers.get('location'), 'https://b.com/dois');
  });

  it('só a gestão entra', async () => {
    const edu = h.client(app.base); await edu.login('edu@t.com');
    assert.equal((await edu.get(TOOL)).status, 403);
  });
});
