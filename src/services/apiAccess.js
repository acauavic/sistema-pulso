// API do painel: "Authorization: Bearer hss_…" autentica nas MESMAS rotas que a tela usa, como o dono da chave.
// Sem cookie não há CSRF; o que a tela mostraria (render) sai em JSON; o redirecionamento depois de um envio sai como
// { ok, message, location }. Permissões, recorte por projeto e auditoria são os de sempre. Guia: docs/api.md.
const db = require('../db/pool');
const { createLimiter } = require('../auth/rateLimit');
const { hashKey } = require('./apiKeys');

const failures = createLimiter({ name: 'api_key_fail', max: 20, windowMs: 15 * 60_000 });
const keyOf = (req) => /^Bearer (hss_\S+)$/i.exec(req.get('authorization') || '')?.[1] || null;

const SECRET_FIELD = /pass(word)?_?hash|^password$|token_hash|secret|api_?key|private_?key/i;

// Só dados: sem funções, sem binário, sem ciclos e sem campo com nome de segredo.
function plain(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') return undefined;
    return typeof value === 'bigint' ? String(value) : value;
  }
  if (Buffer.isBuffer(value) || seen.has(value)) return undefined;
  if (value instanceof Date) return value;
  seen.add(value);
  let out;
  if (value instanceof Set || Array.isArray(value)) out = [...value].map((v) => plain(v, seen));
  else {
    out = {};
    for (const [k, v] of value instanceof Map ? value : Object.entries(value)) {
      if (!SECRET_FIELD.test(k)) out[k] = plain(v, seen);
    }
  }
  seen.delete(value);
  return out;
}

// Troca render e redirect desta resposta. Com "Accept: text/html" a tela vem em HTML (para ler formulários e campos).
function adapt(req, res) {
  let flash = null;
  req.flash = async (type, message) => { flash = { type, message }; };

  const render = res.render.bind(res);
  res.render = (view, options, callback) => {
    if (typeof options === 'function' || callback || /text\/html/.test(req.get('accept') || '')) return render(view, options, callback);
    return res.json({ ok: res.statusCode < 400 && !options?.error, view, ...(flash && { flash }), data: plain(options || {}) });
  };

  res.redirect = (a, b) => {
    const location = typeof a === 'number' ? b : a;
    const failed = flash?.type === 'error';
    res.status(failed ? 422 : 200).json({ ok: !failed, ...(flash && { type: flash.type, message: flash.message }), location });
  };
}

// Devolve true se já respondeu (chave recusada). Toda chamada de uma chave conhecida fica registrada, até as recusadas.
async function authenticate(req, res) {
  const key = keyOf(req);
  const started = Date.now();
  const refuse = (status, error) => { res.status(status).json({ ok: false, error }); return true; };
  if (await failures.blocked(req.ip)) return refuse(429, 'Muitas chaves recusadas. Espere alguns minutos.');
  const { rows: [u] } = await db.query(
    `SELECT k.id AS key_id, k.name AS key_name, k.scopes, k.project_ids, k.read_only,
            (k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now()) AND u.active
              AND (u.access_until IS NULL OR u.access_until >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)) AS valid,
            u.id, u.name, u.email, u.role, u.role_id, u.house, u.prefs
       FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.token_hash = $1`, [hashKey(key)]);
  if (u) {
    res.on('finish', () => db.query('INSERT INTO api_key_hits (key_id, method, path, status, ms, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [u.key_id, req.method, req.path.slice(0, 300), res.statusCode, Date.now() - started, req.ip]).catch((err) => console.error('api hit:', err.message)));
  }
  if (!u || !u.valid) { await failures.hit(req.ip); return refuse(401, 'Chave de API inválida, revogada ou vencida.'); }
  await db.query('UPDATE api_keys SET last_used_at = now(), last_ip = $2 WHERE id = $1', [u.key_id, req.ip]);
  const { key_id: id, key_name: name, scopes, project_ids: projectIds, read_only: readOnly, valid, ...user } = u;
  req.apiKey = { id, name, scopes, projectIds, readOnly };
  // keyPerms: can() (permissions.js) só libera o que o dono tem E a chave tem
  req.user = { ...user, prefs: user.prefs || {}, ...(scopes && { keyPerms: new Set(scopes) }), ...(projectIds && { house: false }) };
  if (readOnly && !['GET', 'HEAD'].includes(req.method)) return refuse(403, 'Esta chave é só de leitura.');
  // Só na tela, para qualquer chave: senha do dono, as próprias chaves e criar ou mudar acesso de gente (uma chave vazada
  // não pode deixar um login que sobreviva à revogação). /eventos fica aberto e só confere sessão: não serve para chave.
  const writes = !['GET', 'HEAD'].includes(req.method);
  if (/^\/(perfil|gestao\/api|eventos)\b/i.test(req.path) || (writes && /^\/(usuarios|gestao\/funcoes)\b/i.test(req.path))) {
    return refuse(403, 'Isso só é feito na tela, não por chave.');
  }
  return false;
}

// Chave com permissões escolhidas: só chega em rota que confere permissão. Rota aberta a qualquer pessoa logada fica de fora.
const OPEN_TO_SCOPED = /^\/api\/studio\//;
function limitScoped(req, res, next) {
  if (!req.apiKey?.scopes || OPEN_TO_SCOPED.test(req.path)) return next();
  const method = req.method === 'HEAD' ? 'get' : req.method.toLowerCase();
  const find = (stack) => {
    for (const layer of stack) {
      if (layer.route) { if (layer.route.methods[method] && layer.match(req.path)) return layer.route; }
      else if (layer.handle?.stack && layer.match(req.path)) { const r = find(layer.handle.stack); if (r) return r; }
    }
    return null;
  };
  const route = find(req.app._router.stack);
  if (!route || route.stack.some((l) => l.handle.perm)) return next();
  return res.status(403).json({ ok: false, error: 'Esta chave não tem permissão para isso.' });
}

// Todas as rotas montadas no app, para quem usa a API descobrir o que existe.
function routes(app) {
  const list = [];
  const walk = (stack) => stack.forEach((layer) => {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).map((m) => m.toUpperCase());
      [].concat(layer.route.path).forEach((path) => methods.forEach((method) => list.push(`${method} ${path}`)));
    } else if (layer.handle?.stack) walk(layer.handle.stack);
  });
  walk(app._router.stack);
  return [...new Set(list)];
}

module.exports = { hashKey, keyOf, authenticate, limitScoped, adapt, plain, routes };
