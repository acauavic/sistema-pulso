const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const natal = require('../src/services/natal');
const pix = require('../src/services/pix');

const q = (sql, p) => h.db.query(sql, p);
const dados = { nome: 'Carla Dias', whatsapp: '(11) 91234-5678', email: 'carla@x.com', aparecer: '1', lgpd: '1' };

// Cliente que fala JSON com a página (o que o natal.js faz) e guarda o cookie da campanha.
function json(base) {
  const c = h.client(base);
  c.postJson = async (path, body = {}, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', accept: 'application/json', origin: base, cookie: c.cookie(), ...headers }, body: JSON.stringify(body) });
    for (const ck of res.headers.getSetCookie?.() || []) { const [pair] = ck.split(';'); const i = pair.indexOf('='); c.setCookie(pair.slice(0, i), pair.slice(i + 1)); }
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* página */ }
    return { status: res.status, data, text, location: res.headers.get('location') };
  };
  return c;
}

describe('Natal que Pulsa: página pública e fluxos', () => {
  let app;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
  });
  beforeEach(async () => {
    await q('TRUNCATE natal_doacoes, natal_cartinhas, natal_linha_manual, natal_apoiadoras, rate_hits RESTART IDENTITY CASCADE');
    await q("DELETE FROM app_settings WHERE key LIKE 'natal_%'");
  });
  after(async () => { await app.close(); await h.db.close(); });

  function cli() {
    const c = json(app.base);
    const jar = {};
    c.cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    c.setCookie = (k, v) => { jar[k] = v; };
    return c;
  }

  it('a página abre com CSP própria, os nomes confirmados e nenhum valor na linha', async () => {
    const d = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 7300, nome: 'Bruno Lima', whatsapp: '11912345678', email: 'b@x.com' });
    await natal.confirm(d.id, null);
    const r = await h.client(app.base).get('/natal');
    assert.equal(r.status, 200);
    const csp = r.headers.get('content-security-policy');
    assert.ok(csp.includes("script-src 'self'")); assert.ok(!csp.includes('unsafe-inline'));
    assert.ok(csp.includes('https://www.youtube-nocookie.com'));
    assert.ok(r.text.includes('Bruno Lima'));
    assert.ok(!r.text.includes('73,00') && !r.text.includes('R$ 73'));
    assert.ok(!/style="/.test(r.text));
    const linha = JSON.parse((await h.client(app.base).get('/natal/linha.json')).text);
    assert.deepEqual(linha.nomes, ['Bruno Lima']);
  });

  it('pegar uma cartinha devolve a cartinha e deixa o cookie; outra troca', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Boneca', valorCents: 12000 });
    await natal.createCartinha({ genero: 'menino', faixa: '9 a 11 anos', presente: '', valorCents: 13050 });
    const c = cli();
    const r = await c.postJson('/natal/cartinha/pegar');
    assert.equal(r.status, 200); assert.equal(r.data.ok, true);
    assert.match(r.data.cartinha.numero, /^00[12]$/);
    assert.ok(c.cookie().includes('natal_r='));
    const again = await c.postJson('/natal/cartinha/pegar');
    assert.equal(again.data.cartinha.numero, r.data.cartinha.numero); // a mesma enquanto a reserva vale
    const outra = await c.postJson('/natal/cartinha/outra');
    assert.notEqual(outra.data.cartinha.numero, r.data.cartinha.numero);
    assert.ok(['120', '130,50'].includes(outra.data.cartinha.valor));
  });

  it('sem cartinhas: avisa que esgotou e a página leva ao PIX', async () => {
    const r = await cli().postJson('/natal/cartinha/pegar');
    assert.equal(r.data.ok, false); assert.equal(r.data.esgotou, true);
    const page = await h.client(app.base).get('/natal');
    assert.ok(page.text.includes('Todas as cartinhas foram adotadas'));
  });

  it('doação de cartinha: valor da cartinha no PIX, QR em SVG, txid e "Já fiz o PIX"', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Boneca', valorCents: 12000 });
    const c = cli();
    await c.postJson('/natal/cartinha/pegar');
    const r = await c.postJson('/natal/doacao', { tipo: 'cartinha', ...dados });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.valor, '120');
    assert.ok(r.data.copiaECola.includes('5406120.00'));
    assert.ok(r.data.copiaECola.includes('011465698052000129'));
    assert.equal(r.data.copiaECola.slice(-4), pix.crc16(r.data.copiaECola.slice(0, -4)));
    assert.ok(r.data.qrSvg.startsWith('<svg'));
    assert.equal(r.data.txid, 'NATAL0001');
    const outro = cli();
    assert.equal((await outro.postJson(`/natal/doacao/${r.data.token}/feito`)).status, 404);
    const feito = await c.postJson(`/natal/doacao/${r.data.token}/feito`);
    assert.equal(feito.data.ok, true); assert.equal(feito.data.nome, 'Carla Dias');
    const { rows: [cart] } = await q('SELECT status FROM natal_cartinhas');
    assert.equal(cart.status, 'aguardando');
  });

  it('PIX livre: "1.250,50" vale R$ 1.250,50; "5" é recusado; sem aceite, recusa', async () => {
    const c = cli();
    const ok = await c.postJson('/natal/doacao', { tipo: 'pix', valor: 'outro', outro: '1.250,50', ...dados });
    assert.equal(ok.data.ok, true, ok.text);
    assert.ok(ok.data.copiaECola.includes('54071250.50'));
    const pouco = await c.postJson('/natal/doacao', { tipo: 'pix', valor: 'outro', outro: '5', ...dados });
    assert.equal(pouco.data.field, 'valor');
    const semAceite = await c.postJson('/natal/doacao', { tipo: 'pix', valor: '100', ...dados, lgpd: '' });
    assert.equal(semAceite.data.field, 'lgpd');
    const email = await c.postJson('/natal/doacao', { tipo: 'pix', valor: '100', ...dados, email: 'nada' });
    assert.equal(email.data.field, 'email');
  });

  it('isca preenchida não grava; Origin de outro site leva 403', async () => {
    const c = cli();
    const isca = await c.postJson('/natal/doacao', { tipo: 'pix', valor: '100', ...dados, site: 'http://spam' });
    assert.equal(isca.data.ok, false);
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_doacoes')).rows[0].n, 0);
    const fora = await c.postJson('/natal/doacao', { tipo: 'pix', valor: '100', ...dados }, { origin: 'https://golpe.example' });
    assert.equal(fora.status, 403);
  });

  it('sem JavaScript: formulário comum leva à página do PIX e ao obrigado', async () => {
    const c = h.client(app.base);
    const r = await c.post('/natal/doacao', { tipo: 'pix', valor: '50', ...dados }, { headers: { origin: app.base } });
    assert.equal(r.status, 303);
    assert.match(r.location, /^\/natal\/doacao\/[A-Za-z0-9_-]+$/);
    const pagar = await c.get(r.location);
    assert.equal(pagar.status, 200);
    assert.ok(pagar.text.includes('<svg')); assert.ok(pagar.text.includes('5405') || pagar.text.includes('540550.00'));
    assert.equal((await h.client(app.base).get(r.location)).status, 404); // outro navegador não vê
    const feito = await c.post(`${r.location}/feito`, {}, { headers: { origin: app.base } });
    assert.equal(feito.status, 303);
    const obrigado = await c.get(feito.location);
    assert.ok(obrigado.text.includes('Carla Dias'));
  });

  it('revisão: sem JavaScript, o "outro valor" digitado vale mesmo sem marcar a opção', async () => {
    const c = h.client(app.base);
    const r = await c.post('/natal/doacao', { tipo: 'pix', valor: '100', outro: '75,00', ...dados }, { headers: { origin: app.base } });
    assert.equal(r.status, 303);
    const { rows: [d] } = await q('SELECT valor FROM natal_doacoes');
    assert.equal(d.valor, 7500);
  });

  it('a realização mostra HealthScale, Estúdio Black House e Igreja 640', async () => {
    const r = await h.client(app.base).get('/natal');
    for (const alt of ['HealthScale', 'Estúdio Black House', 'Igreja 640']) assert.ok(r.text.includes(`alt="${alt}"`), alt);
    assert.ok(r.text.includes('/natal/a/natal/img/igreja-640.webp'));
    assert.equal((await h.client(app.base).get('/natal/a/natal/img/igreja-640.webp')).status, 200);
  });

  it('campanha encerrada: os envios são recusados com uma frase', async () => {
    await natal.saveSettings({ aberta: false });
    const r = await cli().postJson('/natal/doacao', { tipo: 'pix', valor: '100', ...dados });
    assert.equal(r.status, 409); assert.match(r.data.error, /encerrada/);
    const page = await h.client(app.base).get('/natal');
    assert.ok(page.text.includes('encerrada'));
  });
});
