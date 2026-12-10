// Link pessoal (sem senha) de quem revisa ou acompanha roteiros: um por pessoa e projeto. O link troca o token por uma sessão
// em cookie (Path=/acesso) e redireciona para a lista; o token fica só na primeira URL. Revogar derruba as sessões.
// Mesmo modelo do link do patrocinador (sponsorSessions.js). Guarda só o hash do token.
const crypto = require('crypto');
const db = require('../db/pool');
const config = require('../config');
const { sha256, newToken, parseCookies } = require('../auth/sessions');
const publicUrl = require('./publicUrl');

const COOKIE = 'rt_acesso';
const DAYS = 90;
const PATH = '/acesso';
const ROLES = { revisor: 'Revisa (lê, edita, comenta e aprova)', leitor: 'Acompanha (só lê)' };
const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;
const cookieOpts = (extra = '') => `Path=${PATH}; HttpOnly; SameSite=Lax${config.isProd ? '; Secure' : ''}${extra}`;

async function create({ projectId, name, role, user }) {
  const nome = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!nome) return { error: 'Diga o nome da pessoa.' };
  if (!ROLES[role]) return { error: 'Escolha o que a pessoa pode fazer.' };
  const token = newToken();
  const { rows: [link] } = await db.query(
    'INSERT INTO project_access_links (project_id, name, role, token_hash, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [projectId, nome, role, sha256(token), user ? user.id : null]);
  return { link, token };
}

// Revogar: o link para de abrir e as sessões abertas caem na próxima página.
async function revoke(id, user) {
  const { rows: [link] } = await db.query(
    'UPDATE project_access_links SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING *', [id, user ? user.id : null]);
  await db.query('DELETE FROM access_sessions WHERE link_id = $1', [id]);
  return link || null;
}

async function byToken(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const { rows: [l] } = await db.query('SELECT * FROM project_access_links WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(token)]);
  return l || null;
}

const listFor = (projectId) => db.query(
  `SELECT l.*, u.name AS created_by_name FROM project_access_links l LEFT JOIN users u ON u.id = l.created_by
    WHERE l.project_id = $1 ORDER BY l.revoked_at IS NOT NULL, l.created_at DESC`, [projectId]).then((r) => r.rows);

async function startSession(res, link, req) {
  const token = newToken();
  await db.query("INSERT INTO access_sessions (link_id, token_hash, expires_at, user_agent) VALUES ($1, $2, now() + ($3 || ' days')::interval, $4)",
    [link.id, sha256(token), String(DAYS), String(req.get('user-agent') || '').slice(0, 300)]);
  await db.query('UPDATE project_access_links SET last_seen_at = now() WHERE id = $1', [link.id]);
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Max-Age=${DAYS * 86400}; ${cookieOpts()}`);
}

// { link, csrf } ou null. Renova a validade e o "visto por último" no máximo uma vez por hora.
async function load(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const { rows: [row] } = await db.query(
    `SELECT l.*, s.id AS session_id, s.last_seen_at AS session_seen FROM access_sessions s JOIN project_access_links l ON l.id = s.link_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND l.revoked_at IS NULL`, [hash]);
  if (!row) return null;
  if (Date.now() - new Date(row.session_seen).getTime() > 3600_000) {
    await db.query("UPDATE access_sessions SET last_seen_at = now(), expires_at = now() + ($2 || ' days')::interval WHERE id = $1", [row.session_id, String(DAYS)]);
    await db.query('UPDATE project_access_links SET last_seen_at = now() WHERE id = $1', [row.id]);
  }
  const { session_id: _s, session_seen: _t, token_hash: _h, ...link } = row;
  return { link, csrf: crypto.createHmac('sha256', config.sessionSecret).update(`rt:${hash}`).digest('hex') };
}

const csrfOk = (session, sent) => {
  const a = Buffer.from(String(session.csrf)); const b = Buffer.from(String(sent || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const clear = (res) => res.append('Set-Cookie', `${COOKIE}=; Max-Age=0; ${cookieOpts()}`);

function message(link, token, project) {
  const url = publicUrl.publicUrl(link.project_id, `${PATH}/${token}`);
  return `Olá, ${link.name}. Este é o seu link para os roteiros do ${project ? project.name : 'projeto'}: ${url}\nÉ só abrir, sem senha. O link é só seu; não repasse.`;
}

module.exports = { ROLES, COOKIE, create, revoke, byToken, listFor, startSession, load, csrfOk, clear, message, TOKEN_RE };
