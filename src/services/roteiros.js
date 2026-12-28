// Roteiros: o roteiro de cada vídeo e Short, do texto à gravação. Quem age é a equipe (`{ user }`) ou quem entrou pelo link
// pessoal (`{ link }`: revisor ou leitor, fora do sistema). O texto é a pauta do tipo "roteiro"; o vídeo é o episódio.
// Spec: docs/superpowers/specs/2026-12-10-roteiros-design.md
const db = require('../db/pool');
const richText = require('./richText');
const approvals = require('./approvals');
const { can } = require('../permissions');

// Os nomes vêm do Studio (pautas.STATES): o mesmo estado tem o mesmo nome no módulo e na página do vídeo.
const S = require('./pautas').STATES;
const LABELS = {
  ideia: S.a_fazer.label, escrita: S.elaboracao.label, revisar: S.aprovacao.label, ajustar: S.ajustes.label,
  aprovado: S.aprovada.label, gravado: 'Gravado', descartado: S.descartada.label,
};
const PAUTA_STATUS = { a_fazer: 'ideia', elaboracao: 'escrita', aprovacao: 'revisar', ajustes: 'ajustar', aprovada: 'aprovado', descartada: 'descartado' };
const SHORT_STATUS = { aprovacao: 'revisar', ajustes: 'ajustar', aprovada: 'aprovado', gravado: 'gravado', descartada: 'descartado' };
const HIDDEN_FROM_LINK = new Set(['ideia', 'escrita']);

const actorName = (a) => (a.link ? a.link.name : a.user.name);
const actorUser = (a) => (a.user ? a.user.id : null);
const actorLink = (a) => (a.link ? a.link.id : null);
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

// Status mostrado. Vídeo gravado vence o estado do texto; Short "corte" grava junto com o vídeo de origem.
function statusOf(row) {
  if (row.state === 'descartada') return 'descartado';
  if (row.kind === 'short') {
    if (row.state === 'gravado') return 'gravado';
    if (row.origem === 'corte' && row.episode_status && row.episode_status !== 'pre_producao') return 'gravado';
    return SHORT_STATUS[row.state] || 'revisar';
  }
  if (row.episode_status && row.episode_status !== 'pre_producao') return 'gravado';
  return PAUTA_STATUS[row.state] || 'ideia';
}

async function addEvent(pautaId, actor, type, message, q = db) {
  await q.query('INSERT INTO pauta_events (pauta_id, user_id, external_link_id, type, message) VALUES ($1, $2, $3, $4, $5)',
    [pautaId, actorUser(actor), actorLink(actor), type, message]);
}

// A sessão mostrada: a próxima planejada; sem ela, a mais recente.
async function currentSession(projectId, sessionId = null) {
  if (sessionId) {
    const { rows: [s] } = await db.query('SELECT * FROM recording_sessions WHERE id = $1 AND project_id = $2', [sessionId, projectId]);
    return s || null;
  }
  const { rows: [next] } = await db.query(
    `SELECT * FROM recording_sessions WHERE project_id = $1 AND status = 'planejada' AND starts_at >= now() - interval '12 hours'
      ORDER BY starts_at LIMIT 1`, [projectId]);
  if (next) return next;
  const { rows: [last] } = await db.query(
    "SELECT * FROM recording_sessions WHERE project_id = $1 AND status <> 'cancelada' ORDER BY starts_at DESC LIMIT 1", [projectId]);
  return last || null;
}

const sessionsOf = (projectId) => db.query(
  "SELECT id, starts_at, status FROM recording_sessions WHERE project_id = $1 AND status <> 'cancelada' ORDER BY starts_at DESC LIMIT 20",
  [projectId]).then((r) => r.rows);

// Quem deixou o estado atual (o nome da resposta mais recente).
const LAST_ANSWER = `(SELECT coalesce(l.name, u.name) FROM roteiro_approvals a LEFT JOIN project_access_links l ON l.id = a.link_id
   LEFT JOIN users u ON u.id = a.user_id WHERE a.%COL% = %ID% ORDER BY a.created_at DESC, a.id DESC LIMIT 1)`;

// { session, sessions, videos, shorts } do projeto. Com sessão: os vídeos dela, na ordem; sem: os vídeos com roteiro.
async function listFor({ projectId, sessionId = null, forLink = false }) {
  const session = await currentSession(projectId, sessionId);
  const where = session ? 'e.session_id = $2' : 'p.id IS NOT NULL';
  const params = session ? [projectId, session.id] : [projectId];
  const { rows } = await db.query(
    `SELECT e.id AS episode_id, e.number, e.title, e.status AS episode_status, e.session_position,
            p.id AS pauta_id, p.state, p.updated_at, p.review_note,
            ${LAST_ANSWER.replace('%COL%', 'pauta_id').replace('%ID%', 'p.id')} AS answered_by,
            (SELECT count(*)::int FROM comments c WHERE c.entity_type = 'pauta' AND c.entity_id = p.id) AS comment_count
       FROM episodes e LEFT JOIN pautas p ON p.episode_id = e.id AND p.kind = 'roteiro'
      WHERE e.project_id = $1 AND ${where}
      ORDER BY ${session ? 'e.session_position NULLS LAST, ' : ''}e.number`, params);
  const videos = rows.map((r) => ({ ...r, kind: 'video', status: r.pauta_id ? statusOf(r) : 'ideia' }))
    .filter((v) => !(forLink && (!v.pauta_id || HIDDEN_FROM_LINK.has(v.status))));
  const ids = videos.map((v) => v.episode_id);
  const shorts = ids.length ? (await db.query(
    `SELECT s.*, 'short' AS kind, e.status AS episode_status, e.number, e.title AS episode_title
       FROM roteiro_shorts s JOIN episodes e ON e.id = s.episode_id WHERE s.episode_id = ANY($1::int[])
      ORDER BY e.number, s.position, s.id`, [ids])).rows.map((s) => ({ ...s, status: statusOf(s) })) : [];
  return { session, sessions: await sessionsOf(projectId), videos, shorts };
}

// Um roteiro com tudo o que a tela usa (texto, vídeo, produção, Shorts, comentários, histórico).
async function getItem(pautaId) {
  const { rows: [p] } = await db.query(
    `SELECT p.*, e.number, e.title, e.status AS episode_status, e.session_id, e.project_id AS episode_project_id,
            ${LAST_ANSWER.replace('%COL%', 'pauta_id').replace('%ID%', 'p.id')} AS answered_by
       FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE p.id = $1 AND p.kind = 'roteiro'`, [pautaId]);
  if (!p) return null;
  const [meta, shorts, comments, events] = await Promise.all([
    db.query('SELECT * FROM episode_metadata WHERE episode_id = $1', [p.episode_id]).then((r) => r.rows[0] || {}),
    db.query('SELECT s.*, $2::text AS episode_status FROM roteiro_shorts s WHERE episode_id = $1 ORDER BY position, id', [p.episode_id, p.episode_status])
      .then((r) => r.rows.map((s) => ({ ...s, kind: 'short', status: statusOf({ ...s, kind: 'short' }) }))),
    commentsOf('pauta', p.id),
    db.query(`SELECT ev.*, coalesce(l.name, u.name) AS who FROM pauta_events ev LEFT JOIN users u ON u.id = ev.user_id
                LEFT JOIN project_access_links l ON l.id = ev.external_link_id WHERE ev.pauta_id = $1 ORDER BY ev.created_at DESC LIMIT 50`, [p.id])
      .then((r) => r.rows),
  ]);
  return { ...p, kind: 'video', status: statusOf(p), meta, shorts, comments, events };
}

async function getShort(shortId) {
  const { rows: [s] } = await db.query(
    `SELECT s.*, e.number, e.title AS episode_title, e.status AS episode_status, p.id AS pauta_id,
            ${LAST_ANSWER.replace('%COL%', 'short_id').replace('%ID%', 's.id')} AS answered_by
       FROM roteiro_shorts s JOIN episodes e ON e.id = s.episode_id
       LEFT JOIN pautas p ON p.episode_id = e.id AND p.kind = 'roteiro' WHERE s.id = $1`, [shortId]);
  if (!s) return null;
  return { ...s, kind: 'short', status: statusOf({ ...s, kind: 'short' }), comments: await commentsOf('roteiro_short', s.id) };
}

const commentsOf = (type, id) => db.query(
  `SELECT c.*, coalesce(l.name, u.name) AS who FROM comments c LEFT JOIN users u ON u.id = c.author_id
     LEFT JOIN project_access_links l ON l.id = c.external_link_id
    WHERE c.entity_type = $1 AND c.entity_id = $2 ORDER BY c.created_at`, [type, id]).then((r) => r.rows);

// Equipe que acompanha o projeto e escreve roteiro: recebe os avisos do que veio pelo link.
async function teamToNotify(projectId) {
  const { rows } = await db.query(
    `SELECT DISTINCT u.id, u.role, u.house FROM users u LEFT JOIN project_members m ON m.user_id = u.id AND m.project_id = $1
      WHERE u.active AND (m.user_id IS NOT NULL OR u.house)`, [projectId]);
  return rows.filter((u) => can(u, 'pautas.write', projectId)).map((u) => u.id);
}

async function notifyTeam(actor, projectId, { title, body = null, url }) {
  if (!actor.link) return;
  const users = await teamToNotify(projectId);
  if (!users.length) return;
  await require('./notify').notify({ type: 'aprovacao', users, title, body, url, entity: null, projectId });
}

// Salvar o texto. Quem abriu uma versão antiga não sobrescreve quem salvou depois: devolve { conflict, current }.
async function saveText({ pautaId, html, baseUpdatedAt, actor }) {
  const p = await getItem(pautaId);
  if (!p) return { error: 'Roteiro não encontrado.' };
  if (baseUpdatedAt && new Date(baseUpdatedAt).getTime() !== new Date(p.updated_at).getTime()) return { conflict: true, current: p };
  const rich = richText.sanitize(html || '');
  if (!rich.html) return { error: 'O roteiro não pode ficar vazio.' };
  const reopened = p.state === 'aprovada';
  // A versão base entra no WHERE: dois salvando juntos não passam os dois (o segundo não acha a linha e vira conflito).
  const { rows: [row] } = await db.query(
    `UPDATE pautas SET body_html = $2, body = $3, updated_at = clock_timestamp(),
            state = CASE WHEN state = 'aprovada' THEN 'aprovacao' ELSE state END,
            review_note = CASE WHEN state = 'aprovada' THEN 'Texto mudou depois da aprovação' ELSE review_note END
      WHERE id = $1 AND ($4::timestamptz IS NULL OR date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $4::timestamptz))
      RETURNING *`, [pautaId, rich.html, rich.text, baseUpdatedAt || null]);
  if (!row) return { conflict: true, current: await getItem(pautaId) };
  await addEvent(pautaId, actor, 'escrita', `Editou o texto · ${actorName(actor)}${reopened ? ' (voltou para revisar)' : ''}`);
  return { pauta: row };
}

// Aprovar ou pedir ajuste. A resposta mais recente decide o estado; ajuste precisa dizer o quê.
async function answer({ pautaId = null, shortId = null, approved, note = '', actor }) {
  const what = clean(note, 1000);
  if (!approved && !what) return { error: 'Diga o que precisa mudar.' };
  const item = pautaId ? await getItem(pautaId) : await getShort(shortId);
  if (!item) return { error: 'Roteiro não encontrado.' };
  if (['descartado', 'gravado'].includes(item.status)) return { error: 'Este roteiro não está em revisão.' };
  const state = approved ? 'aprovada' : 'ajustes';
  const projectId = item.project_id;
  await db.query('INSERT INTO roteiro_approvals (project_id, pauta_id, short_id, link_id, user_id, answer, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [projectId, pautaId, shortId, actorLink(actor), actorUser(actor), approved ? 'aprovado' : 'ajustes', what || null]);
  const who = actorName(actor);
  if (pautaId) {
    const { rows: [row] } = await db.query(
      `UPDATE pautas SET state = $2, approved_by = CASE WHEN $2 = 'aprovada' THEN $3 ELSE approved_by END,
              review_note = $4, updated_at = clock_timestamp() WHERE id = $1 RETURNING *`,
      [pautaId, state, who, approved ? null : what]);
    const v = await approvals.snapshot(row, actorUser(actor));
    if (actor.link) await db.query('UPDATE pauta_versions SET saved_by_link_id = $2 WHERE id = $1 AND created_by IS NULL', [v.id, actor.link.id]);
    await addEvent(pautaId, actor, approved ? 'aprovada' : 'ajustes', approved ? `Aprovado por ${who}` : `${who} pediu ajuste: ${what}`);
  } else {
    await db.query('UPDATE roteiro_shorts SET state = $2, updated_at = now() WHERE id = $1', [shortId, state]);
    if (item.pauta_id) await addEvent(item.pauta_id, actor, approved ? 'aprovada' : 'ajustes', `Short ${item.position + 1}: ${approved ? `aprovado por ${who}` : `${who} pediu ajuste: ${what}`}`);
  }
  const name = pautaId ? item.title : `Short ${item.position + 1} de ${item.episode_title}`;
  await notifyTeam(actor, projectId, { title: `${name}: ${approved ? 'aprovado' : 'ajuste pedido'} por ${who}`, body: what || null,
    url: pautaId ? `/roteiros/${pautaId}` : `/roteiros/shorts/${shortId}` });
  return { ok: true, state };
}

async function comment({ pautaId = null, shortId = null, html, actor }) {
  const rich = richText.sanitize(html || '');
  if (!rich.html) return { error: 'Escreva o comentário.' };
  const item = pautaId ? await getItem(pautaId) : await getShort(shortId);
  if (!item) return { error: 'Roteiro não encontrado.' };
  await db.query('INSERT INTO comments (entity_type, entity_id, author_id, external_link_id, body, body_html) VALUES ($1,$2,$3,$4,$5,$6)',
    [pautaId ? 'pauta' : 'roteiro_short', pautaId || shortId, actorUser(actor), actorLink(actor), rich.text, rich.html]);
  if (item.pauta_id || pautaId) await addEvent(pautaId || item.pauta_id, actor, 'comentario', `Comentou · ${actorName(actor)}`);
  const name = pautaId ? item.title : `Short ${item.position + 1} de ${item.episode_title}`;
  await notifyTeam(actor, item.project_id, { title: `${actorName(actor)} comentou em ${name}`, body: rich.text.slice(0, 300),
    url: pautaId ? `/roteiros/${pautaId}` : `/roteiros/shorts/${shortId}` });
  return { ok: true };
}

// Descartar, recuperar ou voltar para revisão (equipe e revisor).
const MOVES = { descartar: 'descartada', revisar: 'aprovacao', enviar: 'aprovacao' };
const MOVE_TEXT = { descartar: 'Descartado', revisar: 'Voltou para revisar', enviar: 'Enviado para revisão' };
async function setState({ pautaId = null, shortId = null, move, actor }) {
  const state = MOVES[move];
  if (!state) return { error: 'Mudança desconhecida.' };
  if (pautaId) {
    const { rowCount } = await db.query('UPDATE pautas SET state = $2, updated_at = clock_timestamp() WHERE id = $1 AND kind = \'roteiro\'', [pautaId, state]);
    if (!rowCount) return { error: 'Roteiro não encontrado.' };
    if (move === 'enviar') await db.query('UPDATE pautas SET sent_at = now() WHERE id = $1', [pautaId]);
    await addEvent(pautaId, actor, state, `${MOVE_TEXT[move]} · ${actorName(actor)}`);
  } else {
    const s = await getShort(shortId);
    if (!s) return { error: 'Short não encontrado.' };
    await db.query('UPDATE roteiro_shorts SET state = $2, updated_at = now() WHERE id = $1', [shortId, state]);
    if (s.pauta_id) await addEvent(s.pauta_id, actor, state, `Short ${s.position + 1}: ${MOVE_TEXT[move].toLowerCase()} · ${actorName(actor)}`);
  }
  return { ok: true };
}

// Short gravado à parte: check próprio (equipe). Short "corte" segue o vídeo.
async function setShortRecorded({ shortId, recorded, actor = null }) {
  const s = await getShort(shortId);
  if (!s) return { error: 'Short não encontrado.' };
  if (s.origem !== 'a_parte') return { error: 'Este Short sai do vídeo: fica gravado quando o vídeo é gravado.' };
  await db.query('UPDATE roteiro_shorts SET state = $2, updated_at = now() WHERE id = $1', [shortId, recorded ? 'gravado' : 'aprovada']);
  if (actor && s.pauta_id) await addEvent(s.pauta_id, actor, 'gravado', `Short ${s.position + 1}: ${recorded ? 'gravado' : 'desmarcado'} · ${actorName(actor)}`);
  if (recorded) await pedirCorte({ ...s, state: 'gravado' }, actor && actor.user ? actor.user : null);
  return { ok: true };
}

// Short gravado -> pedido de corte ao editor (Conteúdo > Pedidos). A entrega dele vira o corte (episode_clips, com request_id)
// pelo fluxo de sempre. Um pedido por Short: rodar de novo não duplica.
async function pedirCorte(short, user = null) {
  if (!short || short.request_id || short.state === 'descartada') return null;
  const { rows: [ep] } = await db.query('SELECT id, project_id, editor_id FROM episodes WHERE id = $1', [short.episode_id]);
  if (!ep) return null;
  const nome = clean(short.titulo || short.trecho, 160);
  const briefing = [`Short ${short.position + 1} do roteiro: ${short.trecho}`, short.descricao ? `Descrição: ${short.descricao}` : '',
    '40 a 60 segundos, vertical. Gancho nos 3 primeiros segundos; termina chamando o vídeo completo.'].filter(Boolean).join('\n\n');
  const req = await require('./contentRequests').create({
    kind: 'corte', title: `Short ${short.position + 1} · ${nome}`, briefing, format: 'vertical', episode_id: ep.id,
    assignee_id: ep.editor_id || null, due_on: null, priority: false, project_id: ep.project_id,
  }, user);
  await db.query('UPDATE roteiro_shorts SET request_id = $2, updated_at = now() WHERE id = $1 AND request_id IS NULL', [short.id, req.id]);
  return req;
}

// Vídeo gravado: os Shorts de corte dele viram pedidos (os gravados à parte viram quando forem marcados).
async function pedirCortes(episodeId, user = null) {
  const { rows } = await db.query("SELECT * FROM roteiro_shorts WHERE episode_id = $1 AND origem = 'corte' AND request_id IS NULL AND state <> 'descartada' ORDER BY position", [episodeId]);
  for (const s of rows) await pedirCorte(s, user);
  return rows.length;
}

// Início do Studio: a próxima gravação planejada dos projetos da pessoa que usam o módulo, com o andamento.
async function proximaGravacao(projectIds) {
  const ids = (projectIds || []).filter((id) => require('./projects').has(require('./projects').get(id), 'roteiros'));
  if (!ids.length) return null;
  const { rows: [s] } = await db.query(
    `SELECT s.id, s.project_id, s.starts_at,
            count(e.id)::int AS total,
            count(e.id) FILTER (WHERE p.state = 'aprovada' AND e.status = 'pre_producao')::int AS aprovados,
            count(e.id) FILTER (WHERE e.status <> 'pre_producao')::int AS gravados,
            count(e.id) FILTER (WHERE p.state = 'ajustes')::int AS ajustes
       FROM recording_sessions s LEFT JOIN episodes e ON e.session_id = s.id
       LEFT JOIN pautas p ON p.episode_id = e.id AND p.kind = 'roteiro'
      WHERE s.project_id = ANY($1::int[]) AND s.status = 'planejada' AND s.starts_at >= now() - interval '12 hours'
      GROUP BY s.id ORDER BY s.starts_at LIMIT 1`, [ids]);
  if (!s) return null;
  return { ...s, aprovados: s.aprovados + s.gravados, projeto: require('./projects').get(s.project_id) };
}

// Roteiro novo (equipe): o vídeo nasce com o próximo número do projeto, entra no fim da gravação escolhida e o texto em escrita.
async function createRoteiro({ projectId, title, sessionId = null, formato = '', actor }) {
  const titulo = clean(title, 200);
  if (!titulo) return { error: 'Dê um título ao vídeo.' };
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`roteiro-numero-${projectId}`]);
    const { rows: [{ n }] } = await client.query('SELECT coalesce(max(number), 0) + 1 AS n FROM episodes WHERE project_id = $1', [projectId]);
    let pos = null;
    if (sessionId) pos = (await client.query('SELECT coalesce(max(session_position), 0) + 1 AS p FROM episodes WHERE session_id = $1', [sessionId])).rows[0].p;
    const { rows: [ep] } = await client.query(
      "INSERT INTO episodes (project_id, number, title, status, format, session_id, session_position) VALUES ($1, $2, $3, 'pre_producao', 'video', $4, $5) RETURNING *",
      [projectId, n, titulo, sessionId, pos]);
    const { rows: [p] } = await client.query(
      "INSERT INTO pautas (project_id, episode_id, kind, state, created_by) VALUES ($1, $2, 'roteiro', 'elaboracao', $3) RETURNING *",
      [projectId, ep.id, actorUser(actor)]);
    if (clean(formato, 120)) await client.query('INSERT INTO episode_metadata (episode_id, formato) VALUES ($1, $2)', [ep.id, clean(formato, 120)]);
    await client.query('INSERT INTO pauta_events (pauta_id, user_id, type, message) VALUES ($1, $2, $3, $4)', [p.id, actorUser(actor), 'escrita', `Roteiro criado · ${actorName(actor)}`]);
    await client.query('COMMIT');
    return { pauta: p, episode: ep };
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}

// Short novo, no fim da lista do vídeo, para revisar.
async function addShort({ episodeId, projectId, trecho, origem = 'corte', actor }) {
  const t = clean(trecho, 600);
  if (!t) return { error: 'Escreva o trecho do Short.' };
  const { rows: [s] } = await db.query(
    `INSERT INTO roteiro_shorts (project_id, episode_id, position, origem, trecho)
     VALUES ($1, $2, (SELECT coalesce(max(position), -1) + 1 FROM roteiro_shorts WHERE episode_id = $2), $3, $4) RETURNING *`,
    [projectId, episodeId, origem === 'a_parte' ? 'a_parte' : 'corte', t]);
  const { rows: [p] } = await db.query("SELECT id FROM pautas WHERE episode_id = $1 AND kind = 'roteiro'", [episodeId]);
  if (p) await addEvent(p.id, actor, 'escrita', `Short ${s.position + 1} criado · ${actorName(actor)}`);
  return { short: s };
}

const listOf = (v, max = 10) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => clean(x, 400)).filter(Boolean).slice(0, max);

// Material de produção do vídeo. Campos ausentes não mudam.
async function saveProduction({ episodeId, fields }) {
  const f = fields || {};
  const sets = []; const vals = [episodeId];
  const put = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ('title_options' in f) put('title_options', JSON.stringify(listOf(f.title_options, 5)));
  if ('thumb_briefs' in f) put('thumb_briefs', JSON.stringify(listOf(f.thumb_briefs, 5)));
  if ('yt_description' in f) put('yt_description', String(f.yt_description || '').slice(0, 5000) || null);
  if ('keyword' in f) put('keyword', clean(f.keyword, 120) || null);
  if ('chapters' in f) put('chapters', listOf(f.chapters, 40).join('\n') || null);
  if ('pinned_comment' in f) put('pinned_comment', clean(f.pinned_comment, 500) || null);
  if ('formato' in f) put('formato', clean(f.formato, 120) || null);
  if ('telao' in f) {
    const rows = (Array.isArray(f.telao) ? f.telao : []).map((r) => ({ dado: clean(r.dado, 300), fonte: clean(r.fonte, 300) })).filter((r) => r.dado).slice(0, 20);
    put('telao', JSON.stringify(rows));
  }
  if (!sets.length) return { ok: true };
  await db.query('INSERT INTO episode_metadata (episode_id) VALUES ($1) ON CONFLICT (episode_id) DO NOTHING', [episodeId]);
  await db.query(`UPDATE episode_metadata SET ${sets.join(', ')} WHERE episode_id = $1`, vals);
  // A Finalização (título do YouTube e texto da capa) começa com a 1ª opção do roteiro; o que já foi escrito lá não muda.
  const { rows: [m] } = await db.query('SELECT title_options, thumb_briefs FROM episode_metadata WHERE episode_id = $1', [episodeId]);
  await db.query(`UPDATE episode_metadata SET yt_title = coalesce(nullif(yt_title, ''), $2), thumb_text = coalesce(nullif(thumb_text, ''), $3)
                   WHERE episode_id = $1`, [episodeId, (m.title_options || [])[0] || null, textoDaCapa((m.thumb_briefs || [])[0])]);
  return { ok: true };
}

// Texto da miniatura: o que vem depois de "Texto:"; sem isso, a primeira coisa entre aspas.
function textoDaCapa(brief) {
  const s = String(brief || '');
  const m = s.match(/Texto:\s*"([^"]+)"/) || s.match(/"([^"]+)"/);
  return m ? m[1].trim().slice(0, 120) : null;
}

async function saveShort({ shortId, fields }) {
  const f = fields || {};
  const sets = []; const vals = [shortId];
  const put = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ('titulo' in f) put('titulo', clean(f.titulo, 200) || null);
  if ('descricao' in f) put('descricao', String(f.descricao || '').trim().slice(0, 2000) || null);
  if ('trecho' in f && clean(f.trecho, 600)) put('trecho', clean(f.trecho, 600));
  if ('origem' in f && ['corte', 'a_parte'].includes(f.origem)) put('origem', f.origem);
  if (!sets.length) return { ok: true };
  const { rowCount } = await db.query(`UPDATE roteiro_shorts SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
  return rowCount ? { ok: true } : { error: 'Short não encontrado.' };
}

module.exports = {
  LABELS, statusOf, currentSession, listFor, getItem, getShort, saveText, answer, comment, setState, setShortRecorded,
  saveProduction, saveShort, actorName, createRoteiro, addShort, pedirCorte, pedirCortes, textoDaCapa, proximaGravacao,
};
