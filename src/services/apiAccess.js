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
  if (limited(req.apiKey)) { // JSON e HTML passam por aqui
    const send = res.send.bind(res);
    res.send = (body) => send(typeof body === 'string' ? scrub(body) : body);
  }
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

// Links públicos (convite, portal, aprovação…) valem sem login: chave limitada não os recebe, nem o token solto.
const PUBLIC_LINK = /(["'>\s=]|https?:\/\/[^/"'\s]+)\/(convite|convidado|patrocinador|aprovar|acesso(?:\/roteiros)?|extrato|estudio|plateia\/com\/[\w-]+|natal\/doacao)\/[\w-]{16,}/g;
const scrub = (text) => text.replace(PUBLIC_LINK, '$1/$2/(oculto)').replace(/"(\w*token|short_url)":"[^"]*"/gi, '"$1":"(oculto)"');
const limited = (k) => Boolean(k.readOnly || k.denied); // presa a projetos vê os links dos próprios itens (o resto é 404)

// Edição que grava o formulário inteiro: pela API, campo que não veio apagaria o que está salvo. Recusa e diz quais faltam.
const fullForm = (fields) => (req, res, next) => {
  if (!req.apiKey) return next();
  const missing = fields.split(' ').filter((f) => req.body?.[f] === undefined);
  return missing.length ? res.status(422).json({ ok: false, error: `Envio incompleto: mande também ${missing.join(', ')} (vazio limpa o campo).` }) : next();
};

// Devolve true se já respondeu (chave recusada). Toda chamada de uma chave conhecida fica registrada, até as recusadas.
async function authenticate(req, res) {
  const key = keyOf(req);
  const started = Date.now();
  const refuse = (status, error) => { res.status(status).json({ ok: false, error }); return true; };
  const { rows: [u] } = await db.query(
    `SELECT k.id AS key_id, k.name AS key_name, k.denied, k.project_ids, k.read_only,
            (k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now()) AND u.active
              AND (u.access_until IS NULL OR u.access_until >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)) AS valid,
            u.id, u.name, u.email, u.role, u.role_id, u.house, u.prefs
       FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.token_hash = $1`, [hashKey(key)]);
  if (u) {
    res.on('finish', () => db.query('INSERT INTO api_key_hits (key_id, method, path, status, ms, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [u.key_id, req.method, req.path.slice(0, 300), res.statusCode, Date.now() - started, req.ip]).catch((err) => console.error('api hit:', err.message)));
  }
  if (!u || !u.valid) { // só chave errada é freada: a certa, do mesmo endereço, continua entrando
    if (await failures.blocked(req.ip)) return refuse(429, 'Muitas chaves recusadas. Espere alguns minutos.');
    await failures.hit(req.ip);
    // chave que não existe entra na auditoria; depois do freio, para de gravar
    if (!u) db.query('INSERT INTO api_key_hits (method, path, status, ip) VALUES ($1, $2, 401, $3)', [req.method, req.path.slice(0, 300), req.ip]).catch((err) => console.error('api hit:', err.message));
    return refuse(401, 'Chave de API inválida, revogada ou vencida.');
  }
  await db.query('UPDATE api_keys SET last_used_at = now(), last_ip = $2 WHERE id = $1', [u.key_id, req.ip]);
  const { key_id: id, key_name: name, denied, project_ids: projectIds, read_only: readOnly, valid, ...user } = u;
  req.apiKey = { id, name, denied, projectIds, readOnly };
  // keyDenied: can() (permissions.js) tira do dono o que foi desmarcado na chave
  req.user = { ...user, prefs: user.prefs || {}, ...(denied && { keyDenied: new Set(denied) }), ...(projectIds && { house: false }) };
  if (readOnly && !['GET', 'HEAD'].includes(req.method)) return refuse(403, 'Esta chave é só de leitura.');
  // Só na tela, para qualquer chave: senha do dono, as próprias chaves e criar ou mudar acesso de gente (uma chave vazada
  // não pode deixar um login que sobreviva à revogação). /eventos fica aberto e só confere sessão: não serve para chave.
  const writes = !['GET', 'HEAD'].includes(req.method);
  // inclui o que deixaria acesso vivo depois da revogação (aparelho que recebe os avisos, link pessoal de revisão)
  if (/^\/(perfil|gestao\/api|eventos)\b/i.test(req.path) || (writes && /^\/(usuarios|gestao\/funcoes|gestao\/projetos\/\d+\/pessoas|notificacoes\/push|roteiros\/links)\b/i.test(req.path))) {
    return refuse(403, 'Isso só é feito na tela, não por chave.');
  }
  return false;
}

// Rotas e API. Toda rota do painel é alcançada por chave; a classificação abaixo vale para o bloqueio, para /api/studio/rotas
// e para docs/api-referencia.md. Rota nova com requirePerm (ou num destes grupos) já vale para toda chave. O teste
// test/api-rotas.test.js recusa rota que não se encaixa em nenhum caso.
// Conferem a permissão dentro do código (can(req.user, …)), sem requirePerm na rota:
const CHECKS_INSIDE = /^\/(api\/studio|api\/docs(\.md)?|roteiros|duplicatas|abordagens|anexos|busca|responsavel|imagens|ia\/(texto|respostas))(\/|$)/;
// Pessoais de quem está na tela (avisos, assistente, lixeira, preferências): só chave sem permissão desmarcada.
const PERSONAL = /^\/($|perfil|notificacoes|assistente|eventos|filtros|novidades|lixeira|projeto|metricas|previa-link|gestao$)/;
// Sem login (páginas de fora, webhooks, entrada): não fazem parte da API do painel.
const PUBLIC = /^\/(favicon\.ico|sw\.js|manifest\.webmanifest|apple-touch-icon\.png|healthz|webhooks|convite|plateia(?!\/painel)|patrocinador\/|agenda\/foto|convidado\/|pos-gravacao|extrato|aprovar|acesso|estudio\/|natal|api\/site|login|logout|esqueci-senha|senha)/;

const mountOf = (layer) => (/^\^((?:\\\/[\w-]+)+)\\\/\?\(\?=/.exec(layer.regexp.source)?.[1] || '').replace(/\\\//g, '/');

// Todas as rotas montadas no app: [{ method, path, perm, kind, route }]. kind: permissao | codigo | pessoal | publica | sem-regra
function catalog(app) {
  const list = new Map();
  const walk = (stack, prefix) => stack.forEach((layer) => {
    if (layer.route) {
      const perm = layer.route.stack.map((l) => l.handle.perm).find(Boolean);
      for (const own of [].concat(layer.route.path)) {
        const path = prefix && own === '/' ? prefix : prefix + own;
        const kind = perm ? 'permissao' : PUBLIC.test(path) ? 'publica' : CHECKS_INSIDE.test(path) ? 'codigo' : PERSONAL.test(path) ? 'pessoal' : 'sem-regra';
        for (const m of Object.keys(layer.route.methods)) {
          const id = `${m.toUpperCase()} ${path}`;
          if (!list.has(id)) list.set(id, { method: m.toUpperCase(), path, perm: typeof perm === 'string' ? perm : null, kind, route: layer.route });
        }
      }
    } else if (layer.handle?.stack) walk(layer.handle.stack, prefix + mountOf(layer));
  });
  walk(app._router.stack, '');
  return [...list.values()];
}

// Chave com permissão desmarcada: fica fora das telas pessoais, que não conferem permissão. Presa a projetos: só perde os
// avisos e o assistente, que são da pessoa e misturam os projetos.
function limitScoped(req, res, next) {
  if (req.apiKey?.projectIds && /^\/(assistente|notificacoes)(\/|$)/i.test(req.path)) return res.status(403).json({ ok: false, error: 'Chave presa a projetos não lê avisos nem o assistente.' });
  if (!req.apiKey?.denied) return next();
  if (req.method === 'POST' && /^\/anexos\/\d+\/excluir\/?$/i.test(req.path)) return res.status(403).json({ ok: false, error: 'Esta chave não apaga anexos.' });
  const method = req.method === 'HEAD' ? 'get' : req.method.toLowerCase();
  const find = (stack, path, prefix) => {
    for (const layer of stack) {
      if (layer.route) { if (layer.route.methods[method] && layer.match(path)) return { route: layer.route, path: prefix + path }; }
      else if (layer.handle?.stack && layer.match(path)) {
        const at = layer.path || '';
        const r = find(layer.handle.stack, path.slice(at.length) || '/', prefix + at);
        if (r) return r;
      }
    }
    return null;
  };
  const hit = find(req.app._router.stack, req.path, '');
  if (!hit || CHECKS_INSIDE.test(hit.path) || hit.route.stack.some((l) => l.handle.perm)) return next();
  return res.status(403).json({ ok: false, error: 'Esta chave não tem permissão para isso.' });
}

const routes = (app) => [...new Set(catalog(app).filter((r) => r.kind !== 'publica').map((r) => `${r.method} ${r.path}`))];

module.exports = { fullForm, hashKey, keyOf, authenticate, limitScoped, adapt, plain, routes, catalog };
