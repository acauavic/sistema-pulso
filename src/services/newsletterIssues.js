// As edições da newsletter: montar (blocos), conferir, aprovar, deixar pronta e os números depois do envio.
// Etapas: montagem → aprovada → pronta (esperando o gatilho) → enviando → enviada. Mexer no conteúdo derruba a aprovação.
// O gatilho padrão é uma pessoa finalizar o episódio (etapa Publicado, com o link do YouTube): o sistema não adivinha a estreia.
const crypto = require('crypto');
const db = require('../db/pool');
const nl = require('./newsletter');
const R = require('./newsletterRender');
const blog = require('./blog');
const projects = require('./projects');
const fmt = require('../utils/format');

const TZ = 'America/Sao_Paulo';
const TEMPLATES = { semana: ['Semana com episódio', 'O episódio que estreia, a notícia principal e o resumão.'], noticias: ['Só notícias', 'Para a semana sem episódio.'], especial: ['Edição especial', 'Começa em branco.'] };
const STATUS = { montagem: ['em montagem', 'b-amber'], aprovada: ['aprovada', 'b-green'], pronta: ['pronta para sair', 'b-st-agendado'], enviando: ['enviando', 'b-amber'], pausada: ['envio pausado', 'b-red'], enviada: ['enviada', 'b-st-publicado'], cancelada: ['cancelada', 'b-gray'] };
const TRIGGERS = { episodio: 'Quando o episódio for finalizado', hora: 'Em dia e hora marcados', agora: 'Agora' };
const AUDIENCES = { todos: 'Todos os assinantes ativos', leem: 'Só quem abriu ou clicou nos últimos 60 dias', ...Object.fromEntries(Object.entries(nl.PROFILES).map(([k, v]) => [`perfil:${k}`, `Só: ${v.toLowerCase()}`])) };
const LOCKED = ['enviando', 'pausada', 'enviada', 'cancelada'];
const today = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const dateLabel = (ymd) => { if (!ymd) return ''; const s = new Date(`${ymd}T12:00:00-03:00`).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const shortDay = (ymd) => new Date(`${ymd}T12:00:00-03:00`).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '').replace(',', '');
const fail = (msg) => Object.assign(new Error(msg), { expose: true });

const SELECT = `SELECT i.*, to_char(i.send_on, 'YYYY-MM-DD') AS day, e.number AS ep_number, e.status AS ep_status, e.youtube_url AS ep_youtube, to_char(e.aired_on, 'YYYY-MM-DD') AS ep_day, g.name AS ep_guest, a.name AS approver
  FROM newsletter_issues i LEFT JOIN episodes e ON e.id = i.episode_id LEFT JOIN guests g ON g.id = e.guest_id LEFT JOIN users a ON a.id = i.approved_by`;
const get = async (id) => (await db.query(`${SELECT} WHERE i.id = $1`, [id])).rows[0] || null;
const list = async (pids, { limit = 30 } = {}) => (await db.query(`${SELECT} WHERE i.project_id = ANY($1::int[]) ORDER BY coalesce(i.send_on, i.created_at::date) DESC, i.id DESC LIMIT $2`, [pids, limit])).rows;
const titleOf = (i) => (i.day ? `Edição de ${i.day.split('-').reverse().slice(0, 2).join('/')}` : 'Edição sem data');

// ---------------------------------------------------------------- o que os blocos mostram
const EP = `SELECT e.id, e.number, e.status, e.youtube_url, e.spotify_url, e.project_id, to_char(e.aired_on, 'YYYY-MM-DD') AS day, coalesce(nullif(btrim(m.yt_title), ''), e.title) AS title, g.name AS guest,
    coalesce(m.thumb_cover_id, (SELECT t.id FROM episode_covers t WHERE t.episode_id = e.id AND t.clip_id IS NULL AND t.kind = 'youtube_thumb' ORDER BY t.approved DESC, t.updated_at DESC, t.id DESC LIMIT 1)) AS cover_id
  FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id LEFT JOIN episode_metadata m ON m.episode_id = e.id`;
const ytId = (u) => { const m = String(u || '').match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; };
function epOf(e) {
  const cover = e.cover_id ? nl.url(`/n/capa/${nl.sign('i', e.cover_id)}.jpg`) : (ytId(e.youtube_url) ? `https://i.ytimg.com/vi/${ytId(e.youtube_url)}/maxresdefault.jpg` : '');
  return { id: e.id, number: e.number, label: e.number ? `Episódio ${e.number}` : 'Episódio', title: String(e.title || '').replace(/\s*\|\s*com .*$/i, '').replace(/\s*\[EP\.?\s*\d+\]\s*$/i, '').trim() || e.title, guest: e.guest || '', cover,
    youtube: e.status === 'publicado' ? (e.youtube_url || '') : '', spotify: e.status === 'publicado' ? (e.spotify_url || '') : '', aired: e.status === 'publicado', day: e.day, status: e.status, hasLink: Boolean(e.youtube_url) };
}
const postOf = (p) => ({ id: p.id, title: p.title, deck: p.deck || '', practice: blog.plain(blog.lines(p.practice)[0] || ''), source: p.source || '', url: blog.urlOf(p), live: p.status === 'no_ar',
  photo: p.status === 'no_ar' && p.image_key ? nl.url(`/foto/${p.id}/16x9.jpg`) : '', alt: p.image_alt || '', topic: p.topic || '', kicker: p.kicker || blog.LINES[p.line] || '' });

// Os dados de que os blocos precisam, lidos agora. `options`: o que a tela oferece para escolher (matérias, episódios, patrocinadores).
async function catalog(issue, { options = false } = {}) {
  const blocks = issue.blocks || []; const pid = issue.project_id;
  const postIds = [...new Set(blocks.flatMap((b) => [b.post_id, ...(b.post_ids || [])]).filter(Boolean))];
  const epIds = [...new Set([issue.episode_id, ...blocks.map((b) => b.episode_id)].filter(Boolean))];
  const spIds = [...new Set(blocks.map((b) => b.sponsor_id).filter(Boolean))];
  const from = issue.day || today();
  const [posts, eps, sps, agenda, links] = await Promise.all([
    db.query(`SELECT * FROM blog_posts WHERE project_id = $1 AND (id = ANY($2::int[])${options ? " OR (status IN ('no_ar', 'rascunho') AND coalesce(published_at, updated_at) > now() - interval '21 days')" : ''}) ORDER BY coalesce(published_at, updated_at) DESC LIMIT 60`, [pid, postIds]),
    db.query(`${EP} WHERE e.project_id = $1 AND (e.id = ANY($2::int[])${options ? " OR e.aired_on BETWEEN (now() AT TIME ZONE 'America/Sao_Paulo')::date - 21 AND (now() AT TIME ZONE 'America/Sao_Paulo')::date + 28" : ''}) ORDER BY e.aired_on DESC NULLS LAST LIMIT 30`, [pid, epIds]),
    db.query(`SELECT id, company, website, stage FROM sponsors WHERE project_id = $1 AND (id = ANY($2::int[])${options ? " OR stage IN ('ganho', 'ativo')" : ''}) ORDER BY company LIMIT 60`, [pid, spIds]),
    db.query(`SELECT to_char(e.aired_on, 'YYYY-MM-DD') AS day, g.name FROM episodes e JOIN guests g ON g.id = e.guest_id WHERE e.project_id = $1 AND e.aired_on > $2::date AND e.status <> 'publicado' ORDER BY e.aired_on LIMIT 3`, [pid, from]),
    require('./commentAutomation').links(pid),
  ]);
  const data = R.emptyData();
  for (const p of posts.rows) data.posts[p.id] = postOf(p);
  for (const e of eps.rows) data.episodes[e.id] = epOf(e);
  for (const s of sps.rows) data.sponsors[s.id] = { id: s.id, name: s.company, url: R.httpsUrl(s.website), active: ['ganho', 'ativo'].includes(s.stage) };
  data.agenda = agenda.rows.map((a) => ({ day: shortDay(a.day), name: a.name }));
  data.community = links.whatsapp_community || ''; data.channel = links.youtube_channel || '';
  return data;
}
// Para o envio e para a página pública: matéria que não está no ar sai da lista (o link dela não abriria).
const liveOnly = (data) => ({ ...data, posts: Object.fromEntries(Object.entries(data.posts).filter(([, p]) => p.live)) });
const owner = () => { const o = require('./blogSeo').OWNER; return `${o.name} · CNPJ ${o.cnpj}`; };
async function build(issue, { data = null, live = false } = {}) {
  const d = data || await catalog(issue);
  return { ...R.render({ blocks: issue.blocks || [], data: live ? liveOnly(d) : d, preheader: issue.preheader, dateLabel: dateLabel(issue.day), owner: owner(), site: (nl.base() || 'blog.podcastpulso.com').replace(/^https?:\/\//, '') }), data: d };
}
// A prévia do painel: o e-mail como vai sair, sem contar clique nem abertura.
async function preview(issue) {
  const b = await build(issue);
  return R.personalize(b.html, { link: (n) => R.X(b.links[n - 1]?.url || '#'), web: '#', prefs: '#', unsub: '#', pollYes: '#', pollNo: '#' });
}
// A página pública de uma edição enviada (o "ver no navegador" e o arquivo do blog): o HTML congelado, com os links diretos.
async function publicHtml(issue) {
  const { rows } = await db.query('SELECT n, url FROM newsletter_links WHERE issue_id = $1', [issue.id]); const by = new Map(rows.map((l) => [l.n, l.url]));
  const page = nl.url('/newsletter');
  return R.personalize(issue.html || '', { link: (n) => R.X(by.get(n) || page), web: nl.url(`/newsletter/edicao/${issue.slug}`), prefs: page, unsub: page, pollYes: page, pollNo: page });
}

// ---------------------------------------------------------------- montar
async function nextEpisode(pid, from = today()) {
  const { rows: [e] } = await db.query(`${EP} WHERE e.project_id = $1 AND e.aired_on >= $2::date AND e.aired_on <= $2::date + 8 AND e.status <> 'publicado' AND NOT EXISTS (SELECT 1 FROM newsletter_issues i WHERE i.episode_id = e.id AND i.status <> 'cancelada') ORDER BY e.aired_on LIMIT 1`, [pid, from]);
  return e || null;
}
const recentPosts = async (pid) => (await db.query("SELECT id FROM blog_posts WHERE project_id = $1 AND status = 'no_ar' AND published_at > now() - interval '8 days' ORDER BY published_at DESC LIMIT 7", [pid])).rows.map((r) => r.id);
async function assemble(pid, template, episodeId) {
  const posts = template === 'especial' ? [] : await recentPosts(pid); const b = [];
  const add = (tipo, extra = {}) => b.push({ ...R.DEFAULTS[tipo], ...extra, tipo });
  if (template === 'especial') { add('abertura'); add('texto'); return R.cleanBlocks(b); }
  add('abertura');
  if (template === 'semana' && episodeId) add('episodio', { episode_id: episodeId });
  if (posts[0]) add('destaque', { post_id: posts[0] });
  if (posts.length > 1) add('resumao', { post_ids: posts.slice(1, 6) });
  add('agenda'); add('enquete');
  return R.cleanBlocks(b);
}
async function create({ projectId, template = 'semana', episodeId = null, sendOn = null, userId = null }) {
  const tpl = nl.has(TEMPLATES, template) ? template : 'semana';
  let ep = null;
  if (tpl === 'semana') {
    ep = episodeId ? (await db.query(`${EP} WHERE e.id = $1 AND e.project_id = $2`, [episodeId, projectId])).rows[0] : await nextEpisode(projectId);
    if (!ep) throw fail('Não há episódio com estreia marcada nos próximos dias. Escolha "Só notícias" ou marque a estreia no calendário.');
    const { rows: [dup] } = await db.query("SELECT id FROM newsletter_issues WHERE episode_id = $1 AND status <> 'cancelada'", [ep.id]);
    if (dup) throw fail('Esse episódio já tem uma edição. Abra a que existe.');
  }
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(sendOn || '')) ? sendOn : (ep?.day || today());
  const blocks = await assemble(projectId, tpl, ep?.id);
  const { rows: [i] } = await db.query(
    `INSERT INTO newsletter_issues (project_id, kind, send_on, episode_id, trigger, blocks, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
    [projectId, tpl === 'especial' ? 'especial' : 'edicao', day, ep?.id || null, ep ? 'episodio' : 'hora', JSON.stringify(blocks), userId]);
  return get(i.id);
}
// A marca do conteúdo. As chaves vão em ordem: o banco devolve o JSON dos blocos com as chaves reordenadas, e a marca não pode mudar por isso.
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const hashOf = (i) => crypto.createHash('sha256').update(JSON.stringify(canon([i.subject || '', i.preheader || '', i.blocks || [], i.day || '', i.episode_id || null]))).digest('hex').slice(0, 32);
const GONE = 'Saiu da lista antes do envio.'; // a linha de quem saiu entre a edição começar e a vez dela: não é falha
// Salva o que veio da tela. Edição aprovada ou pronta que muda de conteúdo volta para a montagem: o que foi aprovado era outro texto.
async function save(issue, { subject, preheader, blocks, sendOn }, userId) {
  if (LOCKED.includes(issue.status)) throw fail('Esta edição já saiu (ou está saindo) e não muda mais.');
  const next = { subject: subject === undefined ? issue.subject : String(subject || '').replace(/\s+/g, ' ').trim().slice(0, 150), preheader: preheader === undefined ? issue.preheader : String(preheader || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    blocks: blocks === undefined ? issue.blocks : R.cleanBlocks(blocks), day: /^\d{4}-\d{2}-\d{2}$/.test(String(sendOn || '')) ? sendOn : issue.day, episode_id: issue.episode_id };
  // O episódio da edição é o do bloco Episódio: é por ele que a edição espera para sair. Dois blocos, vale o primeiro.
  const epBlock = next.blocks.find((x) => x.tipo === 'episodio' && x.episode_id && !x.off);
  if (epBlock && epBlock.episode_id !== issue.episode_id) {
    const { rows: [ep] } = await db.query('SELECT id FROM episodes WHERE id = $1 AND project_id = $2', [epBlock.episode_id, issue.project_id]);
    if (ep) {
      const { rows: [dup] } = await db.query("SELECT id FROM newsletter_issues WHERE episode_id = $1 AND status <> 'cancelada' AND id <> $2", [ep.id, issue.id]);
      if (dup) throw fail('Esse episódio já tem uma edição. Escolha outro episódio, ou abra a edição que existe.');
      next.episode_id = ep.id;
    }
  }
  const changed = hashOf(next) !== hashOf(issue);
  const back = changed && ['aprovada', 'pronta'].includes(issue.status);
  const { rowCount } = await db.query(`UPDATE newsletter_issues SET subject = $2, preheader = $3, blocks = $4, send_on = $5, updated_by = $6, episode_id = $7, updated_at = now()${back ? ", status = 'montagem', approved_by = NULL, approved_at = NULL, content_hash = NULL" : ''}${changed ? ', tested_at = NULL' : ''} WHERE id = $1 AND status IN ('montagem', 'aprovada', 'pronta')`,
    [issue.id, next.subject, next.preheader, JSON.stringify(next.blocks), next.day, userId, next.episode_id]);
  if (!rowCount) throw fail('Esta edição começou a sair (ou foi cancelada) enquanto você editava. Nada foi salvo.');
  return { issue: await get(issue.id), changed, back };
}

// ---------------------------------------------------------------- conferir, aprovar e deixar pronta
// A conferência antes de aprovar. nível: trava (impede aprovar), atencao (avisa), ok, info.
async function checks(issue, built = null) {
  const b = built || await build(issue); const out = []; const blocks = (issue.blocks || []).filter((x) => !x.off);
  const used = [...new Set(blocks.flatMap((x) => [x.post_id, ...(x.post_ids || [])]).filter(Boolean))].map((id) => b.data.posts[id]).filter(Boolean);
  const off = used.filter((p) => !p.live);
  if (!blocks.length) out.push({ level: 'trava', title: 'A edição está vazia', text: 'Acrescente pelo menos um bloco.' });
  if (!issue.subject) out.push({ level: 'trava', title: 'Falta o assunto', text: 'É a primeira coisa que a pessoa lê na caixa de entrada.' });
  else out.push(issue.subject.length > 60 ? { level: 'atencao', title: `Assunto com ${issue.subject.length} caracteres`, text: 'No celular aparecem uns 40. O começo precisa dizer o principal.' } : { level: 'ok', title: `Assunto com ${issue.subject.length} caracteres`, text: 'Cabe na maioria das caixas de entrada.' });
  out.push(issue.preheader ? { level: 'ok', title: 'Texto de prévia preenchido', text: 'É a linha que aparece ao lado do assunto.' } : { level: 'atencao', title: 'Sem texto de prévia', text: 'A caixa de entrada mostraria o começo do e-mail no lugar.' });
  if (off.length) out.push({ level: 'trava', title: off.length === 1 ? 'Uma notícia ainda não está no ar no blog' : `${off.length} notícias ainda não estão no ar no blog`, text: `"${off[0].title}" não foi publicada. O link do e-mail abriria uma página que não existe.`, action: 'tirar-fora', actionLabel: 'Tirar da edição' });
  else if (used.length) out.push({ level: 'ok', title: 'Todas as notícias têm matéria no ar', text: 'Cada "Ler a matéria" abre uma página do blog.' });
  const empty = blocks.filter((x) => b.empty.includes(x.id) && !(off.length && ['destaque', 'resumao', 'colunas'].includes(x.tipo)));
  if (empty.length) out.push({ level: 'atencao', title: empty.length === 1 ? `O bloco "${R.TYPES[empty[0].tipo].name}" está vazio` : `${empty.length} blocos estão vazios`, text: 'Bloco vazio não aparece no e-mail. Preencha ou tire.' });
  const ep = issue.episode_id ? b.data.episodes[issue.episode_id] : null;
  if (ep && !blocks.some((x) => x.tipo === 'episodio')) out.push({ level: 'atencao', title: 'A edição é do episódio, mas não tem o bloco dele', text: 'Acrescente o bloco "Episódio da semana".' });
  if (ep) out.push(ep.aired ? { level: 'ok', title: 'O episódio já foi finalizado', text: 'O botão leva ao vídeo no YouTube.' } : { level: 'info', title: 'O link do episódio entra quando ele for finalizado', text: 'Até lá o botão aponta para o canal. A edição só sai depois que alguém finalizar o episódio com os links.' });
  const bad = b.links.filter((l) => !/^https:\/\//.test(l.url) && !(nl.base() && l.url.startsWith(nl.base()))); // o endereço do próprio blog vale (em desenvolvimento ele é http)
  out.push(bad.length ? { level: 'trava', title: 'Há link sem https', text: `Confira o bloco "${R.TYPES[bad[0].block_type]?.name || bad[0].block_type}".` } : { level: 'ok', title: `${b.links.length} ${b.links.length === 1 ? 'link conferido' : 'links conferidos'}`, text: 'Todos começam com https e vão ser contados.' });
  const kb = Math.ceil(Buffer.byteLength(b.html) / 1024);
  out.push({ level: kb > 90 ? 'atencao' : 'ok', title: `E-mail com ${kb} KB`, text: 'O Gmail corta mensagens acima de uns 100 KB.' });
  out.push(issue.tested_at ? { level: 'ok', title: 'Teste enviado', text: `Em ${fmt.formatDateTime(issue.tested_at)}.` } : { level: 'atencao', title: 'Nenhum teste enviado ainda', text: 'Vale olhar no celular antes de aprovar.', action: 'teste', actionLabel: 'Enviar teste' });
  return out;
}
const blocking = (list) => list.filter((c) => c.level === 'trava');
// `seen` é a marca do conteúdo que estava na tela de quem aprova: se alguém mexeu depois, a aprovação não vale para o texto novo.
async function approve(issue, user, seen = null) {
  if (issue.status !== 'montagem') throw fail('Só dá para aprovar uma edição em montagem.');
  if (seen && seen !== hashOf(issue)) throw fail('A edição mudou depois que você abriu esta página. Confira de novo e aprove.');
  const stop = blocking(await checks(issue));
  if (stop.length) throw fail(`Antes de aprovar: ${stop[0].title.toLowerCase()}.`);
  await db.query("UPDATE newsletter_issues SET status = 'aprovada', approved_by = $2, approved_at = now(), content_hash = $3, updated_at = now() WHERE id = $1 AND status = 'montagem'", [issue.id, user.id, hashOf(issue)]);
  return get(issue.id);
}
const unapprove = (issue) => db.query("UPDATE newsletter_issues SET status = 'montagem', approved_by = NULL, approved_at = NULL, content_hash = NULL, updated_at = now() WHERE id = $1 AND status IN ('aprovada', 'pronta')", [issue.id]);
const audienceSql = (aud, alias = 's') => (aud === 'leem' ? `AND ${nl.READS.replaceAll('s.', `${alias}.`)}` : /^perfil:/.test(String(aud)) && nl.has(nl.PROFILES, aud.slice(7)) ? `AND ${alias}.profile = '${aud.slice(7)}'` : '');
const audienceCount = async (pid, aud) => (await db.query(`SELECT count(*)::int AS n FROM newsletter_subscribers s WHERE s.project_id = $1 AND s.status = 'ativo' ${audienceSql(aud)}`, [pid])).rows[0].n;
// Deixa pronta: a partir daqui ela sai sozinha quando o gatilho acontecer.
async function arm(issue, { trigger, scheduledAt = null, audience = 'todos' }) {
  if (issue.status !== 'aprovada') throw fail('A edição precisa estar aprovada antes de ficar pronta para sair.');
  const t = nl.has(TRIGGERS, trigger) ? trigger : 'episodio'; const aud = nl.has(AUDIENCES, audience) ? audience : 'todos';
  if (t === 'episodio' && !issue.episode_id) throw fail('Esta edição não está ligada a um episódio. Escolha dia e hora, ou agora.');
  let at = null;
  if (t === 'hora') { at = scheduledAt instanceof Date && !Number.isNaN(scheduledAt.getTime()) ? scheduledAt : null; if (!at || at < new Date(Date.now() - 60_000)) throw fail('Escolha um dia e uma hora que ainda não passaram.'); }
  if (!await audienceCount(issue.project_id, aud)) throw fail('Não há assinante ativo nesse público. Nada para enviar.');
  await db.query("UPDATE newsletter_issues SET status = 'pronta', trigger = $2, scheduled_at = $3, audience = $4, late_notified = false, updated_at = now() WHERE id = $1 AND status = 'aprovada'", [issue.id, t, at, aud]);
  return get(issue.id);
}
const disarm = (issue) => db.query("UPDATE newsletter_issues SET status = 'aprovada', updated_at = now() WHERE id = $1 AND status = 'pronta'", [issue.id]);
const cancel = (issue) => db.query("UPDATE newsletter_issues SET status = 'cancelada', updated_at = now() WHERE id = $1 AND status IN ('montagem', 'aprovada', 'pronta', 'pausada')", [issue.id]);
const remove = (issue) => db.query("DELETE FROM newsletter_issues WHERE id = $1 AND status IN ('montagem', 'cancelada') AND started_at IS NULL", [issue.id]);
async function freeSlug(issue) {
  const base = issue.day || today();
  for (let n = 1; n < 30; n += 1) { const slug = n === 1 ? base : `${base}-${n}`; const { rows: [x] } = await db.query('SELECT 1 FROM newsletter_issues WHERE project_id = $1 AND slug = $2 AND id <> $3', [issue.project_id, slug, issue.id]); if (!x) return slug; }
  return `${base}-${issue.id}`;
}

// ---------------------------------------------------------------- sugestões da IA
const SCHEMA = { type: 'OBJECT', properties: { opcoes: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['opcoes'] };
const ASK = {
  assunto: ['o assunto do e-mail', 'Até 55 caracteres, sem ponto final, sem "newsletter" nem "edição". Diga o que a pessoa ganha abrindo: o nome do convidado ou o fato principal da semana.', 70],
  previa: ['o texto de prévia que aparece ao lado do assunto', 'De 60 a 100 caracteres. Completa o assunto com um segundo fato da edição, sem repetir as mesmas palavras.', 130],
  abertura: ['a abertura da edição, logo depois de "Bom dia."', 'Duas ou três frases curtas (até 280 caracteres) que resumem o que há na edição, do episódio às notícias. Sem cumprimento, sem "nesta edição".', 400],
  porque: ['o texto "por que assistir" do episódio', 'Duas frases (até 240 caracteres) dizendo o que a pessoa leva da conversa, com um detalhe concreto do convidado. Sem "imperdível", sem promessa vaga.', 360],
};
async function suggest(issue, field) {
  const ai = require('./ai'); const spec = ASK[field];
  if (!spec) return { error: 'Campo desconhecido.', status: 400 };
  const off = await ai.whyOff('sugerir_texto'); if (off) return { error: off, status: 503 };
  const data = await catalog(issue); const ep = data.episodes[issue.episode_id];
  let brief = null;
  if (ep) ({ rows: [brief] } = await db.query('SELECT guest_brief FROM episode_metadata WHERE episode_id = $1', [ep.id]));
  const posts = [...new Set((issue.blocks || []).flatMap((b) => [b.post_id, ...(b.post_ids || [])]).filter(Boolean))].map((id) => data.posts[id]).filter(Boolean);
  const text = [
    'Você escreve para a newsletter semanal do pulso.news, do Podcast Pulso: notícias da saúde para médicos, outros profissionais e gestores. Tom direto, de quem conversa com um colega. Sem exclamação, sem urgência falsa, sem superlativo, sem emoji.',
    `Escreva ${spec[0]}. ${spec[1]}`,
    ep ? `Episódio da semana: "${ep.title}", com ${ep.guest || 'o convidado'}.${brief?.guest_brief?.quem ? ` Quem é: ${brief.guest_brief.quem}.` : ''}${brief?.guest_brief?.promessa ? ` O que o episódio entrega: ${brief.guest_brief.promessa}` : ''}` : 'Esta edição não tem episódio.',
    posts.length ? `Notícias da edição:\n${posts.map((p) => `- ${p.title}: ${p.deck}`).join('\n')}` : '',
    'Use só fatos que estão acima. Devolva 3 opções bem diferentes entre si em "opcoes".',
  ].filter(Boolean).join('\n\n');
  try {
    const { data: out } = await ai.generateJson({ feature: 'sugerir_texto', parts: [{ text }], schema: SCHEMA, temperature: 0.8, timeoutMs: 45_000, attempts: 2 });
    const opcoes = [...new Set((out?.opcoes || []).map((o) => String(o || '').replace(/\s+/g, ' ').replace(/^["“]|["”]$/g, '').trim()).filter((o) => o && o.length <= spec[2] && !/!{1,}|https?:/.test(o)))].slice(0, 3);
    return opcoes.length ? { opcoes } : { error: 'A IA não trouxe uma opção boa. Tente de novo.', status: 502 };
  } catch (err) { console.error('[newsletter] sugestão:', err.message); return { error: ai.friendlyError(err), status: 502 }; }
}

// ---------------------------------------------------------------- rotina: montar a edição da semana e avisar
// No dia e na hora combinados (quinta, 14h), se há episódio com estreia nos próximos dias e ele ainda não tem edição, monta e avisa.
async function autoTick(now = new Date()) {
  const project = blog.project(); if (!project) return null;
  const cfg = await nl.config(project.id);
  const local = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
  if (local.getDay() !== cfg.assemble_dow || `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}` < cfg.assemble_time) return null;
  const ep = await nextEpisode(project.id, today(now)); if (!ep) return null;
  // Uma vez por episódio: se alguém apagou ou cancelou a edição que o sistema montou, ele não monta outra a cada volta da rotina.
  const settings = require('./settings'); const MARK = 'newsletter_montada';
  if (await settings.getFor(MARK, project.id) === String(ep.id)) return null;
  const issue = await create({ projectId: project.id, template: 'semana', episodeId: ep.id }).catch((err) => { if (!err.expose) throw err; return null; });
  await settings.setFor(MARK, project.id, String(ep.id)); // erro inesperado não chega aqui: a rotina tenta de novo na próxima volta
  if (!issue) return null;
  const { can } = require('../permissions'); const { rows } = await db.query('SELECT id, role FROM users WHERE active');
  await require('./notify').notify({ type: 'newsletter', users: rows.filter((u) => can(u, 'newsletter.write', project.id)).map((u) => u.id), projectId: project.id, title: `A ${titleOf(issue).toLowerCase()} está montada`,
    body: `Com o ${ep.number ? `episódio ${ep.number}` : 'episódio'}${ep.guest ? `, de ${ep.guest}` : ''}. Revise, mande um teste e aprove: ela sai quando o episódio for finalizado.`, url: `/blog/newsletter/${issue.id}`, dedupe: `newsletter-montada-${issue.id}` });
  return issue;
}

// ---------------------------------------------------------------- números de uma edição
const OPEN_REAL = '(d.opened_at IS NOT NULL AND d.open_auto IS NOT TRUE)';
async function stats(issueId) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE d.status = 'fila')::int AS queued, count(*) FILTER (WHERE d.status = 'enviando')::int AS sending,
            count(*) FILTER (WHERE d.status IN ('aceito', 'entregue', 'devolvido', 'reclamou'))::int AS sent, count(*) FILTER (WHERE d.status = 'devolvido')::int AS bounced, count(*) FILTER (WHERE d.status = 'reclamou')::int AS complained,
            count(*) FILTER (WHERE d.status IN ('erro', 'incerto'))::int AS failed, count(*) FILTER (WHERE d.status = 'erro' AND d.error IS DISTINCT FROM $2)::int AS errors, count(*) FILTER (WHERE d.status = 'incerto')::int AS unsure,
            count(*) FILTER (WHERE d.status NOT IN ('fila', 'enviando') AND d.error IS DISTINCT FROM $2)::int AS tried, count(*) FILTER (WHERE d.opened_at IS NOT NULL)::int AS opened, count(*) FILTER (WHERE ${OPEN_REAL})::int AS opened_real,
            count(*) FILTER (WHERE d.clicked_at IS NOT NULL)::int AS clicked, count(*) FILTER (WHERE d.poll = 'sim')::int AS poll_yes, count(*) FILTER (WHERE d.poll = 'nao')::int AS poll_no,
            (SELECT count(*)::int FROM newsletter_events e WHERE e.issue_id = $1 AND e.type = 'unsub') AS unsub
       FROM newsletter_sends d WHERE d.issue_id = $1`, [issueId, GONE]);
  const delivered = r.sent - r.bounced; const pct = (a, b, digits = 0) => (b ? Number(((a / b) * 100).toFixed(digits)) : null);
  return { ...r, delivered, delivered_rate: pct(delivered, r.sent, 1), open_rate: pct(r.opened, delivered), open_real_rate: pct(r.opened_real, delivered), click_rate: pct(r.clicked, delivered, 1), click_open_rate: pct(r.clicked, r.opened),
    unsub_rate: pct(r.unsub, delivered, 1), bounce_rate: pct(r.bounced, r.sent, 1), complaint_rate: pct(r.complained, r.sent, 2), done: r.total ? Math.round(((r.total - r.queued - r.sending) / r.total) * 100) : 0 };
}
// A média das edições enviadas antes desta (até 4), para comparar.
async function average(issue) {
  const { rows } = await db.query("SELECT id FROM newsletter_issues WHERE project_id = $1 AND status = 'enviada' AND id <> $2 AND sent_at < coalesce($3, now()) ORDER BY sent_at DESC LIMIT 4", [issue.project_id, issue.id, issue.sent_at]);
  if (!rows.length) return null;
  const all = await Promise.all(rows.map((r) => stats(r.id))); const avg = (k) => { const v = all.map((s) => s[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  return { n: rows.length, open_rate: avg('open_rate'), click_rate: avg('click_rate'), click_open_rate: avg('click_open_rate') };
}
const blockClicks = async (issueId) => (await db.query(
  `SELECT l.block_id, l.block_type, sum(l.clicks)::int AS clicks, sum(l.people)::int AS people FROM newsletter_links l WHERE l.issue_id = $1 GROUP BY l.block_id, l.block_type HAVING sum(l.clicks) > 0 ORDER BY clicks DESC`, [issueId])).rows
  .map((r) => ({ ...r, name: R.TYPES[r.block_type]?.name || r.block_type }));
const linkClicks = async (issueId) => (await db.query('SELECT label, url, block_type, clicks, people FROM newsletter_links WHERE issue_id = $1 AND clicks > 0 ORDER BY clicks DESC, n LIMIT 30', [issueId])).rows;
// Aberturas de gente (sem as automáticas) a cada 4 horas, nas primeiras 48.
async function hours(issue) {
  if (!issue.started_at) return [];
  const { rows } = await db.query(`SELECT floor(extract(epoch FROM (d.opened_at - $2::timestamptz)) / 14400)::int AS slot, count(*)::int AS n FROM newsletter_sends d WHERE d.issue_id = $1 AND ${OPEN_REAL} AND d.opened_at >= $2 AND d.opened_at < $2::timestamptz + interval '48 hours' GROUP BY 1`, [issue.id, issue.started_at]);
  return Array.from({ length: 12 }, (_, i) => rows.find((r) => r.slot === i)?.n || 0);
}
const PROVIDER = `CASE WHEN dom IN ('gmail.com', 'googlemail.com') THEN 'Gmail' WHEN dom ~ '^(outlook|hotmail|live|msn)\\.' THEN 'Outlook e Hotmail' WHEN dom IN ('icloud.com', 'me.com', 'mac.com') THEN 'iCloud' WHEN dom ~ '^(yahoo|ymail)\\.' THEN 'Yahoo' ELSE 'Corporativo e outros' END`;
const providers = async (issueId) => (await db.query(
  `SELECT ${PROVIDER} AS name, count(*)::int AS sent, count(*) FILTER (WHERE status = 'devolvido')::int AS bounced, count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened, count(*) FILTER (WHERE clicked_at IS NOT NULL)::int AS clicked
     FROM (SELECT d.*, split_part(lower(s.email), '@', 2) AS dom FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE d.issue_id = $1 AND d.status IN ('aceito', 'entregue', 'devolvido', 'reclamou')) x GROUP BY 1 ORDER BY sent DESC`, [issueId])).rows
  .map((r) => { const ok = r.sent - r.bounced; return { ...r, delivered_rate: r.sent ? ((ok / r.sent) * 100).toFixed(1).replace('.', ',') : null, open_rate: ok ? Math.round((r.opened / ok) * 100) : null, click_rate: ok ? Math.round((r.clicked / ok) * 100) : null }; });
const exits = async (issueId) => (await db.query(
  `SELECT coalesce(s.unsub_reason, '') AS reason, count(*)::int AS n FROM newsletter_events e JOIN newsletter_sends d ON d.id = e.send_id JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE e.issue_id = $1 AND e.type = 'unsub' GROUP BY 1 ORDER BY n DESC`, [issueId])).rows
  .map((r) => ({ label: nl.REASONS[r.reason] || 'Não disse o motivo', n: r.n }));
// Frases que o sistema monta a partir dos números (sem IA).
function insights({ s, avg, blocks, prov }) {
  const out = []; const total = blocks.reduce((a, b) => a + b.clicks, 0);
  const ep = blocks.find((b) => b.block_type === 'episodio');
  if (ep && total) out.push(`O episódio levou ${ep.clicks} ${ep.clicks === 1 ? 'clique' : 'cliques'}, ${Math.round((ep.clicks / total) * 100)}% de todos os cliques.`);
  if (blocks[0] && blocks[0].block_type !== 'episodio') out.push(`O bloco mais clicado foi "${blocks[0].name}".`);
  if (avg && s.click_rate != null && avg.click_rate != null) { const d = s.click_rate - avg.click_rate; if (Math.abs(d) >= 1) out.push(`Clicaram ${String(Math.abs(d).toFixed(1)).replace('.', ',')} ${d > 0 ? 'pontos acima' : 'pontos abaixo'} da média das últimas ${avg.n}.`); }
  const withRate = prov.filter((p) => p.sent >= 20 && p.open_rate != null); const g = withRate.find((p) => p.name === 'Gmail');
  for (const p of withRate) if (g && p.name !== 'Gmail' && p.name !== 'iCloud' && g.open_rate - p.open_rate >= 10) out.push(`No ${p.name} a abertura ficou ${g.open_rate - p.open_rate} pontos abaixo do Gmail. Vale conferir se está caindo em Lixo eletrônico.`);
  if (s.poll_yes + s.poll_no > 0) out.push(`${s.poll_yes + s.poll_no} ${s.poll_yes + s.poll_no === 1 ? 'pessoa respondeu' : 'pessoas responderam'} à pergunta do fim: ${s.poll_yes} gostaram.`);
  if (s.bounce_rate != null && s.bounce_rate >= 2) out.push(`${String(s.bounce_rate).replace('.', ',')}% dos e-mails voltaram. Endereço que não existe sai da lista sozinho.`);
  return out;
}

module.exports = {
  TEMPLATES, STATUS, TRIGGERS, AUDIENCES, LOCKED, GONE, today, dateLabel, shortDay, get, list, titleOf, catalog, build, preview, publicHtml, nextEpisode, create, save, hashOf, checks, blocking, approve, unapprove,
  audienceSql, audienceCount, arm, disarm, cancel, remove, freeSlug, suggest, autoTick, stats, average, blockClicks, linkClicks, hours, providers, exits, insights, liveOnly,
};
