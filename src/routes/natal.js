// Natal que Pulsa (podcastpulso.com/natal): página pública da campanha e os dois fluxos de doação (cartinha e PIX livre).
// O Caddy manda podcastpulso.com/natal* para cá. Sem login e sem CSRF (montada antes da sessão): os envios são da mesma origem
// (originCheck confere o Origin), têm isca, limite por IP e, com as chaves, o "não sou robô". Quem fez cada passo é o navegador
// do cookie natal_r: a reserva da cartinha, a doação e o "Já fiz o PIX" só valem para ele.
// Com JavaScript, a página abre os fluxos numa camada por cima (fetch com resposta JSON); sem JavaScript, os mesmos passos são
// páginas (/natal/cartinha, /natal/pix, /natal/doacao/:token) com formulários comuns.
const express = require('express');
const crypto = require('crypto');
const natal = require('../services/natal');
const contacts = require('../services/contacts');
const webImage = require('../services/webImage');
const b2 = require('../services/b2');
const turnstile = require('../services/turnstile');
const mw = require('../middleware');
const { createLimiter } = require('../auth/rateLimit');
const { wrap } = require('../utils/wrap');

const router = express.Router();
const BASE = '/natal';
const COOKIE = 'natal_r';
const PAGE_URL = 'https://podcastpulso.com/natal';
const ENCERRAMENTO = Date.UTC(2026, 11, 31); // 31/12/2026, o último dia da campanha
const ENCONTRO = Date.UTC(2026, 11, 15); // 15/12/2026, o Pulso ao vivo; depois dele a página não fala mais do encontro
const OG_IMAGE = `${PAGE_URL}/a/natal/img/og.jpg`;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const sorteioLimiter = createLimiter({ name: 'natal_sorteio', max: 30, windowMs: 10 * 60_000 });
const doacaoLimiter = createLimiter({ name: 'natal_doacao', max: 12, windowMs: 10 * 60_000 });
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; "
  + "connect-src 'self'; frame-src https://www.youtube-nocookie.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const HEADERS = { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
// Fotos da campanha: a página só mostra as que existem em public/natal/img/fotos (hero.*, dia-*.*, fim.*), lidas ao subir.
const FOTOS = (() => {
  let files = [];
  try { files = require('fs').readdirSync(require('path').join(mw.staticDir, 'natal/img/fotos')).filter((f) => /\.(webp|jpe?g)$/i.test(f)).sort(); } catch { /* sem a pasta: página sem fotos */ }
  return { hero: files.find((f) => /^hero\./i.test(f)) || null, fim: files.find((f) => /^fim\./i.test(f)) || null, dia: files.filter((f) => /^dia-/i.test(f)) };
})();
const SHARE_TEXT = `Eu fiz um Natal pulsar. Faz o seu também: ${PAGE_URL}`;

// Arquivos da página (CSS, JS, fontes, imagens) pelo mesmo caminho do proxy: podcastpulso.com só manda /natal* para cá.
router.use(`${BASE}/a`, require('../utils/staticFiles').staticFiles(mw.staticDir));

// ---- cookie da campanha ----
function readCookie(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)natal_r=([A-Za-z0-9_-]{20,64})/);
  return m ? m[1] : null;
}
function tokenOf(req, res) {
  let t = readCookie(req);
  if (!t) {
    t = crypto.randomBytes(24).toString('base64url');
    res.cookie(COOKIE, t, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: BASE, maxAge: 2 * 3600_000 });
  }
  return t;
}

// ---- formato do que a página mostra ----
const money = (c) => { const v = Number(c) / 100; return Number.isInteger(v) ? v.toLocaleString('pt-BR') : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const cardOf = (c) => c && ({ numero: String(c.numero).padStart(3, '0'), genero: c.genero === 'menina' ? 'Menina' : 'Menino', nome: c.nome, faixa: c.faixa_etaria, presente: c.presente, valor: money(c.valor) });
// Dias até uma data (o fim da campanha, se não disser outra) pelo calendário de Brasília: 0 no próprio dia, negativo depois dele.
const brDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
function diasRestantes(now = new Date(), ate = ENCERRAMENTO) {
  const [y, m, d] = brDay.format(now).split('-').map(Number);
  return Math.round((ate - Date.UTC(y, m - 1, d)) / 86_400_000);
}
// Origem da visita (link do Instagram com UTM): só as chaves utm_, cada uma com até 100 caracteres.
function utmOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const k of UTM_KEYS) if (typeof raw[k] === 'string' && raw[k].trim()) out[k] = raw[k].trim().slice(0, 100);
  return Object.keys(out).length ? out : null;
}
const wantsJson = (req) => req.is('application/json') || /json/.test(req.get('accept') || '');
const bodyOf = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

async function common() {
  const [s, nomes, apoiadoras, counts, cts, amostra] = await Promise.all([natal.settings(), natal.lineNames(), natal.apoiadoras({ ativas: true }), natal.cartinhaCounts(), contacts.current(), natal.sampleCartinhas(8)]);
  const empresaNumero = cts.patrocinio && cts.patrocinio.number;
  return {
    s, nomes, apoiadoras, livres: counts.livres, totalCartinhas: counts.total, dias: diasRestantes(), temEncontro: diasRestantes(new Date(), ENCONTRO) >= 0, money, assetV: mw.ASSET_VERSION, base: BASE,
    pageUrl: PAGE_URL, ogImage: OG_IMAGE, fotos: FOTOS, amostra: amostra.map(cardOf),
    shareUrl: `https://wa.me/?text=${encodeURIComponent(SHARE_TEXT)}`,
    empresaWa: empresaNumero ? `https://wa.me/${empresaNumero}?text=${encodeURIComponent('Quero apoiar o Natal que Pulsa')}` : null,
    pixMin: natal.PIX_MIN, pixMax: natal.PIX_MAX,
  };
}

// ---- página ----
router.get(BASE, turnstile.page, wrap(async (req, res) => {
  res.set(HEADERS).render('natal/page', { ...(await common()), turnstileKey: res.locals.turnstileKey });
}));

router.get(`${BASE}/linha.json`, wrap(async (req, res) => {
  res.set({ 'Cache-Control': 'public, max-age=30' }).json({ nomes: await natal.lineNames() });
}));

router.get(`${BASE}/apoiadora/:id(\\d+)/logo`, wrap(async (req, res) => {
  const a = (await natal.apoiadoras({ ativas: true })).find((x) => x.id === Number(req.params.id));
  if (!a) return res.status(404).send('Logo não encontrada.');
  const headers = { 'Cache-Control': 'public, max-age=3600', 'Content-Security-Policy': "default-src 'none'; sandbox" };
  return webImage.send(req, res, {
    key: a.logo_key, maxSide: 600, headers,
    fallback: async () => {
      const obj = await b2.getObject(a.logo_key).catch(() => null);
      if (!obj) return res.status(404).send('Logo não encontrada.');
      res.set({ ...headers, 'Content-Type': obj.headers.get('content-type') || 'image/png', 'X-Content-Type-Options': 'nosniff' });
      return res.send(Buffer.from(await obj.arrayBuffer()));
    },
  });
}));

// ---- cartinha ----
async function closed(req, res, back) {
  if ((await natal.settings()).aberta) return false;
  if (wantsJson(req)) res.status(409).json({ ok: false, error: 'A campanha está encerrada. Obrigado por fazer parte.' });
  else res.redirect(303, back);
  return true;
}

for (const [path, action] of [['pegar', (t, ip) => natal.current(t).then((c) => c || natal.draw(t, { ip }))], ['outra', (t, ip) => natal.another(t, { ip })]]) {
  router.post(`${BASE}/cartinha/${path}`, wrap(async (req, res) => {
    if (await closed(req, res, `${BASE}/cartinha`)) return;
    if (!await sorteioLimiter.hit(req.ip)) {
      return wantsJson(req) ? res.status(429).json({ ok: false, error: 'Muitas cartinhas seguidas. Espere alguns minutos e tente de novo.' }) : res.redirect(303, `${BASE}/cartinha?erro=limite`);
    }
    let c;
    try { c = await action(tokenOf(req, res), req.ip); } catch (err) {
      if (!err.expose) throw err;
      return wantsJson(req) ? res.status(429).json({ ok: false, error: err.message }) : res.redirect(303, `${BASE}/cartinha?erro=limite`);
    }
    if (wantsJson(req)) return c ? res.json({ ok: true, cartinha: cardOf(c) }) : res.json({ ok: false, esgotou: true });
    return res.redirect(303, c ? `${BASE}/cartinha` : `${BASE}/pix?esgotou=1`);
  }));
}

router.get(`${BASE}/cartinha`, turnstile.page, wrap(async (req, res) => {
  const t = readCookie(req);
  const c = t ? await natal.current(t) : null;
  res.set(HEADERS).render('natal/passo', { ...(await common()), passo: 'cartinha', cartinha: cardOf(c), erro: String(req.query.erro || ''), turnstileKey: res.locals.turnstileKey });
}));

router.get(`${BASE}/pix`, turnstile.page, wrap(async (req, res) => {
  const pedido = String(req.query.valor || '');
  const valorEscolhido = ['50', '100', '200', '500', 'outro'].includes(pedido) ? pedido : '100';
  res.set(HEADERS).render('natal/passo', { ...(await common()), passo: 'pix', esgotou: req.query.esgotou === '1', valorEscolhido, erro: String(req.query.erro || ''), turnstileKey: res.locals.turnstileKey });
}));

// ---- doação ----
router.post(`${BASE}/doacao`, wrap(async (req, res) => {
  const body = bodyOf(req);
  const tipo = body.tipo === 'cartinha' ? 'cartinha' : 'pix';
  const back = tipo === 'cartinha' ? `${BASE}/cartinha` : `${BASE}/pix`;
  const no = (status, field, error) => (wantsJson(req) ? res.status(status).json({ ok: false, field, error }) : res.redirect(303, `${back}?erro=${encodeURIComponent(field || 'limite')}`));
  if (await closed(req, res, back)) return;
  if (typeof body.site === 'string' ? body.site.trim() : body.site) return no(400, 'limite', 'Não conseguimos registrar agora. Tente de novo em alguns minutos.'); // isca
  if (!await doacaoLimiter.hit(req.ip)) return no(429, 'limite', 'Muitos envios seguidos. Espere alguns minutos e tente de novo.');
  if (![].concat(body.lgpd).some((v) => v === '1' || v === true || v === 'on')) return no(400, 'lgpd', 'Para seguir, aceite o uso dos seus dados para a confirmação da doação.');
  if (!(await turnstile.verify(turnstile.tokenOf(body), req.ip)).ok) return no(400, 'robo', turnstile.MESSAGE);
  const outro = typeof body.outro === 'string' ? body.outro.trim() : '';
  const valor = outro || body.valor; // digitou outro valor: é ele que vale, mesmo sem marcar a opção (formulário sem JavaScript)
  let d;
  try {
    d = await natal.createDonation({
      tipo, token: tokenOf(req, res), valorCents: valor, nome: body.nome, whatsapp: body.whatsapp, email: body.email,
      aparecer: [].concat(body.aparecer).some((v) => v === '1' || v === true || v === 'on'), ip: req.ip,
      utm: utmOf(body.utm),
    });
  } catch (err) {
    if (err.expose) return no(400, err.field, err.message);
    throw err;
  }
  if (!wantsJson(req)) return res.redirect(303, `${BASE}/doacao/${d.token}`);
  const pix = await natal.pixFor(d);
  return res.json({ ok: true, token: d.token, valor: money(d.valor), txid: d.pix_txid, copiaECola: pix.copiaECola, qrSvg: pix.qrSvg });
}));

router.get(`${BASE}/doacao/:token`, wrap(async (req, res) => {
  const d = await natal.donationFor(req.params.token, readCookie(req));
  if (!d) return res.status(404).set(HEADERS).render('natal/passo', { ...(await common()), passo: 'perdido' });
  const pix = await natal.pixFor(d);
  res.set(HEADERS).render('natal/passo', {
    ...(await common()), passo: req.query.feito === '1' && d.informou_pix_em ? 'obrigado' : 'pagar', doacao: d, valor: money(d.valor), pix,
    cartinha: d.cartinha_id ? cardOf({ numero: d.numero, genero: d.genero, nome: d.crianca, faixa_etaria: d.faixa_etaria, presente: d.presente, valor: d.valor }) : null,
  });
}));

router.post(`${BASE}/doacao/:token/feito`, wrap(async (req, res) => {
  const d = await natal.informPaid(req.params.token, readCookie(req));
  if (!d) return wantsJson(req) ? res.status(404).json({ ok: false, error: 'Não encontramos esta doação neste navegador.' }) : res.redirect(303, BASE);
  if (wantsJson(req)) return res.json({ ok: true, nome: d.aparecer_na_linha ? d.nome : null });
  return res.redirect(303, `${BASE}/doacao/${d.token}?feito=1`);
}));

// Endereço que não existe dentro de /natal: a página da campanha, e não o login do painel (que o site não tem).
router.use(BASE, wrap(async (req, res) => {
  if (wantsJson(req) && req.method !== 'GET') return res.status(404).json({ ok: false, error: 'Não encontramos este endereço.' });
  return res.status(404).set(HEADERS).render('natal/passo', { ...(await common()), passo: 'naoexiste' });
}));

module.exports = router;
module.exports.diasRestantes = diasRestantes;
module.exports.utmOf = utmOf;
