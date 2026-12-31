// Ajustar agenda (Calendário > Ajustar agenda): as estreias de todos os episódios que ainda não saíram, para trocar de lugar e
// gravar tudo de uma vez. Episódio usa `episodes.aired_on`; convidado que ainda não tem episódio usa `guests.premiere_on`.
// Post agendado nunca muda de dia aqui: a tela avisa antes de mover e na revisão. Datas em texto AAAA-MM-DD.
const db = require('../db/pool');
const C = require('../constants');
const { can } = require('../permissions');
const cal = require('./calendar');
const fmt = require('../utils/format');

const TZ = 'America/Sao_Paulo';
const FRIDAY = 5;
const dow = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const short = (iso) => `${WEEK[dow(iso)]} ${iso.slice(8)}/${iso.slice(5, 7)}`;
const epNo = (n, projectId) => fmt.epNo(n, (require('./projects').get(projectId) || {}).number_prefix || 'EP.'); // EP.012 no Pulso, V.003 no Projeto 100
const GUEST_OPEN = ['em_agendamento', 'agendado'];

// Dia da semana em que o projeto publica: o mais comum nas estreias dele (sem histórico, sexta).
function usualDow(dates) {
  const n = {};
  for (const d of dates) n[dow(d)] = (n[dow(d)] || 0) + 1;
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return best ? Number(best[0]) : FRIDAY;
}

async function list({ user, pids, today = cal.todayISO() }) {
  const week = cal.addDays(today, -((dow(today) + 6) % 7));
  const { rows: eps } = await db.query(
    `SELECT e.id, e.number, e.title, e.status, e.project_id, e.aired_on::text AS day, e.recorded_on::text AS recorded, g.portal_enabled, g.portal_release_on::text AS portal_day
       FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id
      WHERE e.project_id = ANY($1::int[]) AND (e.status <> 'publicado' OR e.aired_on >= $2::date) ORDER BY e.aired_on NULLS LAST, e.number`, [pids, week]);
  const { rows: guests } = await db.query(
    `SELECT g.id, g.name, g.status, g.project_id, g.premiere_on::text AS day, (g.proposed_at AT TIME ZONE '${TZ}')::date::text AS recorded, g.portal_enabled, g.portal_release_on::text AS portal_day
       FROM guests g WHERE g.project_id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.guest_id = g.id)
        AND (g.status = 'agendado' OR (g.status = ANY($2) AND g.premiere_on IS NOT NULL)) ORDER BY g.premiere_on NULLS LAST, g.name`, [pids, GUEST_OPEN]);
  const epIds = eps.map((e) => e.id); const gIds = guests.map((g) => g.id);
  const [{ rows: posts }, { rows: sps }, { rows: past }] = await Promise.all([
    db.query(
      `SELECT coalesce(c.episode_id, p.episode_id) AS id, count(*)::int AS n, to_char(min(p.scheduled_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS first, to_char(max(p.scheduled_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS last
         FROM episode_publications p LEFT JOIN episode_clips c ON c.id = p.clip_id
        WHERE p.status IN ('agendado', 'revisao') AND p.scheduled_at > now() AND coalesce(c.episode_id, p.episode_id) = ANY($1::int[]) GROUP BY 1`, [epIds]),
    db.query(
      `SELECT 'e' || se.episode_id AS key, s.company FROM sponsor_episodes se JOIN sponsors s ON s.id = se.sponsor_id WHERE se.episode_id = ANY($1::int[])
       UNION SELECT 'g' || b.guest_id, s.company FROM sponsor_bookings b JOIN sponsors s ON s.id = b.sponsor_id WHERE b.guest_id = ANY($2::int[]) ORDER BY 2`, [epIds, gIds]),
    db.query(`SELECT project_id, aired_on::text AS day FROM episodes WHERE project_id = ANY($1::int[]) AND aired_on > $2::date - 120`, [pids, today]),
  ]);
  const postsOf = new Map(posts.map((p) => [Number(p.id), p]));
  const sponsorsOf = (key) => sps.filter((s) => s.key === key).map((s) => s.company);
  const base = (r) => ({ project: r.project_id, day: r.day, recorded: r.recorded, portalFixed: r.portal_enabled && r.portal_day ? r.portal_day : null });
  const items = [
    ...eps.map((e) => {
      const p = postsOf.get(e.id);
      return { key: `e${e.id}`, label: e.number ? epNo(e.number, e.project_id) : 'Sem número', title: e.title, state: C.EPISODE_STATUSES[e.status] || e.status, url: `/episodios/${e.id}`, ...base(e),
        fixed: e.status === 'publicado' ? 'publicado' : can(user, 'episodes.write', e.project_id) ? null : 'sem_permissao',
        posts: p ? { n: p.n, first: p.first, last: p.last } : null, sponsors: sponsorsOf(`e${e.id}`) };
    }),
    ...guests.map((g) => ({ key: `g${g.id}`, label: 'A gravar', title: g.name, state: g.recorded ? `Gravação ${short(g.recorded)}` : 'Sem data de gravação', url: `/convidados/${g.id}`, ...base(g),
      fixed: can(user, 'guests.write', g.project_id) ? null : 'sem_permissao', posts: null, sponsors: sponsorsOf(`g${g.id}`) })),
  ];
  const usual = Object.fromEntries(pids.map((id) => [id, usualDow([...past.filter((x) => x.project_id === id), ...items.filter((i) => i.project === id && i.day)].map((x) => x.day))]));
  return { items, usual, today };
}

// Confere o que veio da tela: [{ key: 'e12', from: '2026-12-18' | null, to: '2026-12-25' }].
function parse(raw, today = cal.todayISO()) {
  let moves;
  try { moves = JSON.parse(String(raw || '')); } catch { moves = null; }
  if (!Array.isArray(moves) || !moves.length) return { error: 'Nenhuma mudança para salvar.' };
  if (moves.length > 200) return { error: 'Mudanças demais de uma vez. Salve em partes.' };
  const out = []; const seen = new Set();
  for (const m of moves) {
    const k = /^([eg])(\d{1,9})$/.exec(String((m && m.key) || ''));
    if (!k || seen.has(m.key) || !cal.isISO(m.to) || !(m.from === null || cal.isISO(m.from))) return { error: 'Não entendi uma das mudanças. Recarregue a página e tente de novo.' };
    if (m.to < today) return { error: `${short(m.to)} já passou. Escolha um dia de hoje em diante.` };
    seen.add(m.key);
    if (m.to !== m.from) out.push({ key: m.key, episode: k[1] === 'e', id: Number(k[2]), from: m.from, to: m.to });
  }
  return out.length ? { moves: out } : { error: 'Nenhuma mudança para salvar.' };
}

// Grava tudo ou nada. `conflicts`: o que outra pessoa mudou (ou publicou) depois que a tela abriu.
async function save({ user, pids, moves }) {
  const client = await db.getPool().connect();
  const done = []; const conflicts = [];
  try {
    await client.query('BEGIN');
    for (const m of [...moves].sort((a, b) => a.key.localeCompare(b.key))) { // sempre na mesma ordem: duas pessoas salvando juntas não se travam
      const { rows: [r] } = m.episode
        ? await client.query(`SELECT id, number, title, status, project_id, guest_id, editor_id AS owner, aired_on::text AS day FROM episodes WHERE id = $1 AND project_id = ANY($2::int[]) FOR UPDATE`, [m.id, pids])
        : await client.query(`SELECT g.id, g.name AS title, g.status, g.project_id, g.owner_id AS owner, g.premiere_on::text AS day, EXISTS (SELECT 1 FROM episodes e WHERE e.guest_id = g.id) AS has_ep
                                FROM guests g WHERE g.id = $1 AND g.project_id = ANY($2::int[]) FOR UPDATE`, [m.id, pids]);
      if (!r || !can(user, m.episode ? 'episodes.write' : 'guests.write', r.project_id)) { conflicts.push('Um item que você não pode mudar, ou que não existe mais'); continue; }
      const name = m.episode && r.number ? `${epNo(r.number, r.project_id)} ${r.title}` : r.title;
      if (m.episode && r.status === 'publicado') conflicts.push(`${name}: já foi publicado`);
      else if (!m.episode && (r.has_ep || !GUEST_OPEN.includes(r.status))) conflicts.push(`${name}: já foi gravado ou mudou de etapa`);
      else if ((r.day || null) !== m.from) conflicts.push(`${name}: a data agora é ${r.day ? short(r.day) : 'nenhuma'}`);
      else done.push({ ...m, name, project: r.project_id, owner: r.owner, guestId: r.guest_id || null });
    }
    if (conflicts.length) { await client.query('ROLLBACK'); return { conflicts }; }
    for (const d of done) {
      if (d.episode) {
        await client.query('UPDATE episodes SET aired_on = $2, updated_at = now() WHERE id = $1', [d.id, d.to]);
        // o cartão do convidado em Gravado mostra a estreia prevista: acompanha, para não ficar uma data velha ali
        if (d.guestId) await client.query('UPDATE guests SET premiere_on = $2, updated_at = now() WHERE id = $1 AND premiere_on IS NOT NULL', [d.guestId, d.to]);
      } else await client.query('UPDATE guests SET premiere_on = $2, updated_at = now() WHERE id = $1', [d.id, d.to]);
    }
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err; } finally { client.release(); }
  await after({ user, done }).catch((err) => console.error('Ajustar agenda (avisos):', err.message)); // as datas já valem: o que vem depois não desfaz
  return { done };
}

const lineOf = (d) => `${d.name}: ${d.from ? short(d.from) : 'sem data'} → ${short(d.to)}`;

// Histórico de cada item, vencimentos do financeiro que dependem da estreia e um aviso só para a equipe de cada projeto.
async function after({ user, done }) {
  for (const d of done) {
    const msg = `Estreia: ${d.from ? short(d.from) : 'sem data'} → ${short(d.to)} (Ajustar agenda)`;
    if (d.episode) {
      await require('./production').addEvent(d.id, user.id, 'agenda', msg);
      await require('./finance').onEpisodeDates(d.id).catch((err) => console.error('Financeiro (datas):', err.message));
    } else await require('./guests').addEvent(d.id, user.id, 'agenda', msg);
  }
  const N = require('./notify');
  for (const pid of new Set(done.map((d) => d.project))) {
    const mine = done.filter((d) => d.project === pid).sort((a, b) => a.to.localeCompare(b.to));
    const users = [...mine.map((d) => d.owner), ...await N.usersWithRoles(['superadmin', 'gestao', 'produtora'], { pid })];
    const more = mine.length - 6;
    await N.notify({ type: 'alteracao', users, actorId: user.id, projectId: pid, title: `${user.name} ajustou a agenda: ${mine.length} ${mine.length === 1 ? 'estreia mudou' : 'estreias mudaram'}`,
      body: `${mine.slice(0, 6).map(lineOf).join(' · ')}${more > 0 ? ` · e mais ${more}` : ''}`, url: '/calendario?f=1&visao=mes&tipos=episodio' });
  }
}

module.exports = { list, parse, save, lineOf, usualDow, short };
