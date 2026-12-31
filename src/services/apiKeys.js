// Chaves de API (Gestão > Sistema > Chaves de API): criar, revogar e medir o uso.
const crypto = require('crypto');
const db = require('../db/pool');
const P = require('../permissions');

const EXPIRY_DAYS = [7, 30, 90, 365];
const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

// mode: tudo (o que o dono pode) | leitura (idem, só GET) | escolher (perm[] marcadas)
async function create(user, body, ownerProjectIds) {
  const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (name.length < 2) return { error: 'Dê um nome à chave.' };
  const mode = ['tudo', 'leitura', 'escolher'].includes(body.mode) ? body.mode : null;
  if (!mode) return { error: 'Escolha o que a chave pode fazer.' };
  const chosen = [].concat(body.perm || []).filter((p) => Object.hasOwn(P.PERMISSIONS, p) && p !== 'api.manage');
  if (mode === 'escolher' && !chosen.length) return { error: 'Marque ao menos uma permissão.' };
  const days = body.days === 'sem' ? null : Number(body.days); // null: sem validade (só com essa escolha explícita)
  if (days !== null && !EXPIRY_DAYS.includes(days)) return { error: 'Escolha a validade.' };
  const projects = [...new Set([].concat(body.project_id || []).map(Number))].filter((id) => ownerProjectIds.includes(id));
  if (ownerProjectIds.length && !projects.length) return { error: 'Marque ao menos um projeto.' };
  // guarda o que ficou de fora, não o que entrou: funcionalidade nova passa a valer para toda chave sem mexer nela
  const off = mode === 'escolher' ? Object.keys(P.PERMISSIONS).filter((p) => p !== 'api.manage' && !chosen.includes(p)) : [];
  const denied = off.length ? off : null; // tudo marcado = chave sem restrição
  const key = `hss_${crypto.randomBytes(32).toString('base64url')}`;
  const { rows: [row] } = await db.query(
    `INSERT INTO api_keys (user_id, name, prefix, token_hash, denied, project_ids, read_only, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + ($8 || ' days')::interval) RETURNING id`,
    [user.id, name, key.slice(0, 10), hashKey(key), denied,
      projects.length === ownerProjectIds.length ? null : projects, mode === 'leitura', days]);
  return { id: row.id, key, name };
}

const SELECT = `SELECT k.*, u.name AS owner, u.email AS owner_email,
    CASE WHEN k.revoked_at IS NOT NULL THEN 'revogada' WHEN k.expires_at <= now() THEN 'vencida' ELSE 'ativa' END AS state,
    count(h.id) FILTER (WHERE h.at > now() - interval '30 days')::int AS calls,
    count(h.id) FILTER (WHERE h.at > now() - interval '30 days' AND h.method <> 'GET' AND h.status < 400)::int AS writes,
    count(h.id) FILTER (WHERE h.at > now() - interval '30 days' AND h.status >= 400)::int AS errors
  FROM api_keys k JOIN users u ON u.id = k.user_id LEFT JOIN api_key_hits h ON h.key_id = k.id`;
const GROUP = 'GROUP BY k.id, u.name, u.email';

// `ownerId` limita às chaves da própria pessoa (tela do Perfil); sem ele, todas (Gestão).
const list = async (ownerId = null) => (await db.query(`${SELECT} WHERE $1::uuid IS NULL OR k.user_id = $1 ${GROUP} ORDER BY (k.revoked_at IS NULL) DESC, k.created_at DESC`, [ownerId])).rows;

async function detail(id, ownerId = null) {
  const { rows: [key] } = await db.query(`${SELECT} WHERE k.id = $1 AND ($2::uuid IS NULL OR k.user_id = $2) ${GROUP}`, [id, ownerId]);
  if (!key) return null;
  const q = (sql) => db.query(sql, [id]).then((r) => r.rows);
  const [byDay, top, recent] = await Promise.all([
    q(`SELECT to_char(at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day, count(*)::int AS calls, count(*) FILTER (WHERE status >= 400)::int AS errors
         FROM api_key_hits WHERE key_id = $1 AND at > now() - interval '14 days' GROUP BY 1, (at AT TIME ZONE 'America/Sao_Paulo')::date ORDER BY (at AT TIME ZONE 'America/Sao_Paulo')::date DESC`),
    q(`SELECT method, regexp_replace(path, '/[0-9]+', '/:id', 'g') AS route, count(*)::int AS calls
         FROM api_key_hits WHERE key_id = $1 AND at > now() - interval '30 days' GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 15`),
    q('SELECT at, method, path, status, ms, ip FROM api_key_hits WHERE key_id = $1 ORDER BY id DESC LIMIT 100'),
  ]);
  return { key, byDay, top, recent };
}

const revoke = async (id, byUserId, ownerId = null) => (await db.query(
  'UPDATE api_keys SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR user_id = $3) RETURNING name', [id, byUserId, ownerId])).rows[0] || null;

const purge = () => db.query("DELETE FROM api_key_hits WHERE at < now() - interval '90 days'");

module.exports = { EXPIRY_DAYS, hashKey, create, list, detail, revoke, purge };
