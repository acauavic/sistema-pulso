// Link do estúdio: o estúdio sobe o material da gravação direto para o episódio, por um link público (/estudio/<token>), sem login.
// Nasce com o episódio (gravação feita). Fica aberto até o estúdio clicar "Terminei o envio", a equipe marcar "recebido" ou fechar
// no painel, ou o sistema dar o material como recebido (2 horas sem nada subindo, com algo já pronto). Sem nada enviado, 7 dias sem uso fecham. "Pedir reenvio" fecha o atual e cria outro (o material que já chegou continua no episódio).
// O link só deixa enviar: não mostra nem baixa nada, e só enxerga os arquivos que ele mesmo criou (episode_files.upload_link_id).
const crypto = require('crypto');
const db = require('../db/pool');
const config = require('../config');

const IDLE_DAYS = 7;
const QUIET_HOURS = 2; // nada subindo há 2 horas, com arquivos prontos: o material chegou, mesmo sem "Terminei o envio"
const MAX_TOTAL_BYTES = 1024 ** 4; // 1 TB somados por link
const MAX_FILES = 500;
const TOKEN_RE = /^[A-Za-z0-9_-]{40,60}$/;

const EXT = {
  bruto_video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mxf', 'mts', 'm2ts', 'braw', 'r3d', 'mpg', 'mpeg', 'wmv', 'insv', 'lrv'],
  bruto_audio: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg', 'opus', 'wma'],
  foto: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'tif', 'tiff', 'dng', 'cr2', 'cr3', 'arw', 'nef', 'gif'],
};
// Tipo pelo nome do arquivo (o estúdio não classifica; a equipe organiza depois).
function kindFor(name) {
  const ext = String(name).match(/\.([A-Za-z0-9]{1,6})$/)?.[1]?.toLowerCase() || '';
  for (const [kind, list] of Object.entries(EXT)) if (list.includes(ext)) return kind;
  return 'outro';
}
// Arquivos de sistema que vêm junto quando se arrasta uma pasta: não sobem.
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\._[^/]*|\.[^/]*)$/i;
const isJunk = (path) => JUNK.test(String(path));

// Caminho relativo seguro ("CAM_A/CLIP/C0001.MP4"): sem "..", sem barra no começo, segmentos limpos. Devolve { path, label, filename }:
// o rótulo inicial é a pasta de cima (a câmera, em geral) e o nome do arquivo junta o resto com "_".
function splitPath(raw) {
  const parts = String(raw || '').replace(/\\/g, '/').split('/').map((s) => s.normalize('NFC').replace(/[\u0000-\u001f:*?"<>|]/g, '_').trim())
    .filter((s) => s && s !== '.' && s !== '..');
  if (!parts.length) return null;
  const path = parts.join('/').slice(0, 400);
  if (parts.length === 1) return { path, label: null, filename: parts[0] };
  return { path, label: parts[0].slice(0, 80), filename: parts.slice(1).join('_') };
}

const newToken = () => crypto.randomBytes(32).toString('base64url');
const urlOf = (link, projectId = null) => require('./publicUrl').publicUrl(projectId == null ? link.project_id : projectId, `/estudio/${link.token}`);
const lastUse = (l) => new Date(l.last_activity_at || l.created_at).getTime();
const isOpen = (l, now = Date.now()) => Boolean(l && !l.finished_at && !l.closed_at && now - lastUse(l) < IDLE_DAYS * 86400000);

// Cria o link aberto do episódio (devolve o que já existe aberto, se houver: dois cliques não criam dois).
async function create(episodeId, userId = null) {
  const open = await current(episodeId);
  if (open && isOpen(open)) return open;
  if (open && !open.finished_at && !open.closed_at) await expire(open);
  try {
    const { rows: [l] } = await db.query('INSERT INTO episode_upload_links (episode_id, token, created_by) VALUES ($1, $2, $3) RETURNING *', [episodeId, newToken(), userId]);
    return l;
  } catch (err) {
    if (err.code !== '23505') throw err;
    return current(episodeId);
  }
}

// O link mais recente do episódio (aberto, concluído ou fechado), ou null.
async function current(episodeId) {
  const { rows: [l] } = await db.query('SELECT * FROM episode_upload_links WHERE episode_id = $1 ORDER BY id DESC LIMIT 1', [episodeId]);
  return l || null;
}

// O link com o que a página e os avisos mostram (número e título do vídeo, convidado; no link da sessão, a sessão).
async function withInfo(column, value) {
  const { rows: [l] } = await db.query(
    `SELECT l.*, e.project_id, e.number AS episode_number, e.title AS episode_title, g.name AS guest_name
       FROM episode_upload_links l JOIN episodes e ON e.id = l.episode_id LEFT JOIN guests g ON g.id = e.guest_id WHERE l.${column} = $1`, [value]);
  if (!l) return null;
  if (l.session_id) { // link da sessão de gravação: a página fala da sessão, não de um vídeo
    const { rows: [s] } = await db.query('SELECT starts_at, (SELECT count(*)::int FROM episodes WHERE session_id = $1) AS n FROM recording_sessions WHERE id = $1', [l.session_id]);
    if (s) { l.episode_number = null; l.episode_title = `Sessão de gravação de ${new Date(s.starts_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`; l.guest_name = `${s.n} vídeo${s.n === 1 ? '' : 's'}`; }
  }
  return l;
}

// Link pelo token, só se estiver aberto (fechado, concluído, vencido ou inexistente = null, sem dizer qual).
async function byToken(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const l = await withInfo('token', token);
  if (!l) return null;
  if (!isOpen(l)) { if (!l.finished_at && !l.closed_at) await expire(l); return null; }
  return l;
}

async function touch(link, { first = false } = {}) {
  await db.query(`UPDATE episode_upload_links SET last_activity_at = now()${first ? ', first_upload_at = coalesce(first_upload_at, now())' : ''} WHERE id = $1`, [link.id]);
}

// Arquivos deste link (os que a página mostra).
async function files(linkId) {
  const { rows } = await db.query(
    "SELECT id, kind, label, filename, source_path, size_bytes, status, part_size, created_at FROM episode_files WHERE upload_link_id = $1 ORDER BY id", [linkId]);
  return rows;
}
async function summary(linkId) {
  const { rows: [s] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pronto')::int AS ready, count(*) FILTER (WHERE status = 'enviando')::int AS sending,
            coalesce(sum(size_bytes) FILTER (WHERE status = 'pronto'), 0)::bigint AS bytes, coalesce(sum(size_bytes), 0)::bigint AS all_bytes, count(*)::int AS all_files
       FROM episode_files WHERE upload_link_id = $1`, [linkId]);
  return { ready: s.ready, sending: s.sending, bytes: Number(s.bytes), allBytes: Number(s.all_bytes), allFiles: s.all_files };
}
// Cabe mais um arquivo deste tamanho no link? (1 TB e 500 arquivos)
async function fits(link, size) {
  const s = await summary(link.id);
  return s.allFiles < MAX_FILES && s.allBytes + Number(size) <= MAX_TOTAL_BYTES;
}

// Fecha o link e cancela no Backblaze os envios dele que ficaram pela metade (liberam espaço; outro link não os retoma).
async function closeOut(link, fields, params) {
  const { rows: [l] } = await db.query(`UPDATE episode_upload_links SET ${fields} WHERE id = $1 AND finished_at IS NULL AND closed_at IS NULL RETURNING *`, [link.id, ...params]);
  if (!l) return null;
  const prod = require('./production');
  const { rows: half } = await db.query("SELECT * FROM episode_files WHERE upload_link_id = $1 AND status = 'enviando'", [link.id]);
  for (const f of half) await prod.cancelUpload(f).catch((err) => console.error('Link do estúdio: cancelar envio parado:', err.message));
  return { link: l, canceled: half.length };
}
const expire = (link) => closeOut(link, "closed_at = now(), close_reason = 'expirado'", []);
// Material recebido: pelo estúdio ("Terminei o envio"), pelo sistema (parado com tudo pronto) ou por alguém da equipe.
const finish = (link, { reason = 'estudio', userId = null } = {}) => closeOut(link, 'finished_at = now(), finish_reason = $2, finished_by = $3', [reason, userId]);
const close = (link, userId, reason = 'fechado') => closeOut(link, 'closed_at = now(), closed_by = $2, close_reason = $3', [userId || null, reason]);

// Pedir reenvio: fecha o aberto (se houver) e cria outro.
async function resend(episodeId, userId) {
  const cur = await current(episodeId);
  if (cur && !cur.finished_at && !cur.closed_at) await close(cur, userId, 'reenvio');
  return create(episodeId, userId);
}

// Estado para o cartão do painel: aguardando | enviando | concluido | fechado (ou null: episódio sem link).
async function panelState(episodeId) {
  const l = await current(episodeId);
  if (!l) return null;
  const s = await summary(l.id);
  const { rows: [ep] } = await db.query('SELECT project_id FROM episodes WHERE id = $1', [episodeId]);
  let state = 'aguardando';
  if (l.finished_at) state = 'concluido';
  else if (l.closed_at || !isOpen(l)) state = 'fechado';
  else if (s.ready || s.sending) state = 'enviando';
  // enviando, mas nada se mexe há 2 horas: o que estava subindo parou no meio (a página do estúdio foi fechada, em geral)
  const quiet = state === 'enviando' && Date.now() - lastUse(l) >= QUIET_HOURS * 3600000;
  let finishedBy = null;
  if (l.finished_by) finishedBy = (await db.query('SELECT name FROM users WHERE id = $1', [l.finished_by])).rows[0]?.name || null;
  return { link: l, url: urlOf(l, ep && ep.project_id), state, quiet, finishedBy, ...s };
}

// Dá o material como recebido nos links abertos em que nada sobe há 2 horas, com algo pronto e nada pela metade
// (o estúdio que esquece o "Terminei o envio" deixava o episódio "enviando" por 7 dias). Avisa a equipe como o botão do estúdio.
async function autoFinishTick() {
  const { rows } = await db.query(
    `SELECT l.id FROM episode_upload_links l
      WHERE l.finished_at IS NULL AND l.closed_at IS NULL
        AND coalesce(l.last_activity_at, l.created_at) < now() - make_interval(hours => $1)
        AND coalesce(l.last_activity_at, l.created_at) > now() - make_interval(days => $2)
        AND EXISTS (SELECT 1 FROM episode_files f WHERE f.upload_link_id = l.id AND f.status = 'pronto')
        AND NOT EXISTS (SELECT 1 FROM episode_files f WHERE f.upload_link_id = l.id AND f.status = 'enviando')
      ORDER BY l.id LIMIT 50`, [QUIET_HOURS, IDLE_DAYS]);
  let done = 0;
  for (const { id } of rows) {
    const link = await withInfo('id', id);
    if (!link) continue;
    const s = await summary(link.id);
    if (!(await finish(link, { reason: 'automatico' }))) continue; // outro processo fechou antes
    done += 1;
    await require('./production').addEvent(link.episode_id, null, 'arquivo',
      `Material dado como recebido: ${s.ready} arquivo${s.ready === 1 ? '' : 's'} e nada subindo há ${QUIET_HOURS} horas (o estúdio não clicou "Terminei o envio")`);
    await notifyTeam(link, 'fim').catch((err) => console.error('Aviso do link do estúdio:', err.message));
  }
  return done;
}

// "Marcar como recebido" no painel: fecha o link (o que ficou pela metade é cancelado) sem avisar ninguém, porque quem marcou já sabe.
async function markReceived(episodeId, user) {
  const cur = await current(episodeId);
  if (!cur || !isOpen(cur)) return { error: 'O link do estúdio deste vídeo já não está aberto.' };
  const s = await summary(cur.id);
  if (!s.ready) return { error: 'Nenhum arquivo chegou inteiro por este link ainda.' };
  const done = await finish(cur, { reason: 'equipe', userId: user.id });
  if (!done) return { error: 'O link do estúdio deste vídeo já não está aberto.' };
  return { ready: s.ready, canceled: done.canceled };
}

const users = async (link) => {
  const { rows } = await db.query("SELECT id FROM users WHERE active AND role IN ('produtora', 'gestao')");
  return [...new Set([...rows.map((r) => r.id), ...(link.created_by ? [link.created_by] : [])])];
};
const epTag = (n) => (n ? `EP.${String(n).padStart(3, '0')}` : 'episódio');
// Avisos para a produção, a gestão e quem gerou o link (o estúdio não é usuário: ninguém é pulado). "Começou a enviar" é aviso na
// tela (informa, ninguém precisa agir; o cartão do link mostra o andamento); "material recebido" vai para o sino (é o próximo passo).
async function notifyTeam(link, kind) {
  const s = await summary(link.id);
  const tag = epTag(link.episode_number);
  const url = `/episodios/${link.episode_id}#material`;
  if (kind === 'inicio') {
    await require('./notify').toast(await users(link), { title: `O estúdio começou a enviar o material do ${tag}`, body: link.guest_name || link.episode_title || null, url });
    return;
  }
  const title = `Material do ${tag} recebido pelo link do estúdio`;
  const body = `${s.ready} arquivo${s.ready === 1 ? '' : 's'} · ${link.guest_name || link.episode_title || ''}`;
  await require('./notify').notify({ type: 'episodio', users: await users(link), title, body, url, entity: { type: 'episode', id: link.episode_id }, dedupe: `estudio-${kind}-${link.id}` });
}

module.exports = { IDLE_DAYS, QUIET_HOURS, autoFinishTick, markReceived, withInfo, MAX_TOTAL_BYTES, MAX_FILES, TOKEN_RE, kindFor, isJunk, splitPath, urlOf, isOpen, create, current, byToken, touch, files, summary, fits, finish, close, expire, resend, panelState, notifyTeam, epTag };
