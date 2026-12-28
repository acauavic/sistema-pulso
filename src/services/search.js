// Busca global (Ctrl/⌘ + K): procura nos dados (convidados, patrocinadores, episódios, tarefas, cortes, pessoas) e em atalhos de ação.
// Para acompanhar a evolução do sistema: registra o que as pessoas buscam e sugere à gestão o que incluir (buscas sem resultado,
// páginas novas sem atalho, dados novos que ainda não aparecem na busca, itens abertos com frequência).
const db = require('../db/pool');
const { can } = require('../permissions');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const like = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
const prefixOf = (projectId) => (require('./projects').get(projectId) || {}).number_prefix || 'EP.'; // EP.012 no Pulso, V.003 no Projeto 100
const pad3 = (n, projectId) => (n ? `${prefixOf(projectId)}${String(n).padStart(3, '0')}` : '');
const allowed = (user, perm) => !perm || [].concat(perm).some((p) => can(user, p));

// ---------------------------------------------------------------- atalhos de ação (o sistema cresce: adicione aqui ou pela Gestão > Busca)
const ACTIONS = [
  { id: 'novo-convidado', label: 'Novo convidado', keywords: 'criar adicionar cadastrar convidado crm', url: '/convidados/novo', perm: 'guests.write', group: 'Criar' },
  { id: 'importar-convidados', label: 'Importar convidados (CSV)', keywords: 'planilha csv importar convidados', url: '/convidados/importar', perm: 'guests.write', group: 'Criar' },
  { id: 'novo-patrocinador', label: 'Novo patrocinador', keywords: 'criar adicionar patrocinio marca', url: '/patrocinadores/novo', perm: 'sponsors.write', group: 'Criar' },
  { id: 'novo-episodio', label: 'Registrar episódio gravado', keywords: 'criar novo episodio gravacao feita', url: '/episodios/novo', perm: 'episodes.write', group: 'Criar' },
  { id: 'nova-tarefa', label: 'Nova tarefa', keywords: 'criar tarefa to-do afazer', url: '/tarefas?nova=1', perm: 'tasks.write', group: 'Criar' },
  { id: 'enviar-cortes', label: 'Enviar cortes', keywords: 'subir upload cortes videos reels tiktok shorts', url: '/conteudo#cortes', perm: ['production.edit', 'production.review'], group: 'Criar' },
  { id: 'convidar-usuario', label: 'Convidar pessoa para o painel', keywords: 'usuario novo acesso equipe', url: '/usuarios/novo', perm: 'users.write', group: 'Criar' },
  { id: 'novo-post', label: 'Novo post nas redes', keywords: 'publicar postar corte reels tiktok carrossel story instagram', url: '/social/novo', perm: 'social.publish', group: 'Criar' },
  { id: 'ideias-redes', label: 'Ideias para as redes', keywords: 'sugerir ideias cortes stories carrosseis ia', url: '/social/ideias', perm: 'social.read', group: 'Ir para' },
  { id: 'publicacoes', label: 'Publicações nas redes', keywords: 'posts publicados agendados social', url: '/social/publicacoes', perm: 'social.read', group: 'Ir para' },
  { id: 'insights', label: 'Insights das redes', keywords: 'metricas seguidores alcance visualizacoes numeros', url: '/social/insights', perm: 'social.read', group: 'Ir para' },
  { id: 'automacoes', label: 'Automações de comentários e directs', keywords: 'manychat resposta automatica dm direct comentario', url: '/social/automacoes', perm: 'social.read', group: 'Ir para' },
  { id: 'plateia', label: 'Plateia: inscrições e resultados', keywords: 'podcast com plateia inscricoes publico whatsapp utm agenda publica leads', url: '/plateia/painel', perm: 'audience.read', group: 'Ir para' },
  { id: 'plateia-publica', label: 'Página pública da plateia', keywords: 'plateia pagina publica link inscricao', url: '/plateia', perm: 'audience.read', group: 'Ir para' },
  { id: 'financeiro', label: 'Financeiro: caixa e contas', keywords: 'dinheiro caixa resumo fluxo custos', url: '/financeiro', perm: 'finance.read', group: 'Ir para' },
  { id: 'contas', label: 'Contas a pagar e a receber', keywords: 'pagar receber despesa gasto conta vencimento parcela lancamento', url: '/financeiro/lancamentos', perm: 'finance.read', group: 'Ir para' },
  { id: 'estoque', label: 'Estoque (canecas, caixas, brindes)', keywords: 'canecas caixas presente brindes cartoes reposicao comprar', url: '/financeiro/estoque', perm: 'stock.read', group: 'Ir para' },
  { id: 'custos-automaticos', label: 'Custos automáticos: estúdio e mensais', keywords: 'estudio hora sinal salario mensal edicao uber regras', url: '/financeiro/regras', perm: 'finance.read', group: 'Ir para' },
  { id: 'minhas-tarefas', label: 'Minhas tarefas', keywords: 'tarefas minhas lista', url: '/tarefas', perm: 'tasks.read', group: 'Ir para' },
  { id: 'tarefas-hoje', label: 'Tarefas de hoje', keywords: 'hoje vencendo atrasadas prazo', url: '/tarefas?escopo=hoje', perm: 'tasks.read', group: 'Ir para' },
  { id: 'tarefas-quadro', label: 'Quadro de tarefas', keywords: 'kanban quadro tarefas', url: '/tarefas?visao=quadro', perm: 'tasks.read', group: 'Ir para' },
  { id: 'calendario', label: 'Calendário: tudo que tem data', keywords: 'calendario agenda prazos datas semana mes gravacoes publicacoes pagamentos vencimentos', url: '/calendario', perm: 'calendar.read', group: 'Ir para' },
  { id: 'tarefas-calendario', label: 'Calendário de tarefas', keywords: 'calendario prazos vencimentos', url: '/tarefas?visao=calendario', perm: 'tasks.read', group: 'Ir para' },
  { id: 'todas-tarefas', label: 'Todas as tarefas', keywords: 'tarefas equipe todas', url: '/tarefas?escopo=todas', perm: 'tasks.read', group: 'Ir para' },
  { id: 'notificacoes', label: 'Notificações', keywords: 'avisos sino alertas', url: '/notificacoes', group: 'Ir para' },
  { id: 'convidados', label: 'Convidados (CRM)', keywords: 'crm convidados quadro funil', url: '/convidados', perm: 'guests.read', group: 'Ir para' },
  { id: 'patrocinadores', label: 'Patrocinadores', keywords: 'patrocinio marcas funil', url: '/patrocinadores', perm: 'sponsors.read', group: 'Ir para' },
  { id: 'episodios', label: 'Episódios', keywords: 'producao linha quadro', url: '/episodios', perm: 'episodes.read', group: 'Ir para' },
  { id: 'meus-episodios', label: 'Meus episódios (edição)', keywords: 'editor meus episodios', url: '/episodios?editor=eu', perm: 'episodes.read', group: 'Ir para' },
  { id: 'conteudo', label: 'Conteúdo: cortes, posts e carrosséis', keywords: 'cortes posts carrossel conteudo redes', url: '/conteudo', perm: 'episodes.read', group: 'Ir para' },
  { id: 'checklists', label: 'Modelos de checklist', keywords: 'checklist modelos revisao finalizacao', url: '/episodios/checklists', perm: 'production.checklists', group: 'Ir para' },
  { id: 'gestao', label: 'Painel de gestão', keywords: 'gestao configuracoes admin', url: '/gestao', perm: ['users.read', 'audit.read', 'notifications.manage'], group: 'Gestão' },
  { id: 'usuarios', label: 'Usuários', keywords: 'pessoas equipe acessos perfis', url: '/usuarios', perm: 'users.read', group: 'Gestão' },
  { id: 'auditoria', label: 'Logs (auditoria)', keywords: 'logs auditoria historico acoes', url: '/auditoria', perm: 'audit.read', group: 'Gestão' },
  { id: 'config-notificacoes', label: 'Configurar notificações', keywords: 'notificacoes email avisos configuracao', url: '/gestao/notificacoes', perm: 'notifications.manage', group: 'Gestão' },
  { id: 'rotinas', label: 'Rotinas de tarefas (vencimentos)', keywords: 'rotinas prazos vencimento padrao tarefas automaticas', url: '/gestao/rotinas', perm: 'routines.manage', group: 'Gestão' },
  { id: 'links', label: 'QR Codes e links', keywords: 'ferramentas link curto links curtos qr code qrcode encurtador yourls', url: '/gestao/ferramentas/qr-codes', perm: 'integrations.manage', group: 'Gestão' },
  { id: 'integracoes', label: 'Integrações', keywords: 'brevo email yourls backblaze groq gemini upload-post', url: '/integracoes', perm: 'integrations.manage', group: 'Gestão' },
  { id: 'perfil', label: 'Meu perfil e senha', keywords: 'perfil senha conta', url: '/perfil', group: 'Conta' },
  { id: 'tema', label: 'Alternar tema claro/escuro', keywords: 'tema escuro claro modo', js: 'theme', group: 'Conta' },
  { id: 'sair', label: 'Sair', keywords: 'logout sair desconectar', js: 'logout', group: 'Conta' },
];

// ---------------------------------------------------------------- dados (cada provedor diz qual tabela cobre)
// Busca sem acento e sem maiúsculas ("joao" acha "João"), por palavras: "maria souza" acha quem tem as duas palavras, em qualquer ordem.
const ACC_FROM = 'áàâãäåéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ';
const ACC_TO = 'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn';
const sqlNorm = (expr) => `translate(lower(${expr}), '${ACC_FROM}', '${ACC_TO}')`;
// Devolve { sql, params } com uma condição por palavra sobre o texto junto das colunas. `base` = quantos parâmetros já existem.
function match(cols, q, base = 0) {
  const words = norm(q).split(/\s+/).filter(Boolean).slice(0, 6);
  const hay = sqlNorm(`concat_ws(' ', ${cols.join(', ')})`);
  return { sql: words.map((_, i) => `${hay} LIKE $${base + i + 1}`).join(' AND ') || 'true', params: words.map((w) => like(w)) };
}
const find = async (table, cols, q, select, order, limit = 6, extra = '') => {
  const m = match(cols, q);
  const { rows } = await db.query(`SELECT ${select} FROM ${table} WHERE (${m.sql}) ${extra} ORDER BY ${order} LIMIT ${limit}`, m.params);
  return rows;
};


// Recorte por projeto: trecho SQL com os ids (inteiros conferidos aqui). Sem ids, não filtra.
// Financeiro, estoque e plateia ficam de fora: o dinheiro ganha projeto na fase dele, e os outros dois são da casa.
const inProject = (ids, col) => {
  const list = (ids || []).map(Number).filter(Number.isInteger);
  return ids ? ` AND ${col} = ANY('{${list.join(',')}}'::int[])` : '';
};
const inProjectOrNull = (ids, col) => (ids ? ` AND (${col} IS NULL OR${inProject(ids, col).slice(4)})` : '');
const pubProject = (ids) => (ids
  ? ` AND coalesce((SELECT c.project_id FROM episode_clips c WHERE c.id = p.clip_id), (SELECT e.project_id FROM episodes e WHERE e.id = p.episode_id), p.project_id)`
    + ` = ANY('{${(ids || []).map(Number).filter(Number.isInteger).join(',')}}'::int[])`
  : '');

const PROVIDERS = [
  { key: 'guests', label: 'Convidados', tables: ['guests'], perm: 'guests.read', async search(q, user, pids) {
    const rows = await find('guests g', ['g.name', 'g.instagram', 'g.email', 'g.phone', 'g.company', 'g.topic'], q, 'g.id, g.name, g.instagram, g.company', 'g.updated_at DESC', 6, inProject(pids, 'g.project_id'));
    return rows.map((r) => ({ title: r.name, sub: r.instagram ? `@${r.instagram}` : (r.company || 'convidado'), url: `/convidados/${r.id}` }));
  } },
  { key: 'sponsors', label: 'Patrocinadores', tables: ['sponsors', 'sponsor_briefs'], perm: 'sponsors.read', async search(q, user, pids) {
    const rows = await find('sponsors s', ['s.company', 's.contact_name', 's.contact_email', 's.contact_phone', 's.website'], q, 's.id, s.company, s.contact_name', 's.updated_at DESC', 6, inProject(pids, 's.project_id'));
    return rows.map((r) => ({ title: r.company, sub: r.contact_name || 'patrocinador', url: `/patrocinadores/${r.id}` }));
  } },
  { key: 'episodes', label: 'Episódios', tables: ['episodes'], perm: 'episodes.read', async search(q, user, pids) {
    const num = (norm(q).trim().match(/^(?:ep(?:isodio)?\.?\s*)?(\d{1,4})$/) || [])[1]; // "12", "ep 12", "ep.12", "episódio 12"
    const m = match(['e.title', 'g.name', "'ep episodio ' || coalesce(e.number::text, '')", 'e.number::text'], q);
    const { rows } = await db.query(`SELECT e.id, e.number, e.title, e.project_id, g.name AS guest FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id
      WHERE ((${m.sql}) ${num ? `OR e.number = $${m.params.length + 1}` : ''})${inProject(pids, 'e.project_id')} ORDER BY e.number DESC NULLS LAST LIMIT 6`, num ? [...m.params, Number(num)] : m.params);
    return rows.map((r) => ({ title: `${pad3(r.number, r.project_id) ? `${pad3(r.number, r.project_id)} · ` : ''}${r.title}`, sub: r.guest || 'episódio', url: `/episodios/${r.id}` }));
  } },
  { key: 'roteiros', label: 'Roteiros', tables: ['pautas'], perm: 'pautas.read', async search(q, user, pids) {
    const projects = require('./projects');
    const num = (norm(q).trim().match(/^(?:roteiro\s*)?(\d{1,4})$/) || [])[1]; // "4", "roteiro 4"
    const m = match(['e.title', 'p.body', "'roteiro ' || coalesce(e.number::text, '')"], q);
    const { rows } = await db.query(`SELECT p.id, p.state, e.number, e.title, e.project_id FROM pautas p JOIN episodes e ON e.id = p.episode_id
      WHERE p.kind = 'roteiro' AND ((${m.sql}) ${num ? `OR e.number = $${m.params.length + 1}` : ''})${inProject(pids, 'e.project_id')}
      ORDER BY ${num ? `(e.number = $${m.params.length + 1}) DESC, ` : ''}e.number DESC NULLS LAST LIMIT 8`, num ? [...m.params, Number(num)] : m.params);
    const S = require('./pautas').STATES;
    return rows.filter((r) => projects.has(projects.get(r.project_id), 'roteiros')).slice(0, 5)
      .map((r) => ({ title: `${String(r.number || '').padStart(2, '0')} · ${r.title}`, sub: `roteiro · ${(S[r.state] || {}).label || ''}`.toLowerCase(), url: `/roteiros/${r.id}` }));
  } },
  { key: 'tasks', label: 'Tarefas', tables: ['tasks', 'task_routines'], perm: 'tasks.read', async search(q, user, pids) {
    const m = match(['t.title', 't.description'], q);
    const { rows } = await db.query(`SELECT t.id, t.title, t.status, u.name AS who FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
      WHERE (${m.sql})${inProjectOrNull(pids, 't.project_id')} ORDER BY (t.status = 'feito'), t.due_on NULLS LAST LIMIT 6`, m.params);
    return rows.map((r) => ({ title: r.title, sub: `${r.who || 'sem responsável'}${r.status === 'feito' ? ' · feita' : ''}`, url: `/tarefas/${r.id}` }));
  } },
  { key: 'clips', label: 'Cortes', tables: ['episode_clips'], perm: 'episodes.read', async search(q, user, pids) {
    const rows = await find('episode_clips c', ['c.title', 'c.post_title', 'c.caption'], q, 'c.id, c.title, c.post_title', 'c.id DESC', 5, inProject(pids, 'c.project_id'));
    return rows.map((r) => ({ title: r.post_title || r.title, sub: r.post_title ? r.title : 'corte', url: `/cortes/${r.id}` })); // o gancho é o que todos reconhecem
  } },
  { key: 'publications', label: 'Publicações nas redes', tables: ['episode_publications'], perm: 'social.read', async search(q, user, pids) {
    const rows = await find('episode_publications p', ['p.title', 'p.description'], q, 'p.id, p.title, p.status, p.media', 'p.created_at DESC', 5, pubProject(pids));
    return rows.map((r) => ({ title: r.title, sub: `${{ video: 'vídeo', imagem: 'post', carrossel: 'carrossel', story: 'story' }[r.media]} · ${r.status}`, url: `/social/publicacoes/${r.id}` }));
  } },
  { key: 'ideas', label: 'Ideias para as redes', tables: ['social_ideas'], perm: 'social.read', async search(q, user, pids) {
    const rows = await find('social_ideas i', ['i.title', 'i.hook'], q, 'i.id, i.title, i.kind, i.status', 'i.created_at DESC', 4, inProject(pids, 'i.project_id'));
    return rows.map((r) => ({ title: r.title, sub: `${r.kind} · ${r.status}`, url: '/social/ideias' }));
  } },
  { key: 'rules', label: 'Automações', tables: ['social_rules'], perm: 'social.read', async search(q) {
    const rows = await find('social_rules r', ['r.name', 'r.message'], q, 'r.id, r.name, r.active', 'r.id DESC', 4);
    return rows.map((r) => ({ title: r.name, sub: r.active ? 'ativa' : 'pausada', url: `/social/automacoes/${r.id}` }));
  } },
  { key: 'comments', label: 'Comentários', tables: ['comments'], perm: null, async search(q, user) {
    const rows = await find('comments c LEFT JOIN users u ON u.id = c.author_id', ['c.body'], q, 'c.id, c.entity_type, c.entity_id, c.body, u.name AS author', 'c.created_at DESC', 12);
    const { ENTITIES, canSee } = require('./comments');
    return rows.filter((r) => canSee(user, r.entity_type)).slice(0, 5).map((r) => ({ title: r.body.length > 80 ? `${r.body.slice(0, 77)}…` : r.body, sub: `${r.author || '—'} · ${ENTITIES[r.entity_type].label}`, url: ENTITIES[r.entity_type].url(r.entity_id) }));
  } },
  { key: 'finance', label: 'Financeiro', tables: ['fin_entries'], perm: 'finance.read', async search(q, user, pids) {
    const own = pids ? ` AND ${require('./finOwner').where('e', `'{${(pids || []).map(Number).filter(Number.isInteger).join(',')}}'::int[]`)}` : '';
    const rows = await find('fin_entries e', ['e.description', 'e.supplier'], q, 'e.id, e.description, e.direction, e.status, e.amount_cents, coalesce(e.paid_on, e.due_on) AS day', 'e.due_on DESC', 5, own);
    const brl = (c) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(c) / 100);
    return rows.map((r) => {
      const open = r.status === 'previsto'; const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(r.day).slice(0, 7);
      const scope = open ? (r.direction === 'entrada' ? 'receber' : 'pagar') : 'historico';
      return { title: r.description, sub: `${r.direction === 'entrada' ? 'a receber' : 'a pagar'} · ${open ? 'em aberto' : r.status === 'pago' ? 'quitado' : 'cancelado'} · ${brl(r.amount_cents)}`, url: `/financeiro/lancamentos?escopo=${scope}${open ? '' : `&mes=${month}`}&q=${encodeURIComponent(r.description.slice(0, 40))}` };
    });
  } },
  { key: 'plateia', label: 'Plateia', tables: ['plateia_leads'], perm: 'audience.read', async search(q) {
    const rows = await find('plateia_leads l', ['l.name', 'l.phone', 'l.guest_name'], q, 'l.id, l.name, l.phone, l.guest_name, l.guest_id, l.status', 'l.created_at DESC', 5);
    return rows.map((r) => ({ title: r.name, sub: `${r.guest_name} · ${r.phone} · ${r.status}`, url: r.guest_id ? `/plateia/painel?convidado=${r.guest_id}` : '/plateia/painel' }));
  } },
  { key: 'stock', label: 'Estoque', tables: ['fin_stock_items'], perm: 'stock.read', async search(q) {
    const rows = await find('fin_stock_items i', ['i.name', 'i.supplier'], q, 'i.id, i.name, i.supplier', 'i.name', 4);
    return rows.map((r) => ({ title: r.name, sub: r.supplier || 'item de estoque', url: '/financeiro/estoque' }));
  } },
  { key: 'users', label: 'Pessoas', tables: ['users'], perm: 'users.read', async search(q) {
    const rows = await find('users u', ['u.name', 'u.email'], q, 'u.id, u.name, u.email', 'u.name', 5);
    return rows.map((r) => ({ title: r.name, sub: r.email, url: `/usuarios/${r.id}/editar` }));
  } },
];

function scoreAction(a, nq) {
  const label = norm(a.label); const kw = norm(a.keywords);
  if (label.startsWith(nq)) return 100;
  if (label.split(/\s+/).some((w) => w.startsWith(nq))) return 80;
  if (label.includes(nq)) return 60;
  if (kw.split(/\s+/).some((w) => w.startsWith(nq))) return 50;
  const words = (label + ' ' + kw).split(/\s+/);
  if (nq.split(/\s+/).every((p) => words.some((w) => w.startsWith(p)))) return 40;
  return 0;
}

function actionsFor(user) {
  return ACTIONS.filter((a) => allowed(user, a.perm));
}

// Resultado agrupado. Sem texto: os atalhos principais.
// pids: o recorte de projeto de quem busca (services/scope).
async function search(q, user, pids = null) {
  const query = String(q || '').trim().slice(0, 80);
  const actions = actionsFor(user);
  if (query.length < 1) return { q: '', groups: [{ label: 'Atalhos', items: actions.filter((a) => a.group === 'Criar' || ['minhas-tarefas', 'tarefas-hoje', 'notificacoes'].includes(a.id)).slice(0, 10).map(asItem) }], total: 0 };
  const nq = norm(query);
  const matched = actions.map((a) => ({ a, s: scoreAction(a, nq) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).slice(0, 8).map((x) => asItem(x.a));
  const groups = [];
  if (matched.length) groups.push({ label: 'Ações e atalhos', items: matched });
  if (query.length >= 2) {
    const results = await Promise.all(PROVIDERS.filter((p) => allowed(user, p.perm)).map(async (p) => ({ label: p.label, items: (await p.search(query, user, pids)).map((r) => ({ ...r, kind: p.key })) })));
    for (const g of results) if (g.items.length) groups.push(g);
  }
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return { q: query, groups, total };
}
const asItem = (a) => ({ title: a.label, sub: a.group, url: a.url || null, js: a.js || null, kind: 'acao', id: a.id });

// Itens que dá para citar com # numa mensagem (link clicável): os mesmos provedores da busca, só os que têm página própria,
// respeitando o que a pessoa pode ver. data-ref = o tipo (ver richText.REF_PATHS).
const REFS = { episodes: ['episodio', 'Episódio'], clips: ['corte', 'Corte'], guests: ['convidado', 'Convidado'], sponsors: ['patrocinador', 'Patrocinador'], publications: ['publicacao', 'Publicação'], tasks: ['tarefa', 'Tarefa'] };
// `pids`: o recorte de quem escreve a menção (ela só cita o que alcança).
async function references(q, user, pids = null) {
  const query = String(q || '').trim().slice(0, 60);
  if (!query) return [];
  const { isRef } = require('./richText');
  const lists = await Promise.all(PROVIDERS.filter((p) => REFS[p.key] && allowed(user, p.perm)).map(async (p) => {
    try { return (await p.search(query, user, pids)).slice(0, 4).map((r) => ({ kind: REFS[p.key][0], label: REFS[p.key][1], title: r.title, sub: r.sub, url: r.url })); } catch { return []; }
  }));
  return lists.flat().filter((r) => isRef(r.kind, r.url)).slice(0, 12);
}

module.exports = { ACTIONS, PROVIDERS, REFS, norm, match, search, references, actionsFor };
