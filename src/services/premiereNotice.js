// Aviso da estreia: no dia de veiculação, meia hora depois da hora marcada (9h → 9h30), a gestão e a produtora do projeto são
// lembradas de colocar os links do YouTube e do Spotify e de finalizar o episódio, se isso ainda não aconteceu.
// O sistema não descobre o link sozinho: quem coloca e quem finaliza é sempre uma pessoa. Um aviso por episódio; ele sai do sino
// quando o episódio fica publicado e com os links.
const db = require('../db/pool');
const C = require('../constants');
const fmt = require('../utils/format');

const GRACE_MIN = 30;
const ROLES = ['superadmin', 'gestao', 'produtora'];
const TOPIC = 'estreia';
const hourText = (hhmm) => { const [h, m] = hhmm.split(':'); return `${Number(h)}h${m === '00' ? '' : m}`; };
const keyOf = (ep) => `estreia-${ep.id}-${ep.day}`;

// O que ainda falta: links (vídeo em formato "video" não tem Spotify) e a etapa Publicado.
function pending(ep) {
  const links = [!ep.youtube_url && 'YouTube', ep.format !== 'video' && !ep.spotify_url && 'Spotify'].filter(Boolean);
  return { links, open: ep.status !== 'publicado' };
}
function message(ep, time) {
  const { links, open } = pending(ep);
  const label = fmt.epNo(ep.number, (require('./projects').get(ep.project_id) || {}).number_prefix || 'EP.') || 'O episódio';
  const what = links.length === 2 ? 'os links do YouTube e do Spotify' : links.length ? `o link do ${links[0]}` : '';
  if (!open) return { title: `${label} está publicado sem ${what}`, body: `A estreia foi hoje, às ${hourText(time)}. Coloque ${what} na aba Finalização do episódio.` };
  return {
    title: `${label} estreia hoje, às ${hourText(time)}, e ainda não foi finalizado`,
    body: `Etapa atual: ${C.EPISODE_STATUSES[ep.status] || ep.status}. ${what ? `Coloque ${what} e finalize o episódio.` : 'Os links já estão no episódio: falta finalizar.'}`,
  };
}

// Roda a cada minuto. `now` existe para o teste.
async function tick(now = new Date()) {
  const N = require('./notify'); const automation = require('./commentAutomation');
  const { rows } = await db.query(
    `SELECT e.id, e.number, e.title, e.status, e.format, e.project_id, e.youtube_url, e.spotify_url, to_char(e.aired_on, 'YYYY-MM-DD') AS day
       FROM episodes e WHERE e.aired_on = ($1::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date`, [now]);
  const times = new Map(); let sent = 0;
  for (const ep of rows) {
    const { links, open } = pending(ep); const entity = { type: 'episode', id: ep.id };
    if (!open && !links.length) { await N.clearTopics({ entity, topics: [TOPIC] }); continue; } // resolvido: o aviso deixa de valer
    if (!times.has(ep.project_id)) times.set(ep.project_id, (await automation.links(ep.project_id)).premiere_time);
    const time = times.get(ep.project_id);
    if (now < new Date(new Date(`${ep.day}T${time}:00-03:00`).getTime() + GRACE_MIN * 60_000)) continue;
    const { rows: [seen] } = await db.query('SELECT 1 FROM notifications WHERE dedupe_key = $1 LIMIT 1', [keyOf(ep)]);
    if (seen) continue; // um aviso por episódio
    const users = await N.usersWithRoles(ROLES, { pid: ep.project_id });
    const created = await N.notify({ type: 'episodio', users, projectId: ep.project_id, ...message(ep, time), url: `/episodios/${ep.id}`, entity, topic: TOPIC, dedupe: keyOf(ep) });
    sent += created.length;
  }
  return sent;
}

module.exports = { GRACE_MIN, ROLES, TOPIC, pending, message, tick };
