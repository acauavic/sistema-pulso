// Links curtos do próprio painel (link.podcastpulso.com/maria). O domínio de SHORT_LINK_HOST chega aqui antes de tudo
// (src/app.js): o painel acha o nome, conta o clique e leva ao destino. Nome desconhecido vai para o site e fica anotado.
// O resto do sistema continua falando com services/yourls.js, que usa isto quando SHORT_LINK_HOST está configurado.
const crypto = require('crypto');
const QRCode = require('qrcode');
const config = require('../config');
const db = require('../db/pool');

const KEYWORD = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const MAX_MISSES = 500; // robô testando endereços não enche a tabela
// nomes que só robô procura: não viram aviso de "sem destino"
const NOISE = /^(admin|administrator|login|wp|wp-.*|wordpress|phpmyadmin|xmlrpc|api|user|config|env|backup|test|old|new|blog|cgi-bin|yourls-.*)$/;
const BOT = /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|linkedin|skype|embedly|curl|wget|headless|python|go-http/i;

const host = () => { try { return new URL(config.yourls.base).host.toLowerCase(); } catch { return ''; } };
const active = () => Boolean(config.yourls.internal && host());
const shortUrlOf = (keyword) => `${config.yourls.base}/${keyword}`;
const cleanKeyword = (v) => { let s = String(v || '').trim(); try { s = decodeURIComponent(s); } catch { /* fica como veio */ } return s.replace(/^https?:\/\/[^/]+\//i, '').replace(/^\/+|\/+$/g, '').toLowerCase(); };
const validKeyword = (k) => KEYWORD.test(k);

// Destino digitado: só http e https, e nunca o próprio encurtador (daria uma volta sem fim).
function cleanUrl(v) {
  let s = String(v || '').trim();
  if (!s || s.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.host.toLowerCase() === host()) return null;
    return u.toString();
  } catch { return null; }
}

const targetOf = (row) => (row.url.startsWith('/') ? require('./publicUrl').publicUrl(row.project_id, row.url) : row.url);

async function find(keyword) {
  const k = cleanKeyword(keyword);
  if (!validKeyword(k)) return null;
  return (await db.query('SELECT * FROM short_links WHERE keyword = $1', [k])).rows[0] || null;
}
const taken = async (k) => Boolean((await db.query('SELECT 1 FROM short_links WHERE keyword = $1 UNION ALL SELECT 1 FROM short_link_misses WHERE keyword = $1', [k])).rows.length);

async function insert({ keyword, url, title = '', projectId = null, guestId = null, userId = null }) {
  const { rows } = await db.query(
    `INSERT INTO short_links (project_id, keyword, url, title, guest_id, created_by) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (keyword) DO NOTHING RETURNING *`,
    [projectId || require('./projects').defaultId(), keyword, url, String(title || '').trim().slice(0, 160), guestId, userId]);
  if (rows[0]) await db.query('DELETE FROM short_link_misses WHERE keyword = $1', [keyword]);
  return rows[0] || null;
}

const randomKeyword = () => Array.from(crypto.randomBytes(5), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// Link automático (convite, direct da comunidade): o primeiro nome livre da lista. Destino que já tem link devolve o mesmo.
// Nome que está "sem destino" não é usado: pode ser o de um QR Code impresso.
async function shorten(longUrl, { title, keywords = [], projectId = null, guestId = null } = {}) {
  // página pública do projeto fica como caminho: se o endereço do projeto mudar, o link curto acompanha
  const home = require('./publicUrl').publicUrl(projectId, '/');
  if (longUrl.startsWith(home)) longUrl = longUrl.slice(home.length - 1);
  const { rows: [same] } = await db.query('SELECT keyword FROM short_links WHERE url = $1 ORDER BY id LIMIT 1', [longUrl]);
  if (same) return { shortUrl: shortUrlOf(same.keyword), keyword: same.keyword };
  for (const raw of [...keywords, randomKeyword(), randomKeyword(), randomKeyword()]) {
    const k = cleanKeyword(raw);
    if (!validKeyword(k) || await taken(k)) continue;
    const row = await insert({ keyword: k, url: longUrl, title, projectId, guestId });
    if (row) return { shortUrl: shortUrlOf(k), keyword: k };
  }
  throw new Error('Não achei um nome livre para o link curto. Tente de novo.');
}

const byId = async (id) => (await db.query('SELECT * FROM short_links WHERE id = $1', [id])).rows[0] || null;

// Link criado ou mudado à mão (Gestão > Ferramentas > QR Codes e links).
async function save(id, { keyword, url, title, userId = null }) {
  const to = cleanUrl(url);
  if (!to) return { error: 'Destino inválido. Use um endereço como https://site.com/pagina, que não seja um link curto do próprio painel.' };
  const name = String(title || '').trim().slice(0, 160);
  if (id) {
    const { rows } = await db.query('UPDATE short_links SET url = $2, title = $3, updated_at = now() WHERE id = $1 AND guest_id IS NULL RETURNING *', [id, to, name]);
    return rows[0] ? { link: rows[0] } : { error: 'Esse link não existe mais ou é de um convite (ele muda no cadastro do convidado).' };
  }
  const k = cleanKeyword(keyword) || randomKeyword();
  if (!validKeyword(k)) return { error: 'Nome inválido. Use letras sem acento, números, hífen ou sublinhado, ex.: promo-natal.' };
  const row = await insert({ keyword: k, url: to, title: name, userId });
  return row ? { link: row } : { error: `${host()}/${k} já existe. Escolha outro nome ou edite o link que já usa esse.` };
}

async function list() {
  const links = (await db.query("SELECT * FROM short_links WHERE guest_id IS NULL AND url NOT LIKE '/convite/%' ORDER BY created_at DESC, id DESC LIMIT 500")).rows;
  const invites = (await db.query('SELECT l.*, g.name AS guest_name FROM short_links l JOIN guests g ON g.id = l.guest_id ORDER BY l.created_at DESC, l.id DESC LIMIT 500')).rows;
  const misses = (await db.query('SELECT * FROM short_link_misses ORDER BY (note <> \'\') DESC, hits DESC, last_at DESC LIMIT 100')).rows;
  return { links, invites, misses };
}

async function miss(keyword) {
  if (!validKeyword(keyword) || NOISE.test(keyword)) return;
  await db.query(
    `INSERT INTO short_link_misses (keyword, hits) SELECT $1, 1
      WHERE EXISTS (SELECT 1 FROM short_link_misses WHERE keyword = $1) OR (SELECT count(*) FROM short_link_misses) < ${MAX_MISSES}
     ON CONFLICT (keyword) DO UPDATE SET hits = short_link_misses.hits + 1, last_at = now()`, [keyword]);
}

// O domínio dos links curtos. Sempre 302 sem cache: o destino pode mudar e todo clique passa por aqui.
async function middleware(req, res, next) {
  if (!active() || require('./publicUrl').bare(req.hostname) !== host().replace(/:\d+$/, '')) return next();
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' });
  if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).set('Allow', 'GET, HEAD').end();
  try {
    await require('./projects').refresh();
    const k = cleanKeyword(req.path);
    const counts = req.method === 'GET' && !BOT.test(req.get('user-agent') || '');
    const row = await find(k);
    if (row) {
      // o clique nunca segura nem derruba o redirecionamento
      if (counts) await db.query('UPDATE short_links SET clicks = clicks + 1, last_click_at = now() WHERE id = $1', [row.id]).catch((err) => console.error('Link curto: clique não contado:', err.message));
      return res.redirect(302, targetOf(row));
    }
    if (counts) await miss(k).catch((err) => console.error('Link curto: endereço sem destino não anotado:', err.message));
    return res.redirect(302, config.siteBaseUrl);
  } catch (err) {
    console.error('Link curto:', err.message);
    return res.redirect(302, config.siteBaseUrl);
  }
}

const stats = async () => (await db.query('SELECT count(*)::int AS total_links, coalesce(sum(clicks), 0)::int AS total_clicks FROM short_links')).rows[0];
const qrPng = (keyword) => QRCode.toBuffer(shortUrlOf(keyword), { type: 'png', width: 1200, margin: 4, errorCorrectionLevel: 'M' });
const qrSvg = (keyword) => QRCode.toString(shortUrlOf(keyword), { type: 'svg', margin: 4, errorCorrectionLevel: 'M' });

module.exports = { byId, qrSvg, active, host, shortUrlOf, cleanKeyword, cleanUrl, targetOf, find, shorten, save, list, miss, middleware, stats, qrPng };
