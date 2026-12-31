// Linha de produção do conteúdo: cada peça (pedido, corte, post, carrossel, story) numa etapa só, cruzando com o Social para
// saber o que já saiu. Etapas: pedido -> em produção -> em revisão -> pronto para postar -> na fila (revisão do post/agendado/
// enviando) -> publicado. O quadro de Conteúdo, os cartões de corte e o "Novo post" do Social leem daqui.
const db = require('../db/pool');
const up = require('./uploadPost');
const requests = require('./contentRequests');
const REVIEW = require('./contentReview');

const STAGES = [
  { key: 'pedido', label: 'Pedido', hint: 'Pedidos para o editor que ainda não começaram.' },
  { key: 'producao', label: 'Em produção', hint: 'O editor está fazendo, ou o vídeo está subindo e sendo lido.' },
  { key: 'revisao', label: 'Em revisão', hint: 'Entregas esperando a gestão aprovar e o que voltou para o editor ajustar.' },
  { key: 'pronto', label: 'Pronto para postar', hint: 'Aprovado e ainda não publicado.' },
  { key: 'fila', label: 'Na fila', hint: 'Post montado: em revisão da gestão, agendado ou enviando.' },
  { key: 'publicado', label: 'Publicado', hint: 'Já saiu nas redes.' },
];
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));

// Publicação que conta para a etapa (simulado, erro e devolvido não gastam o conteúdo).
const COUNTS = ['publicado', 'parcial', 'agendado', 'enviando', 'revisao'];
const PLATFORM = (p) => up.PLATFORMS[p]?.label || p;

// Índice das publicações: por corte e por imagem. Cada entrada guarda a mais "avançada" (publicado vence fila).
async function publicationIndex() {
  const { rows } = await db.query(
    'SELECT id, clip_id, cover_ids, media, status, platforms, results, options, scheduled_at, updated_at FROM episode_publications WHERE status = ANY($1) ORDER BY updated_at', [COUNTS]);
  const byClip = new Map(); const byCover = new Map();
  const put = (map, key, p) => { const list = map.get(key) || []; list.push(p); map.set(key, list); };
  for (const p of rows) {
    if (p.clip_id) put(byClip, p.clip_id, p);
    for (const id of p.cover_ids || []) put(byCover, id, p);
  }
  return { byClip, byCover };
}

// ---------------------------------------------------------------- falhas de publicação (filtro "Falha ao publicar" do Conteúdo)
// O motivo, agrupado pelo código do erro (services/publishErrors): o que a equipe faz com cada um é diferente.
const FAIL_REASONS = [
  ['provedor', 'Provedor ou conta (assinatura, chave, conexão)'], ['limite', 'Limite da rede (posts por dia, fila do YouTube)'],
  ['arquivo', 'Arquivo ou formato do vídeo'], ['conteudo', 'A rede recusou o post (perfil, marcação, texto)'], ['outro', 'Outro motivo'],
];
const REASON_OF = {
  provedor_chave: 'provedor', provedor_saldo: 'provedor', sem_conta: 'provedor', provedor_fora: 'provedor', conta: 'provedor', travado: 'provedor', interrompido: 'provedor', sem_resposta: 'provedor', tiktok_bloqueado: 'provedor', tiktok_privado: 'provedor',
  tiktok_limite_diario: 'limite', tiktok_cota: 'limite', limite: 'limite', youtube_fila: 'limite',
  arquivo_indisponivel: 'arquivo', arquivo_sumiu: 'arquivo', arquivo_incompleto: 'arquivo', formato: 'arquivo', tiktok_dominio: 'arquivo', em_preparo: 'arquivo', removido: 'arquivo',
  ig_perfil: 'conteudo', ig_marcacao: 'conteudo', texto_longo: 'conteudo', repetido: 'conteudo', recusado: 'conteudo',
};
// Falha ainda não resolvida de um conteúdo: rede que falhou numa publicação (erro ou parcial) e não saiu em nenhuma publicação
// dele. { state: 'tentativa' (nova tentativa marcada) | 'acao', reasons, platforms (chaves), retryAt, pubId } ou null.
// isOff(pub, rede): a rede foi desativada no projeto da publicação (Integrações > Contas das redes): não é falha a resolver.
function failOf(pubs, isOff = () => false) {
  if (!pubs?.length) return null;
  const live = new Set(pubs.flatMap((p) => (p.results || []).filter((r) => r.ok).map((r) => r.platform)));
  const open = [];
  for (const p of pubs) {
    if (!['erro', 'parcial'].includes(p.status)) continue;
    for (const r of p.results || []) if (!r.ok && !r.skipped && !live.has(r.platform) && !isOff(p, r.platform)) open.push({ ...r, pubId: p.id });
  }
  if (!open.length) return null;
  const waiting = open.filter((r) => r.retry_at);
  return {
    state: waiting.length ? 'tentativa' : 'acao', reasons: [...new Set(open.map((r) => REASON_OF[r.code] || 'outro'))], platforms: [...new Set(open.map((r) => r.platform))], labels: [...new Set(open.map((r) => PLATFORM(r.platform)))],
    retryAt: waiting.length ? waiting.map((r) => r.retry_at).sort()[0] : null, pubId: open[open.length - 1].pubId,
  };
}
async function failureIndex() {
  const { rows } = await db.query(
    `SELECT p.id, p.clip_id, p.cover_ids, p.status, p.results, coalesce(cl.project_id, e.project_id) AS project_id FROM episode_publications p
       LEFT JOIN episode_clips cl ON cl.id = p.clip_id LEFT JOIN episodes e ON e.id = p.episode_id
      WHERE p.status IN ('erro','parcial','publicado') AND (p.clip_id IS NOT NULL OR cardinality(p.cover_ids) > 0) ORDER BY p.updated_at`);
  const sw = require('./networkSwitch'); const off = new Map();
  for (const id of new Set(rows.map((r) => r.project_id))) off.set(id, await sw.offOf(id));
  const isOff = (p, net) => (off.get(p.project_id) || []).includes(net);
  const byClip = new Map(); const byCover = new Map();
  const put = (map, key, p) => { const list = map.get(key) || []; list.push(p); map.set(key, list); };
  for (const p of rows) { if (p.clip_id) put(byClip, p.clip_id, p); for (const id of p.cover_ids || []) put(byCover, id, p); }
  return { byClip, byCover, ofClip: (id) => failOf(byClip.get(id), isOff), ofCovers: (ids) => failOf([...new Map(ids.flatMap((id) => byCover.get(id) || []).map((p) => [p.id, p])).values()], isOff) };
}

// Leitura pela IA que não terminou: o corte deu erro, ou ficou sem capa ou sem transcrição porque a IA falhou ("Ler de novo" resolve).
const aiIncomplete = (c) => c.status === 'erro' || (c.status === 'pronto' && (!c.cover_id || /ainda não foram geradas|não montadas|Transcrição indisponível/.test(c.note || '')));

// Reel de teste no Instagram (a publicação foi ou vai como trial reel).
const trialPub = (p) => Boolean(p.options?.instagram?.trial) && p.platforms.includes('instagram');

// Resumo de um conjunto de publicações: etapa, rótulo curto, redes, data e se o Instagram foi Reel de teste.
function stateOf(pubs) {
  if (!pubs?.length) return null;
  const done = pubs.filter((p) => ['publicado', 'parcial'].includes(p.status));
  if (done.length) {
    const nets = [...new Set(done.flatMap((p) => ((p.results || []).filter((r) => r.ok).map((r) => r.platform).length ? (p.results || []).filter((r) => r.ok).map((r) => r.platform) : p.platforms)))];
    const last = done[done.length - 1];
    return { stage: 'publicado', label: 'publicado', platforms: nets.map(PLATFORM), at: last.updated_at, pubId: last.id, count: done.length, trial: done.some(trialPub) };
  }
  const next = pubs[pubs.length - 1];
  const label = next.status === 'revisao' ? 'post em revisão' : next.status === 'agendado' ? 'agendado' : 'enviando';
  return { stage: 'fila', label, platforms: next.platforms.map(PLATFORM), at: next.scheduled_at || next.updated_at, pubId: next.id, trial: trialPub(next) };
}
// Para um carrossel: todas as imagens precisam ter saído juntas; vale a publicação de qualquer slide.
const stateOfCovers = (idx, ids) => stateOf([...new Map(ids.flatMap((id) => idx.byCover.get(id) || []).map((p) => [p.id, p])).values()]);

const prefixOf = (projectId) => (require('./projects').get(projectId) || {}).number_prefix || 'EP.'; // EP.012 no Pulso, V.003 no Projeto 100
const epLabel = (n, t, projectId) => (n ? `${prefixOf(projectId)}${String(n).padStart(3, '0')}` : '') + (t ? `${n ? ' · ' : ''}${t}` : '');
const { shapeOf } = require('./postPreview'); // a miniatura segue o formato da peça
const thumb = (id, at) => `/capas/${id}/imagem?v=${new Date(at).getTime()}&w=640`; // miniatura leve (coverStore.THUMB_SIDE)

// Todas as peças, já com etapa. episodeId: só de um episódio. recentDays: corta o "Publicado" antigo (null = tudo).
// projectIds: só as peças do recorte (scope.idsOf); a imagem herda o projeto do episódio ou do pedido dela.
async function build({ episodeId = null, projectIds = null, recentDays = 60, today = new Date().toISOString().slice(0, 10) } = {}) {
  const [idx, fx] = await Promise.all([publicationIndex(), failureIndex()]);
  const epFilter = (col) => (episodeId ? ` AND ${col} = ${Number(episodeId)}` : '');
  const pids = projectIds ? projectIds.map(Number).filter(Number.isInteger) : null;
  const inProject = (expr) => (pids ? ` AND ${expr} = ANY('{${pids.join(',')}}'::int[])` : '');
  const coverProject = `coalesce(e.project_id, r.project_id, ${Number(require('./projects').defaultId())})`;
  const [reqs, clipRows, coverRows] = await Promise.all([
    db.query(`SELECT r.*, a.name AS assignee_name, e.number AS episode_number, e.title AS episode_title FROM content_requests r
      LEFT JOIN users a ON a.id = r.assignee_id LEFT JOIN episodes e ON e.id = r.episode_id WHERE r.status = ANY($1)${epFilter('r.episode_id')}${inProject('r.project_id')}`, [requests.OPEN]),
    db.query(`SELECT c.id, c.title, c.post_title, c.status, c.error, c.note, c.duration_ms, c.width, c.height, c.cover_id, c.episode_id, c.request_id, c.created_at, c.updated_at, c.project_id, c.review_state, c.review_note, c.review_to, ru.name AS review_to_name,
        cv.updated_at AS cover_at, e.number AS episode_number, e.title AS episode_title, r.status AS request_status, r.kind AS request_kind, r.title AS request_title
      FROM episode_clips c LEFT JOIN episodes e ON e.id = c.episode_id LEFT JOIN episode_covers cv ON cv.id = c.cover_id LEFT JOIN content_requests r ON r.id = c.request_id LEFT JOIN users ru ON ru.id = c.review_to
      WHERE (c.request_id IS NULL OR r.status = 'aprovado' OR r.kind = 'cortes')${epFilter('c.episode_id')}${inProject('c.project_id')}`),
    db.query(`SELECT c.id, c.kind, c.group_key, c.position, c.label, c.width, c.height, c.approved, c.review_state, c.review_to, ru.name AS review_to_name, c.updated_at, c.created_at, c.episode_id, c.request_id, ${coverProject} AS project_id,
        e.number AS episode_number, e.title AS episode_title, r.kind AS request_kind, r.title AS request_title, r.status AS request_status
      FROM episode_covers c LEFT JOIN episodes e ON e.id = c.episode_id LEFT JOIN content_requests r ON r.id = c.request_id LEFT JOIN users ru ON ru.id = c.review_to
      WHERE c.clip_id IS NULL AND ((c.kind IN ('post_quote', 'post_split', 'carousel') AND c.request_id IS NULL) OR (c.kind = 'entrega' AND r.status = 'aprovado'))${epFilter('c.episode_id')}${inProject(coverProject)}
      ORDER BY c.group_key, c.position, c.id`),
  ]);
  const cards = [];
  // em revisão (ou voltou e falta conferir): sai de "Pronto para postar" (ou da fila) e fica na coluna Em revisão
  const pend = (s) => REVIEW.PENDING.includes(s);
  const first = (s) => String(s || '').split(' ')[0];
  for (const r of reqs.rows) {
    cards.push({
      key: `r${r.id}`, projectId: r.project_id, type: 'pedido', stage: r.status === 'pedido' ? 'pedido' : r.status === 'producao' ? 'producao' : 'revisao',
      title: r.title, href: requests.url(r.id), kind: requests.KINDS[r.kind].label, episode: epLabel(r.episode_number, r.episode_title, r.project_id), episodeId: r.episode_id,
      who: r.assignee_name || 'sem responsável', priority: r.priority, due: r.due_on, late: requests.isLate(r, today), rounds: r.rounds, review: r.status === 'revisao' ? 'a_revisar' : r.status === 'producao' && r.rounds > 0 ? 'ajustes' : null, media: requests.KINDS[r.kind].media, at: r.updated_at, created: r.created_at, updated: r.updated_at,
    });
  }
  for (const c of clipRows.rows) {
    const st = c.status === 'pronto' ? stateOf(idx.byClip.get(c.id)) : null;
    const review = REVIEW.stateOf({ ...c, pub: st });
    const stage = c.status !== 'pronto' ? 'producao' : pend(review) ? 'revisao' : st ? st.stage : 'pronto';
    cards.push({
      key: `c${c.id}`, projectId: c.project_id, type: 'corte', stage, title: c.post_title || c.title, href: `/cortes/${c.id}`, kind: c.request_id ? requests.KINDS[c.request_kind]?.label || 'Vídeo' : 'Corte',
      episode: epLabel(c.episode_number, c.episode_title, c.project_id), episodeId: c.episode_id, thumb: c.cover_id ? thumb(c.cover_id, c.cover_at) : null, shape: shapeOf(c.width, c.height) || 'em-pe',
      chip: c.status === 'erro' ? 'erro' : c.status === 'processando' ? 'lendo' : c.status === 'enviando' ? 'enviando' : null, pub: st, media: 'video', at: st?.at || c.created_at, created: c.created_at, updated: c.updated_at,
      warn: c.status === 'pronto' && !c.episode_id && !c.request_id ? 'atribuir episódio' : null, publishable: c.status === 'pronto' && Boolean(c.episode_id || c.request_id),
      fail: fx.ofClip(c.id), aiIncomplete: aiIncomplete(c), review, reviewWho: first(c.review_to_name),
    });
  }
  // imagens: carrossel = um cartão por grupo; post e story = um por imagem
  const groups = new Map();
  for (const c of coverRows.rows) {
    const isCarousel = c.kind === 'carousel' || (c.kind === 'entrega' && c.request_kind === 'carrossel');
    if (isCarousel) { const k = c.group_key || `g${c.id}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); continue; }
    const st = stateOf(idx.byCover.get(c.id));
    const story = c.kind === 'entrega' && c.request_kind === 'story';
    cards.push({
      key: `i${c.id}`, projectId: c.project_id, type: story ? 'story' : 'post', stage: pend(REVIEW.stateOf({ ...c, pub: st })) ? 'revisao' : st ? st.stage : 'pronto', review: REVIEW.stateOf({ ...c, pub: st }), reviewWho: first(c.review_to_name), title: c.request_title || c.label || (c.kind === 'post_split' ? 'Tela dividida' : 'Post de frase'),
      href: c.request_id ? requests.url(c.request_id) : `/capas/${c.id}/editar`, kind: story ? 'Story' : c.kind === 'post_split' ? 'Tela dividida' : c.kind === 'entrega' ? 'Post' : 'Post de frase',
      episode: epLabel(c.episode_number, c.episode_title, c.project_id), episodeId: c.episode_id, thumb: thumb(c.id, c.updated_at), shape: shapeOf(c.width, c.height) || (story ? 'em-pe' : 'retrato'), pub: st, fail: fx.ofCovers([c.id]), media: story ? 'story' : 'imagem', coverIds: [c.id], approved: c.approved, at: st?.at || c.created_at, created: c.created_at, updated: c.updated_at, publishable: true,
    });
  }
  for (const [k, slides] of groups) {
    if (slides.length < 2) continue;
    const ids = slides.map((s) => s.id); const st = stateOfCovers(idx, ids); const head = slides[0];
    // um slide em revisão segura o carrossel inteiro; revisado só quando todos estão
    const states = slides.map((s) => REVIEW.stateOf({ ...s, pub: st }));
    const review = ['ajustes', 'conferir', 'a_revisar', 'revisado'].find((s) => states.includes(s)) || null;
    cards.push({
      key: `g${k}`, projectId: head.project_id, type: 'carrossel', stage: pend(review) ? 'revisao' : st ? st.stage : 'pronto', review, reviewWho: first((slides.find((s) => s.review_state === 'ajustes') || {}).review_to_name), title: head.request_title || head.label || 'Carrossel', href: head.request_id ? requests.url(head.request_id) : `/capas/${head.id}/editar`,
      kind: 'Carrossel', episode: epLabel(head.episode_number, head.episode_title, head.project_id), episodeId: head.episode_id, thumb: thumb(head.id, head.updated_at), shape: shapeOf(head.width, head.height) || 'retrato', slides: slides.length, pub: st, fail: fx.ofCovers(ids), media: 'carrossel', coverIds: ids, at: st?.at || head.created_at, created: head.created_at, updated: slides.reduce((m, x) => (new Date(x.updated_at) > new Date(m) ? x.updated_at : m), head.updated_at), publishable: true,
    });
  }
  const cutoff = recentDays ? Date.now() - recentDays * 86400_000 : null;
  const hiddenOld = cutoff ? cards.filter((c) => c.stage === 'publicado' && new Date(c.at).getTime() < cutoff).length : 0;
  const visible = cutoff ? cards.filter((c) => !(c.stage === 'publicado' && new Date(c.at).getTime() < cutoff)) : cards;
  const order = { pedido: (a, b) => String(a.due || '9').localeCompare(String(b.due || '9')) };
  const columns = STAGES.map((s) => ({ ...s, cards: visible.filter((c) => c.stage === s.key).sort(order[s.key] || ((a, b) => new Date(b.at) - new Date(a.at))) }));
  return { columns, cards, hiddenOld };
}

// "Precisa de você" no topo do quadro: o que está parado esperando alguém agir, para não se perder no meio das colunas.
// Vermelho: falha ao publicar que pede ação, vídeo com erro. Âmbar: pedido atrasado, conteúdo que voltou da revisão, corte sem episódio. Os cartões continuam nas colunas.
function attention(cards) {
  const out = [];
  for (const c of cards) {
    if (c.fail && c.fail.state === 'acao') out.push({ card: c, tone: 'bad', icon: 'unlink', reason: `Falhou em ${c.fail.labels.join(', ')}` });
    else if (c.chip === 'erro') out.push({ card: c, tone: 'bad', icon: 'x', reason: 'O vídeo não terminou de subir ou de ser lido' });
    else if (c.type === 'pedido' && c.late) out.push({ card: c, tone: 'warn', icon: 'clock', reason: `Pedido atrasado${c.who && c.who !== 'sem responsável' ? ` · ${c.who}` : ''}` });
    else if (c.type !== 'pedido' && c.review === 'conferir') out.push({ card: c, tone: 'warn', icon: 'refresh-cw', reason: 'Voltou da revisão: falta conferir' });
    else if (c.warn === 'atribuir episódio') out.push({ card: c, tone: 'warn', icon: 'link', reason: 'Sem episódio: atribua para publicar' });
  }
  return out.sort((a, b) => (a.tone === b.tone ? new Date(b.card.at) - new Date(a.card.at) : a.tone === 'bad' ? -1 : 1));
}

module.exports = { STAGES, STAGE_LABEL, COUNTS, FAIL_REASONS, publicationIndex, failureIndex, failOf, aiIncomplete, stateOf, stateOfCovers, build, attention };
