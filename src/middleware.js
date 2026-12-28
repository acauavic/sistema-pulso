const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const sessions = require('./auth/sessions');
const { can, ROLES } = require('./permissions');
const fmt = require('./utils/format');
const { icon } = require('./utils/icons');
const releases = require('./services/releases');

// Cabeçalhos de segurança + CSP restritiva para o painel (sem scripts inline).
function securityHeaders(req, res, next) {
  res.locals.assetV = ASSET_VERSION;
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=31536000'); // atrás do Traefik com HTTPS: o navegador não volta ao http
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https://*.backblazeb2.com; style-src 'self'; script-src 'self'; connect-src 'self' https://*.backblazeb2.com; " +
      "frame-src 'self' https://*.backblazeb2.com; form-action 'self'; base-uri 'none'; frame-ancestors 'self'",
  });
  next();
}

// Mutação só se o Origin (quando enviado) for o nosso host: reforça o SameSite=Lax.
function originCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // A página pública do convite roda em sandbox (Origin: null) e é protegida pelo token secreto da URL.
  if (/^\/convite\/[^/]+\/responder$/.test(req.path)) return next();
  // Páginas do patrocinador mandam Referrer-Policy: no-referrer, e por isso o navegador envia "Origin: null" no POST do
  // formulário. Essas rotas têm token CSRF próprio (sessão do patrocinador), então aceitam null (e só null ou o próprio host).
  const allowNull = /^\/patrocinador\/(cadastro|logo|audio|resposta|concluir)$/.test(req.path);
  const origin = req.get('origin');
  // Formulários do site (podcastpulso.com): só estes dois caminhos aceitam as origens de SITE_ORIGIN (sem CSRF; isca e limite na rota).
  if (/^\/api\/site\/v1\/(convidado|patrocinador)$/.test(req.path) && origin && config.siteOrigins.includes(origin)) return next();
  if (origin && origin !== 'null') {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.get('host') && origin !== config.appBaseUrl) return res.status(403).type('text/plain; charset=utf-8').send('Este envio veio de outro endereço. Abra o painel pelo endereço oficial e tente de novo.');
  } else if (origin === 'null' && !allowNull) {
    return res.status(403).type('text/plain; charset=utf-8').send('Este envio veio de outro endereço. Abra o painel pelo endereço oficial e tente de novo.');
  }
  return next();
}

// Dados do menu nas páginas do painel: notificações não lidas, minhas tarefas abertas e a lista de pessoas (para a "bolinha" de responsável).
async function navData(req, res, next) {
  if (!req.user || req.method !== 'GET' || /json|event-stream/.test(req.get('accept') || '')) return next();
  try {
    const db = require('./db/pool');
    const [counts, users] = await Promise.all([
      db.query(`SELECT (SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read_at IS NULL
                          AND (project_id IS NULL OR project_id = ANY($3::int[]))) AS unread,
                       (SELECT count(*)::int FROM tasks WHERE assignee_id = $1 AND status <> 'feito'
                          AND (project_id IS NULL OR project_id = ANY($3::int[]))) AS tasks,
                       (SELECT release_seen FROM users WHERE id = $1) AS release_seen,
                       (SELECT count(*)::int FROM chat_members cm JOIN chat_messages cx ON cx.conversation_id = cm.conversation_id AND cx.id > cm.last_read_id AND cx.deleted_at IS NULL AND cx.author_id IS DISTINCT FROM cm.user_id WHERE cm.user_id = $1 AND cm.left_at IS NULL) AS chat_unread,
                       CASE WHEN $2 THEN (SELECT count(*)::int FROM episode_publications p WHERE p.status = 'revisao'
                          AND coalesce((SELECT c.project_id FROM episode_clips c WHERE c.id = p.clip_id), (SELECT e.project_id FROM episodes e WHERE e.id = p.episode_id), p.project_id) = ANY($3::int[])) ELSE 0 END AS reviews`,
        [req.user.id, can(req.user, 'social.publish'), (req.scope && req.scope.ids) || null]),
      require('./services/team').activeUsers(req.scope && req.scope.ids),
    ]);
    res.locals.navCounts = counts.rows[0];
    res.locals.teamUsers = users.rows;
    // contas de redes que caíram (só para quem mexe com social ou integrações): a faixa de alerta nas telas
    if (can(req.user, 'social.read') || can(req.user, 'integrations.manage')) res.locals.socialProblems = await require('./services/socialHealth').problemsCached({ pids: req.scope && req.scope.ids });
  } catch (err) {
    console.error('menu:', err.message);
  }
  return next();
}

// Carrega sessão (se houver) e injeta helpers de renderização.
async function attachSession(req, res, next) {
  try {
    // chave de API (services/apiAccess.js): sem cookie, sem sessão e portanto sem CSRF
    const api = require('./services/apiAccess');
    const viaKey = Boolean(api.keyOf(req));
    if (viaKey && await api.authenticate(req, res)) return undefined;
    const session = viaKey ? null : await sessions.loadSession(req, res);
    req.session = session;
    if (!viaKey) req.user = session ? session.user : null;
    const flash = session && session.flash;
    if (flash) await sessions.clearFlash(session.tokenHash);

    res.locals.currentUser = req.user;
    res.locals.csrf = session ? session.csrf : '';
    res.locals.flash = flash || null;
    res.locals.can = (perm) => Boolean(req.user && can(req.user, perm));
    res.locals.ROLES = ROLES;
    res.locals.fmt = fmt; res.locals.shapeOf = require('./services/postPreview').shapeOf;
    // número do vídeo com o prefixo do projeto dele (EP.012 no Pulso, V.003 no Projeto 100)
    res.locals.prefixOf = (projectId) => require('./services/projects').get(projectId)?.number_prefix || 'EP.';
    res.locals.videoNo = (number, projectId) => fmt.epNo(number, res.locals.prefixOf(projectId));
    res.locals.projectModules = (projectId) => (require('./services/projects').get(projectId) || {}).modules || {};
    // nome do recorte para a saudação: o projeto escolhido, ou nada em "Todos os projetos"
    res.locals.projectNow = () => (res.locals.projectScope && res.locals.projectScope.current ? res.locals.projectScope.current.name : '');
    res.locals.icon = icon;
    res.locals.reactionEmojis = require('./services/reactions').EMOJIS;
    // nome que quem está de fora vê: do projeto escolhido (em "todos", o do projeto padrão)
    res.locals.podcastName = require('./services/projects').publicName(req.scope && req.scope.current ? req.scope.current.id : null);
    res.locals.appName = config.appName;
    // recorte por projeto: os valores de verdade vêm de services/scope.js, depois do login; aqui, o que vale sem sessão
    res.locals.projectScope = null;
    res.locals.projectTag = () => '';
    res.locals.videoLabel = 'Episódios';
    res.locals.hasModule = () => true;
    res.locals.currentPath = req.path;
    res.locals.currentUrl = req.originalUrl; // com a busca (?vista=…): o Desfazer volta para a mesma aba
    res.locals.navCounts = null;
    res.locals.appVersion = releases.current().version;
    res.locals.releaseInfo = releases.current();
    res.locals.teamUsers = [];
    res.locals.pushKey = req.user ? config.push.publicKey || '' : '';
    res.locals.aiOn = Boolean(req.user && await require('./services/ai').ready('sugerir_texto')); // botão "Sugerir com IA" nos textos (partials/ai-assist.ejs) // alertas no celular (pwa.js / push.js)

    req.flash = async (type, message, extra = null) => { // extra: { undo: lote da lixeira } mostra o botão "Desfazer"
      if (req.session) await sessions.setFlash(req.session.tokenHash, type, message, extra);
    };
    if (viaKey) api.adapt(req, res); // depois do req.flash acima: a API guarda o aviso para devolver na resposta
    next();
  } catch (err) {
    next(err);
  }
}

// Sem sessão: a página manda para o login; o envio de formulário também (com aviso); o fetch recebe JSON com a frase.
const SESSION_ENDED = 'Sua sessão terminou. Entre de novo para continuar.';
async function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET') return res.redirect('/login');
  const isForm = req.is('application/x-www-form-urlencoded') || req.is('multipart/form-data');
  const wantsJson = !isForm || /json/.test(req.get('accept') || '') || Boolean(req.get('x-csrf-token')); // envio de arquivo, fetch: JSON
  if (wantsJson) return res.status(401).json({ ok: false, error: SESSION_ENDED });
  if (typeof req.flash === 'function') await req.flash('error', SESSION_ENDED).catch(() => {});
  return res.redirect(303, '/login');
}

function requirePerm(permission) {
  const guard = (req, res, next) => {
    if (!req.user) return requireAuth(req, res, next);
    if (can(req.user, permission)) {
      const scope = require('./services/scope');
      scope.narrow(req, permission); // daqui em diante, só os projetos em que a função dela dá esta permissão
      return scope.guardNarrowed(req).then((ok) => (ok ? next() : next(Object.assign(new Error('Fora da função neste projeto'), { status: 404 }))), next);
    }
    return res.status(403).render('error', { title: 'Sem permissão', message: 'Sua função não dá acesso a esta área. Se precisar, peça acesso à gestão.' });
  };
  guard.perm = permission; // apiAccess.limitScoped reconhece a rota que confere permissão
  return guard;
}

// CSRF para ações autenticadas (campo _csrf no form, ou header x-csrf-token no fetch).
// Fluxos sem login (login, esqueci a senha, link do e-mail) dependem do Origin check e de tokens secretos.
const sameSecret = (a, b) => {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const CSRF_EXEMPT = /^\/(login|esqueci-senha|senha\/)/;

function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.session || CSRF_EXEMPT.test(req.path)) return next();
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (typeof sent === 'string' && sameSecret(sent, req.session.csrf)) return next();
  return res.status(403).render('error', { title: 'Página desatualizada', message: 'Esta página ficou aberta tempo demais. Volte, recarregue a página e envie de novo.' });
}

const staticDir = path.join(__dirname, 'public');

// Versão dos arquivos de /static (hash do conteúdo, calculado ao subir). Vai na URL (?v=…) para que o navegador
// não use CSS/JS antigo do cache de 1h depois de um deploy.
// Todos os .css, .js e .html da pasta (e subpastas), para nenhum arquivo novo ficar de fora.
const ASSET_VERSION = (() => {
  const h = crypto.createHash('sha1');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(css|js|html)$/.test(e.name)) { h.update(e.name); h.update(fs.readFileSync(p)); }
  });
  try { walk(staticDir); } catch { /* pasta ausente: ignora */ }
  return h.digest('hex').slice(0, 10);
})();

module.exports = { ASSET_VERSION, securityHeaders, originCheck, attachSession, navData, requireAuth, requirePerm, verifyCsrf, staticDir };
