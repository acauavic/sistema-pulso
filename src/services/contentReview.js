// Revisão de cortes e de posts (Conteúdo). O episódio tem a revisão dele e o pedido também; aqui é o resto.
// Caminho: a revisar -> em revisão (com o editor, e o comentário do que mudar) -> voltou, conferir -> revisado (ou volta de novo).
// Nada é obrigatório: um corte que ninguém revisou continua podendo ser publicado. O que foi mandado para revisão, não: fica fora de
// "Prontos para postar", da agenda da semana e do Novo post, e o que já estava agendado espera até alguém marcar como revisado.
const db = require('../db/pool');
const { notify, clearTopics } = require('./notify');
const { can } = require('../permissions');

const LABEL = { a_revisar: 'A revisar', ajustes: 'Em revisão', conferir: 'Voltou, falta conferir', revisado: 'Revisado' };
// na ordem do filtro
const OPTIONS = [['a_revisar', 'Ainda não revisei'], ['ajustes', 'Mandei para revisão (com o editor)'], ['conferir', 'Voltou da revisão, falta conferir'], ['revisado', 'Revisado']];
const PENDING = ['ajustes', 'conferir'];
const KINDS = {
  clip: { table: 'episode_clips', one: 'corte', many: 'cortes', list: '/conteudo?vista=cortes&situacao=em_revisao', url: (x) => `/cortes/${x.id}#revisao`, title: (x) => x.post_title || x.title },
  cover: { table: 'episode_covers', one: 'post', many: 'posts', list: '/conteudo?vista=posts&f=revisao~em~ajustes', url: (x) => `/conteudo?vista=posts${x.episode_id ? `&episodio=${x.episode_id}` : ''}#post-${x.id}`, title: (x) => x.label || 'Post' },
};
const canReview = (who, projectId) => can(who, 'production.review', projectId) || can(who, 'production.manage', projectId);
const canFix = (who, projectId) => can(who, 'production.edit', projectId) || can(who, 'covers.edit', projectId) || canReview(who, projectId);
const isPending = (x) => PENDING.includes(x.review_state);

// Em que ponto da revisão a peça está. x: linha de episode_clips ou episode_covers, com `pub` (contentBoard.stateOf) e, se veio de um
// pedido, request_status e request_kind. null = a pergunta não cabe (subindo, com erro, já publicada ou na fila sem pendência).
function stateOf(x) {
  if (x.status && x.status !== 'pronto') return null;
  if (x.pub && x.pub.stage === 'publicado') return null;
  if (isPending(x)) return x.review_state;
  if (x.review_state === 'revisado' || x.approved) return 'revisado';
  if (x.request_id && x.request_kind !== 'cortes' && x.request_status === 'aprovado') return 'revisado'; // a entrega já foi aprovada no pedido
  return x.pub ? null : 'a_revisar';
}

// Condição SQL: a publicação `p` leva um corte ou uma imagem que está em revisão (usada para segurar o que já estava agendado).
const HOLD_SQL = `(EXISTS (SELECT 1 FROM episode_clips rc WHERE rc.id = p.clip_id AND rc.review_state IN ('ajustes','conferir'))
  OR EXISTS (SELECT 1 FROM episode_covers rv WHERE rv.id = ANY(p.cover_ids) AND rv.review_state IN ('ajustes','conferir')))`;

// Editores que podem receber a peça (para o "Com quem").
const editors = () => db.query("SELECT id, name, role FROM users WHERE active AND role IN ('editor_video','gestao','superadmin') ORDER BY (role = 'editor_video') DESC, name").then((r) => r.rows);

// Quem recebe por padrão: quem subiu o vídeo ou edita o episódio, se for editor; senão, o único editor da casa (com mais de um, ninguém:
// a pessoa escolhe).
function defaultTo(kind, item, people) {
  const eds = people.filter((p) => p.role === 'editor_video');
  const first = [item.review_to, kind === 'clip' ? item.video_by || item.created_by : null, item.editor_id].find((id) => id && eds.some((p) => p.id === id));
  return first || (eds.length === 1 ? eds[0].id : null);
}

async function load(kind, ids) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT c.*${kind === 'cover' ? ', coalesce(e.project_id, r.project_id) AS project_id' : ''}, r.status AS request_status, r.kind AS request_kind, e.editor_id,
            EXISTS (SELECT 1 FROM episode_publications p WHERE p.status IN ('publicado','parcial','enviando') AND ${kind === 'clip' ? 'p.clip_id = c.id' : 'c.id = ANY(p.cover_ids)'}) AS out,
            EXISTS (SELECT 1 FROM episode_publications p WHERE p.status = 'agendado' AND ${kind === 'clip' ? 'p.clip_id = c.id' : 'c.id = ANY(p.cover_ids)'}) AS queued
       FROM ${KINDS[kind].table} c LEFT JOIN content_requests r ON r.id = c.request_id LEFT JOIN episodes e ON e.id = c.episode_id
      WHERE c.id = ANY($1::int[]) ${kind === 'cover' ? "AND c.clip_id IS NULL AND c.kind IN ('post_quote','post_split','carousel')" : ''}`, [ids]);
  return ids.map((id) => rows.find((x) => x.id === Number(id))).filter(Boolean);
}

// Por que esta peça não vai para revisão agora (ou null).
function whyNot(kind, x) {
  const { one } = KINDS[kind];
  if (x.out) return `Este ${one} já foi publicado (ou está saindo): não dá mais para mandar para revisão.`;
  if (kind === 'clip' && x.status !== 'pronto') return 'Espere o corte terminar de subir e de ser lido.';
  if (x.request_id && x.request_kind !== 'cortes' && x.request_status !== 'aprovado') return 'Este conteúdo é a entrega de um pedido: use "Pedir ajustes" no pedido.';
  return null;
}

const short = (s, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const log = (episodeId, userId, text) => (episodeId ? require('./production').addEvent(episodeId, userId, 'capas', text) : null);

// Manda uma ou várias peças para revisão, com o comentário do que mudar. No corte, o comentário entra na conversa dele (com imagem,
// anexo e áudio, quando vem do editor rico). Um aviso só para o editor, mesmo com várias peças. Devolve { ok: [...], skipped: [...] } ou { error }.
async function send(kind, ids, { user, to = null, body = '', html = null, attachmentIds = [] }) {
  const text = html != null && String(html).trim() ? require('./richText').sanitize(html).text : String(body || '').replace(/\r/g, '').trim();
  const files = [].concat(attachmentIds || []).filter(Boolean);
  if (!text.trim() && !files.length && !/<img/i.test(String(html || ''))) return { error: 'Escreva o que precisa mudar.' };
  let person = null;
  if (to) {
    person = (await editors()).find((p) => p.id === String(to));
    if (!person) return { error: 'Escolha alguém que edite.' };
  }
  const ok = []; const skipped = []; const mentioned = new Set(); let commentId = null;
  for (const x of await load(kind, ids)) {
    const why = canReview(user, x.project_id || undefined) ? whyNot(kind, x) : 'Sua função não revisa conteúdo neste projeto.';
    if (why) { skipped.push({ item: x, why }); continue; }
    let note = text.slice(0, 1000);
    if (kind === 'clip') {
      const out = await require('./comments').add({ type: 'clip', id: x.id, author: user, body, html, attachmentIds: files, quiet: true });
      if (out.error) return { error: out.error };
      commentId = out.comment.id; note = note || 'Veja o comentário com o anexo.';
      (out.comment.mentions || []).forEach((m) => mentioned.add(m));
    }
    await db.query(
      `UPDATE ${KINDS[kind].table} SET review_state = 'ajustes', review_round = coalesce(review_round, 0) + 1, review_note = $2, review_at = now(), review_by = $3, review_to = $4
         ${kind === 'cover' ? ', approved = false' : ', updated_at = now()'} WHERE id = $1`, [x.id, note, user.id, person?.id || null]);
    if (kind === 'cover') await log(x.episode_id, user.id, `Post mandado para revisão: ${KINDS.cover.title(x)} — ${short(note)}`);
    await clearTopics({ entity: { type: kind, id: x.id }, topics: ['revisao', 'revisao-voltou'] });
    ok.push({ ...x, note });
  }
  if (ok.length) {
    // sem alguém escolhido, quem edita vídeo recebe
    const users = person ? [person.id] : (await editors()).filter((p) => p.role === 'editor_video').map((p) => p.id);
    const K = KINDS[kind]; const single = ok.length === 1 ? ok[0] : null;
    const base = { type: 'tarefa', actorId: user.id, body: short(ok[0].note), url: single ? K.url(single) : K.list, projectId: ok[0].project_id || null };
    if (single) Object.assign(base, { entity: { type: kind, id: single.id }, topic: 'revisao' });
    const key = commentId && single ? `comment-${commentId}` : `revisao-${kind}-${ok[0].id}-${Date.now()}`;
    const what = single ? `${K.one}: ${K.title(single)}` : `${ok.length} ${K.many}`;
    await notify({ ...base, users, title: `${user.name} mandou para revisão ${single ? `o ${what}` : what}`, dedupe: key });
    await notify({ ...base, type: 'comentario', topic: null, users: [...mentioned].filter((m) => !users.includes(m)), title: `${user.name} mencionou você na revisão de ${what}`, dedupe: key });
  }
  return { ok, skipped, person };
}

// O editor devolve sem subir vídeo novo (mudou o texto, a capa ou a imagem). Vídeo novo devolve sozinho (clips.finishReplacement).
async function giveBack(kind, id, user) {
  const [x] = await load(kind, [Number(id)]);
  if (!x) return { error: 'Item não encontrado.', status: 404 };
  if (!canFix(user, x.project_id || undefined)) return { error: 'Sua função não devolve conteúdo da revisão.', status: 403 };
  const { rows: [row] } = await db.query(`UPDATE ${KINDS[kind].table} SET review_state = 'conferir', review_at = now()${kind === 'clip' ? ', updated_at = now()' : ''} WHERE id = $1 AND review_state = 'ajustes' RETURNING id`, [x.id]);
  if (!row) return { error: 'Este item não está em revisão.' };
  const entity = { type: kind, id: x.id };
  await clearTopics({ entity, topics: ['revisao'] });
  await notify({
    type: 'tarefa', users: [x.review_by], actorId: user.id, title: `Voltou da revisão: ${KINDS[kind].title(x)}`, body: `${user.name} ajustou o que você pediu. Confira e marque como revisado.`,
    url: KINDS[kind].url(x), entity, topic: 'revisao-voltou', dedupe: `revisao-voltou-${kind}-${x.id}-${x.review_round}`, projectId: x.project_id || null,
  });
  if (kind === 'cover') await log(x.episode_id, user.id, `Post ajustado, falta conferir: ${KINDS.cover.title(x)}`);
  return { ok: true, item: x };
}

// Revisado: a peça volta a poder sair. Devolve também se havia publicação agendada esperando (ela sai no horário ou, se já passou, em seguida).
async function approve(kind, ids, user) {
  const ok = []; const skipped = [];
  for (const x of await load(kind, ids)) {
    const why = !canReview(user, x.project_id || undefined) ? 'Sua função não revisa conteúdo neste projeto.'
      : kind === 'clip' && x.status !== 'pronto' ? 'Espere o corte terminar de subir e de ser lido.' : null;
    if (why) { skipped.push({ item: x, why }); continue; }
    await db.query(`UPDATE ${KINDS[kind].table} SET review_state = 'revisado', review_at = now(), review_by = $2${kind === 'cover' ? ', approved = true' : ', updated_at = now()'} WHERE id = $1`, [x.id, user.id]);
    await clearTopics({ entity: { type: kind, id: x.id }, topics: ['revisao', 'revisao-voltou'] });
    ok.push(x);
  }
  return { ok, skipped, queued: ok.filter((x) => isPending(x) && x.queued).length };
}

// O que está em revisão com esta pessoa (Início do editor): o dela e o que ficou sem ninguém escolhido.
async function waitingFor(userId, pids) {
  const { rows } = await db.query(
    `SELECT 'clip' AS kind, c.id, c.episode_id, coalesce(c.post_title, c.title) AS title, c.review_note, c.review_at, u.name AS by_name, e.number, c.project_id
       FROM episode_clips c LEFT JOIN users u ON u.id = c.review_by LEFT JOIN episodes e ON e.id = c.episode_id
      WHERE c.review_state = 'ajustes' AND (c.review_to = $1 OR c.review_to IS NULL) AND c.project_id = ANY($2::int[])
     UNION ALL
     SELECT 'cover', c.id, c.episode_id, coalesce(c.label, 'Post'), c.review_note, c.review_at, u.name, e.number, e.project_id
       FROM episode_covers c JOIN episodes e ON e.id = c.episode_id LEFT JOIN users u ON u.id = c.review_by
      WHERE c.review_state = 'ajustes' AND (c.review_to = $1 OR c.review_to IS NULL) AND e.project_id = ANY($2::int[])
     ORDER BY review_at`, [userId, pids]);
  return rows.map((r) => ({ ...r, url: KINDS[r.kind].url(r) }));
}

module.exports = { LABEL, OPTIONS, PENDING, KINDS, HOLD_SQL, canReview, canFix, isPending, stateOf, editors, defaultTo, whyNot, load, send, giveBack, approve, waitingFor };
