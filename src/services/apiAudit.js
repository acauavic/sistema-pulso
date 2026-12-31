// Gestão > Chaves de API > Auditoria: o que todas as chaves fizeram e o que foge do normal.
const db = require('../db/pool');

// shortcut: limites fixos; viram ajuste na tela se o uso real der alarme falso.
const LIMITS = { denied: 10, burst: 120, deletes: 10 };
const DELETE_PATH = String.raw`/(excluir|apagar|remover)(/|$)`;

const who = 'k.id AS key_id, k.name AS key_name, u.name AS owner, (k.revoked_at IS NULL) AS live';
const from = 'FROM api_key_hits h LEFT JOIN api_keys k ON k.id = h.key_id LEFT JOIN users u ON u.id = k.user_id';
const rows = (sql, params) => db.query(sql, params).then((r) => r.rows);

async function alerts() {
  const [unknown, dead, denied, burst, deletes, newIp] = await Promise.all([
    rows(`SELECT h.ip, count(*)::int AS n, max(h.at) AS last FROM api_key_hits h WHERE h.key_id IS NULL AND h.at > now() - interval '7 days' GROUP BY h.ip`),
    rows(`SELECT ${who}, h.ip, count(*)::int AS n, max(h.at) AS last ${from}
           WHERE h.status = 401 AND k.id IS NOT NULL AND h.at > now() - interval '7 days' GROUP BY k.id, u.name, h.ip`),
    rows(`SELECT ${who}, count(*)::int AS n, max(h.at) AS last ${from}
           WHERE h.status = 403 AND h.at > now() - interval '24 hours' GROUP BY k.id, u.name HAVING count(*) >= $1`, [LIMITS.denied]),
    rows(`SELECT ${who}, max(b.n)::int AS n, max(b.last) AS last FROM (
             SELECT key_id, count(*) AS n, max(at) AS last FROM api_key_hits
              WHERE at > now() - interval '24 hours' AND key_id IS NOT NULL GROUP BY key_id, floor(extract(epoch FROM at) / 300)) b
           JOIN api_keys k ON k.id = b.key_id JOIN users u ON u.id = k.user_id WHERE b.n >= $1 GROUP BY k.id, u.name`, [LIMITS.burst]),
    // pelo caminho da chamada ou, na exclusão em massa (a ação vai no corpo), pelo que a auditoria geral registrou
    rows(`SELECT ${who}, d.n, d.last FROM (
             SELECT key_id, max(n)::int AS n, max(last) AS last FROM (
               SELECT key_id, count(*) AS n, max(at) AS last FROM api_key_hits
                WHERE method <> 'GET' AND status < 400 AND path ~* $1 AND at > now() - interval '24 hours' GROUP BY key_id
               UNION ALL
               SELECT (meta->>'chave_id')::int, sum(CASE WHEN jsonb_typeof(meta->'ids') = 'array' THEN jsonb_array_length(meta->'ids') ELSE 1 END), max(created_at) FROM audit_log
                WHERE meta ? 'chave_id' AND action ~* 'exclu|apag|delet|lixeira|remov' AND created_at > now() - interval '24 hours' GROUP BY 1) s
             GROUP BY key_id) d
           JOIN api_keys k ON k.id = d.key_id JOIN users u ON u.id = k.user_id WHERE d.n >= $2`, [DELETE_PATH, LIMITS.deletes]),
    // endereço que a chave nunca tinha usado (só vale para chave que já tinha história)
    rows(`SELECT ${who}, n.ip, n.n, n.last FROM (
             SELECT key_id, ip, count(*)::int AS n, min(at) AS first, max(at) AS last FROM api_key_hits
              WHERE key_id IS NOT NULL AND status <> 401 GROUP BY key_id, ip) n
           JOIN api_keys k ON k.id = n.key_id JOIN users u ON u.id = k.user_id
          WHERE n.first > now() - interval '24 hours'
            AND EXISTS (SELECT 1 FROM api_key_hits o WHERE o.key_id = n.key_id AND o.ip <> n.ip AND o.at < n.first)`),
  ]);
  const make = (level, list, title, text) => list.map((r) => ({ level, title: title(r), text: text(r), last: r.last, keyId: r.key_id || null, keyName: r.key_name, live: r.live }));
  return [
    ...make('grave', dead, (r) => `Chave fora de uso ainda sendo tentada: ${r.key_name}`, (r) => `${r.n} tentativas em 7 dias, do endereço ${r.ip}. Alguém ainda guarda essa chave.`),
    ...make('grave', deletes, (r) => `Muitas exclusões: ${r.key_name}`, (r) => `${r.n} exclusões em 24 horas (${r.owner}).`),
    ...make('atencao', newIp, (r) => `Endereço novo: ${r.key_name}`, (r) => `${r.n} chamadas de ${r.ip}, que essa chave nunca tinha usado (${r.owner}).`),
    ...make('atencao', denied, (r) => `Tentando o que não pode: ${r.key_name}`, (r) => `${r.n} recusas em 24 horas (${r.owner}).`),
    ...make('atencao', burst, (r) => `Rajada de chamadas: ${r.key_name}`, (r) => `${r.n} chamadas em 5 minutos nas últimas 24 horas (${r.owner}).`),
    ...make('atencao', unknown, (r) => `Chave inexistente, endereço ${r.ip}`, (r) => `${r.n} tentativas em 7 dias.`),
  ];
}

// Linha do tempo de todas as chaves, com filtro.
function hits({ key, kind, ip }, { limit, offset }) {
  const where = []; const params = [];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (key) add('h.key_id = ?', key);
  if (ip) add('h.ip = ?', ip);
  if (kind === 'acoes') where.push("h.method <> 'GET'");
  if (kind === 'recusas') where.push('h.status >= 400');
  params.push(limit, offset);
  return rows(`SELECT h.at, h.method, h.path, h.status, h.ms, h.ip, ${who} ${from}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY h.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
}

// O que mudou por chave, com o alvo (vem da auditoria geral).
const changes = (key) => rows(`SELECT created_at AS at, action, entity, entity_id, meta->>'chave_api' AS key_name, meta->>'chave_id' AS key_id, user_email, ip
    FROM audit_log WHERE meta ? 'chave_api' ${key ? "AND meta->>'chave_id' = $1" : ''} ORDER BY created_at DESC, id DESC LIMIT 50`, key ? [String(key)] : []);

module.exports = { LIMITS, alerts, hits, changes };
