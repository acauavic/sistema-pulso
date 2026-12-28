// O recorte de cada pessoa: de quais projetos ela participa e qual está escolhido no menu. ÚNICO lugar que decide isso.
// Toda lista de coisa que pertence a um projeto passa por `where`; toda página de detalhe, por `assert`; toda criação, por `target`.
// Consulta nova de lista sem `scope.where` é erro de revisão.
const db = require('../db/pool');
const projects = require('./projects');

// Depois do login: monta req.scope e os auxiliares das telas (seletor, sigla nos cartões, nome dos vídeos, módulos do menu).
async function attach(req, res, next) {
  try {
    if (!req.user) return next();
    const { rows: [u] } = await db.query(
      `SELECT u.house, u.last_project_id, u.role_id,
              (SELECT coalesce(json_agg(json_build_object('id', pm.project_id, 'finance', pm.finance, 'role_id', pm.role_id)), '[]'::json) FROM project_members pm WHERE pm.user_id = u.id) AS memberships
         FROM users u WHERE u.id = $1`, [req.user.id]);
    const mine = new Map(((u && u.memberships) || []).map((m) => [m.id, m]));
    const allowed = req.apiKey?.projectIds; // chave de API limitada a alguns projetos
    const list = projects.all().filter((p) => mine.has(p.id) && (!allowed || allowed.includes(p.id)));
    const multi = list.length > 1;
    // um projeto só: é ele, sem escolha. Mais de um: o último escolhido, se ainda vale; vazio = todos.
    let current = multi ? list.find((p) => p.id === (u && u.last_project_id)) || null : list[0] || null;
    // pela API o recorte é por pedido (cabeçalho X-Project: id, sigla ou slug; sem ele, todos) e não mexe no menu da pessoa
    if (req.apiKey) {
      const asked = String(req.get('x-project') || '').toLowerCase();
      const found = list.find((p) => [p.id, p.sigla, p.slug].some((v) => String(v).toLowerCase() === asked));
      if (asked && asked !== 'all' && !found) return res.status(400).json({ ok: false, error: 'X-Project: você não participa desse projeto.' });
      current = found || (multi ? null : list[0] || null);
    }
    // funções: a padrão e a de cada projeto (services/roles.js). `can(pessoa, permissão, projeto)` lê daqui.
    const access = require('./roles').forUser({ ...req.user, role_id: u && u.role_id }, list.map((p) => mine.get(p.id)));
    req.user.perms = access.perms;
    req.user.projectPerms = access.projectPerms;
    const { can } = require('../permissions');
    const scope = {
      projects: list, ids: list.map((p) => p.id), current, multi, house: Boolean(u && u.house && !allowed),
      // o dinheiro de um projeto: quem tem, naquele projeto, uma função que vê o financeiro
      financeIds: list.filter((p) => can(req.user, 'finance.read', p.id)).map((p) => p.id),
    };
    req.scope = scope;
    res.locals.projectScope = scope; // ("scope" já é o nome do filtro Minhas | Hoje | Todas da tela de Tarefas)
    // a sigla só aparece para quem vê mais de um projeto, e só quando o item é de um projeto diferente do escolhido
    res.locals.projectTag = (projectId) => {
      if (!multi || projectId == null || (current && current.id === Number(projectId))) return '';
      const p = projects.get(projectId);
      return p ? p.sigla : '';
    };
    res.locals.videoLabel = current ? projects.label(current) : (new Set(list.map((p) => projects.label(p))).size > 1 ? 'Episódios e vídeos' : projects.label(list[0]));
    res.locals.hasModule = (key) => (current ? projects.has(current, key) : !list.length || list.some((p) => projects.has(p, key)));
    return next();
  } catch (err) {
    return next(err);
  }
}

// Ids que valem agora: o projeto escolhido, ou todos os da pessoa.
// Com um projeto escolhido no menu, só ele (se a função dela naquele projeto permite a tela aberta; senão, nenhum).
const idsOf = (req) => (req.scope.current ? (req.scope.ids.includes(req.scope.current.id) ? [req.scope.current.id] : []) : req.scope.ids);

// A rota pediu `permission`: daqui em diante o recorte vale só nos projetos em que a função da pessoa dá essa permissão.
// É o que faz a função por projeto valer em listas e em detalhes (o `assert` do carregamento responde 404 fora disso).
function narrow(req, permission) {
  if (!req.scope || !req.user || !req.user.projectPerms) return;
  const { can } = require('../permissions');
  req.scope.ids = req.scope.ids.filter((id) => can(req.user, permission, id));
  req.scope.financeIds = req.scope.financeIds.filter((id) => req.scope.ids.includes(id));
}

// Encaixa no padrão das rotas (where[] e params[] com $n): empurra o recorte para a tabela de apelido `alias`.
// `orNull`: aceita também o que não tem projeto (tarefa geral aparece em qualquer recorte).
function where(req, clauses, params, alias, { orNull = false } = {}) {
  params.push(idsOf(req));
  const cond = `${alias}.project_id = ANY($${params.length}::int[])`;
  clauses.push(orNull ? `(${alias}.project_id IS NULL OR ${cond})` : cond);
}

// Projeto de um item novo e solto (sem vínculo de onde herdar): o escolhido no menu; em "Todos os projetos", o que veio no
// formulário (se a pessoa participa dele); quem tem um projeto só cai nele. null = falta escolher.
function target(req, body = {}) {
  const s = req.scope;
  if (s.current) return s.ids.includes(s.current.id) ? s.current.id : null; // a função dela no projeto escolhido não permite: não cria
  const sent = Number(body.project_id);
  if (s.ids.includes(sent)) return sent;
  return s.ids.length === 1 ? s.ids[0] : null;
}

// Recorte do dinheiro: dentro do recorte atual, só os projetos em que a pessoa vê o financeiro.
const financeIdsOf = (req) => idsOf(req).filter((id) => req.scope.financeIds.includes(id));

const canSee = (req, projectId) => projectId == null || req.scope.ids.includes(Number(projectId));

// Página de detalhe: item de projeto de que a pessoa não participa responde 404 (como se não existisse).
function assert(req, projectId) {
  if (canSee(req, projectId)) return;
  const err = new Error('Fora do recorte da pessoa');
  err.status = 404;
  throw err;
}

// De que módulo é uma tela (projects.modules): ao trocar para um projeto que não usa o módulo da tela aberta, a pessoa vai para o Início.
const PATH_MODULES = [[/^\/convidados/, 'convidados'], [/^\/patrocinadores/, 'patrocinio'], [/^\/(episodios|conteudo|cortes|capas|sessoes)/, 'producao'],
  [/^\/social/, 'redes'], [/^\/plateia/, 'plateia'], [/^\/financeiro/, 'financeiro'], [/^\/pautas/, 'producao'], [/^\/duplicatas/, 'convidados'], [/^\/blog/, 'blog'], [/^\/roteiros/, 'roteiros']];
const moduleOfPath = (p) => (PATH_MODULES.find(([re]) => re.test(String(p || ''))) || [])[1] || null;

// Tela de um módulo que NENHUM projeto da pessoa usa não existe para ela (404): o menu já não mostra, e isto fecha o
// caminho pelo endereço. Vale pelos projetos dela, não pelo escolhido no menu: trocar de projeto já leva ao Início
// (moduleOfPath), e o que foi criado antes de o módulo ser desligado continua alcançável.
function requireModule(req, res, next) {
  const key = moduleOfPath(req.path);
  if (!key || !req.scope) return next();
  const list = req.scope.projects || [];
  if (!list.length || list.some((p) => projects.has(p, key))) return next();
  return next(Object.assign(new Error('Módulo não usado pelos projetos da pessoa'), { status: 404 }));
}

// Só caminho do próprio painel (nunca um endereço de fora): para onde voltar depois de trocar o projeto.
// ---------------------------------------------------------------- guarda do item na URL
// Toda rota com o id de um item no endereço (convidado, patrocinador, vídeo, corte, pedido, capa, tarefa, pauta, sessão,
// publicação, comentário, ideia, inscrição da plateia) passa por aqui: item de projeto fora do recorte responde 404, em GET e
// em POST, sem depender de cada rota lembrar. Depois do `requirePerm`, vale o recorte já estreitado pela função.
const PUB_PROJECT = `SELECT coalesce(c.project_id, e.project_id, p.project_id) AS project_id FROM episode_publications p
  LEFT JOIN episodes e ON e.id = p.episode_id LEFT JOIN episode_clips c ON c.id = p.clip_id`;
const ITEMS = [
  [/^\/convidados\/(\d+)(?:\/|$)/, 'SELECT project_id FROM guests WHERE id = $1'],
  [/^\/patrocinadores\/(\d+)(?:\/|$)/, 'SELECT project_id FROM sponsors WHERE id = $1'],
  [/^\/episodios\/(\d+)(?:\/|$)/, 'SELECT project_id FROM episodes WHERE id = $1'],
  [/^\/(?:conteudo\/)?cortes\/(\d+)(?:\/|$)/, 'SELECT project_id FROM episode_clips WHERE id = $1'],
  [/^\/conteudo\/pedidos\/(\d+)(?:\/|$)/, 'SELECT project_id FROM content_requests WHERE id = $1'],
  [/^\/capas\/(\d+)(?:\/|$)/, `SELECT coalesce((SELECT project_id FROM episodes WHERE id = c.episode_id), (SELECT project_id FROM episode_clips WHERE id = c.clip_id),
      (SELECT project_id FROM content_requests WHERE id = c.request_id)) AS project_id FROM episode_covers c WHERE c.id = $1`],
  [/^\/tarefas\/(\d+)(?:\/|$)/, 'SELECT project_id FROM tasks WHERE id = $1'],
  [/^\/pautas\/(\d+)(?:\/|$)/, 'SELECT project_id FROM pautas WHERE id = $1'],
  [/^\/roteiros\/shorts\/(\d+)(?:\/|$)/, 'SELECT project_id FROM roteiro_shorts WHERE id = $1'],
  [/^\/roteiros\/(\d+)(?:\/|$)/, 'SELECT project_id FROM pautas WHERE id = $1'],
  [/^\/sessoes\/(\d+)(?:\/|$)/, 'SELECT project_id FROM recording_sessions WHERE id = $1'],
  [/^\/aprovacoes\/(\d+)(?:\/|$)/, 'SELECT project_id FROM approval_links WHERE id = $1'],
  [/^\/social\/publicacoes\/(\d+)(?:\/|$)/, `${PUB_PROJECT} WHERE p.id = $1`],
  [/^\/social\/comentarios\/(\d+)(?:\/|$)/, `${PUB_PROJECT} WHERE p.id = (SELECT publication_id FROM social_comments WHERE id = $1)`],
  [/^\/blog\/(\d+)(?:\/|$)/, 'SELECT project_id FROM blog_posts WHERE id = $1'],
  [/^\/social\/ideias\/(\d+)(?:\/|$)/, 'SELECT project_id FROM social_ideas WHERE id = $1'],
  [/^\/financeiro\/estoque\/(\d+)(?:\/|$)/, 'SELECT project_id FROM fin_stock_items WHERE id = $1'],
  [/^\/plateia\/painel\/leads\/(\d+)(?:\/|$)/, 'SELECT g.project_id FROM plateia_leads l LEFT JOIN guests g ON g.id = l.guest_id WHERE l.id = $1'],
];

// { found, projectId } do item do endereço (guardado no pedido), ou null quando o endereço não aponta para um item.
async function itemProject(req) {
  if (Object.prototype.hasOwnProperty.call(req, 'itemProject')) return req.itemProject;
  let out = null;
  for (const [re, sql] of ITEMS) {
    const m = pathOf(req).match(re);
    if (!m) continue;
    const id = Number(m[1]);
    if (!Number.isSafeInteger(id) || id > 2147483647) break;
    const { rows: [r] } = await db.query(sql, [id]);
    out = r ? { found: true, projectId: r.project_id } : { found: false };
    break;
  }
  req.itemProject = out;
  return out;
}
// ---------------------------------------------------------------- guarda do item citado no envio
// O mesmo do endereço, para o id que vem no corpo ou na consulta (e para as rotas que o ITEMS não descreve).
const PROJECT_OF = {
  guest: 'SELECT project_id FROM guests WHERE id = ANY($1::int[])',
  sponsor: 'SELECT project_id FROM sponsors WHERE id = ANY($1::int[])',
  episode: 'SELECT project_id FROM episodes WHERE id = ANY($1::int[])',
  clip: 'SELECT project_id FROM episode_clips WHERE id = ANY($1::int[])',
  content_request: 'SELECT project_id FROM content_requests WHERE id = ANY($1::int[])',
  task: 'SELECT project_id FROM tasks WHERE id = ANY($1::int[])',
  pauta: 'SELECT project_id FROM pautas WHERE id = ANY($1::int[])',
  session: 'SELECT project_id FROM recording_sessions WHERE id = ANY($1::int[])',
  newsletter: 'SELECT project_id FROM newsletter_issues WHERE id = ANY($1::int[])',
  roteiro_short: 'SELECT project_id FROM roteiro_shorts WHERE id = ANY($1::int[])',
  review: 'SELECT e.project_id FROM episode_comments c JOIN episodes e ON e.id = c.episode_id WHERE c.id = ANY($1::int[])',
  cover: `SELECT coalesce((SELECT project_id FROM episodes WHERE id = c.episode_id), (SELECT project_id FROM episode_clips WHERE id = c.clip_id),
    (SELECT project_id FROM content_requests WHERE id = c.request_id)) AS project_id FROM episode_covers c WHERE c.id = ANY($1::int[])`,
};
const FIELDS = { // nome do campo que aponta para um item
  guest_id: 'guest', convidado: 'guest', sponsor_id: 'sponsor', patrocinador: 'sponsor', episode_id: 'episode', episodio: 'episode', start_episode_id: 'episode',
  clip_id: 'clip', corte: 'clip', pedido: 'content_request', cover_id: 'cover', cover_ids: 'cover', pauta_id: 'pauta',
};
const BULK = [[/^\/conteudo\/(?:em-massa\/(?:cortes|publicar)|capas-em-lote|semana)(?:\/|$)/, 'clip'], [/^\/conteudo\/em-massa\/posts$/, 'cover'], [/^\/conteudo\/em-massa\/pedidos$/, 'content_request']];
// o caminho como o Express casa as rotas: sem distinguir maiúscula nem barra no fim
const pathOf = (req) => String(req.path || '').toLowerCase().replace(/(?<=.)\/+$/, '');
// todo número que a rota ou o Postgres leriam do texto (5, 0x1A, 5.0, 1_000): guardar a mais é inofensivo, a menos não
const idList = (v) => [].concat(v ?? []).flatMap((x) => String(x).split(',')).flatMap((x) => [Number(x.replace(/_/g, '')), Number.parseInt(x, 10)])
  .filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);

async function refs(req) {
  const want = {};
  const add = (type, v) => { if (PROJECT_OF[type]) for (const id of idList(v)) (want[type] ||= new Set()).add(id); };
  const path = pathOf(req);
  const bulk = BULK.find(([re]) => re.test(path))?.[1];
  for (const src of [req.query, req.body]) {
    if (!src || Buffer.isBuffer(src) || typeof src !== 'object') continue;
    for (const [field, type] of Object.entries(FIELDS)) add(type, src[field]);
    if (bulk) add(bulk, src.ids);
  }
  if (req.method === 'POST' && ['/comentarios', '/responsavel'].includes(path)) add(String(req.body?.tipo), req.body?.id);
  const dup = /^\/duplicatas\/(convidados|patrocinadores)\/(\d+)\/(\d+)/.exec(path);
  if (dup) add(dup[1] === 'convidados' ? 'guest' : 'sponsor', [dup[2], dup[3]]);
  // comentário, reação, abordagem e anexo: o projeto é o do item a que pertencem
  const owner = async (sql, id) => { for (const i of idList(id)) { const { rows: [r] } = await db.query(sql, [i]); if (r) add(r.type, r.id); } };
  const COMMENT = 'SELECT entity_type AS type, entity_id AS id FROM comments WHERE id = $1';
  let m;
  if ((m = /^\/comentarios\/(\d+)\//.exec(path))) await owner(COMMENT, m[1]);
  if (path === '/reacoes') {
    if (req.body?.tipo === 'comment') await owner(COMMENT, req.body.id);
    if (req.body?.tipo === 'review') add('review', req.body.id);
  }
  if ((m = /^\/abordagens\/(\d+)\//.exec(path))) await owner('SELECT subject_type AS type, subject_id AS id FROM outreach_attempts WHERE id = $1', m[1]);
  if ((m = /^\/anexos\/(\d+)(?:\/|$)/.exec(path))) {
    await owner(`SELECT coalesce(c.entity_type, a.entity_type) AS type, coalesce(c.entity_id, a.entity_id) AS id FROM attachments a
      LEFT JOIN comments c ON a.entity_type = 'comment' AND c.id = a.entity_id WHERE a.id = $1`, m[1]);
  }
  return want;
}

async function outsideRefs(req) {
  for (const [type, set] of Object.entries(await refs(req))) {
    const { rows } = await db.query(PROJECT_OF[type], [[...set]]);
    if (rows.some((r) => r.project_id != null && !req.scope.ids.includes(Number(r.project_id)))) return true;
  }
  return false;
}

const outside = (req, it) => Boolean(it && it.found && it.projectId != null && !req.scope.ids.includes(Number(it.projectId)));
const notHere = () => Object.assign(new Error('Item de projeto fora do recorte da pessoa'), { status: 404 });

// Depois do login e do recorte: o item precisa ser de um projeto da pessoa.
async function guardItem(req, res, next) {
  try {
    if (!req.scope) return next();
    return next(outside(req, await itemProject(req)) || await outsideRefs(req) ? notHere() : undefined);
  } catch (err) { return next(err); }
}
// Depois do `requirePerm`: o item precisa ser de um projeto em que a função dela dá a permissão da rota.
async function guardNarrowed(req) {
  if (!req.scope) return true;
  return !outside(req, await itemProject(req)) && !(await outsideRefs(req));
}

const localPath = (value) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) && !/[\\\r\n]/.test(value) ? value.slice(0, 2000) : '/');

module.exports = { pathOf, attach, where, idsOf, narrow, guardItem, guardNarrowed, itemProject, ITEMS, financeIdsOf, target, assert, canSee, localPath, moduleOfPath, requireModule };
