// Automação de comentário → direct ligada à publicação. Ao publicar (um corte, um post ou vários de uma vez), a pessoa liga
// "quem comentar a palavra recebe o link no direct". Cada publicação ganha uma regra (social_rules, escopo 'publicacao').
// O comentário chega pela Outstand (webhook comment.received, assinado), entra em social_inbox (um por comentário: o aviso pode
// repetir) e o trabalho 'comentario_recebido' confere a palavra e responde no direct de quem comentou (Instagram "private reply":
// uma por comentário, até 7 dias depois dele). A mensagem é montada na hora do envio: o link do episódio entra assim que existir.
const crypto = require('crypto');
const db = require('../db/pool');
const config = require('../config');
const settings = require('./settings');
const jobs = require('./jobs');
const fmt = require('../utils/format');

const LINKS_KEY = 'social_links';
const SECRET_KEY = 'outstand_webhook_secret';
const STATUS_KEY = 'outstand_inbox';
const DAYS = [7, 30, 90];
const KEYWORD_MAX = 30;
const MESSAGE_MAX = 1000;
const PLACEHOLDERS = ['convidado', 'episodio', 'canal', 'comunidade', 'spotify', 'newsletter', 'promessa', 'estreia'];
// A primeira frase entrega o que foi prometido (o Instagram só deixa UMA mensagem por comentário); {promessa} é o que o episódio
// inteiro entrega, tirado do dossiê do convidado: sem dossiê, a linha não vai.
const DEFAULT_MESSAGE = 'Oi! Aqui está a conversa completa com {convidado}: {episodio}\nNo episódio: {promessa}.\n\nE vem para a nossa comunidade no WhatsApp: {comunidade}';
// Até a estreia, o episódio ainda não tem link: vai este texto, com o dia da estreia e a comunidade. O que manda é o momento do
// COMENTÁRIO, não o da publicação: no dia em que o episódio vai ao ar, a mesma automação passa a mandar a mensagem com o link.
const DEFAULT_BEFORE = 'Oi! Já anotei aqui o seu @ para te mandar o link da conversa completa com {convidado} assim que o episódio for publicado.\nVai ao ar {estreia}.\n\nÉ na nossa comunidade no WhatsApp que o episódio é avisado em primeira mão, além de sorteios e convites para participar de gravações exclusivas, presencialmente: {comunidade}';
const PREMIERE_TIME = '09:00'; // horário da estreia, trocável em Social > Automações
const TITLES = /^(dra?\.?|prof\.?|profa\.?|sr\.?|sra\.?)$/i;

// Projeto de uma publicação (corte, senão episódio, senão a própria publicação: o carrossel de notícia).
const PUB_PID = `coalesce((SELECT project_id FROM episode_clips WHERE id = p.clip_id), (SELECT project_id FROM episodes WHERE id = p.episode_id), p.project_id)`;
const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// ---------------------------------------------------------------- links que a automação manda
// Os links são de cada projeto (canal, comunidade e Spotify dele); o projeto padrão usa a chave de sempre.
const timeOk = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')) ? String(t) : '');
async function links(projectId = null) {
  const v = parseJson(await settings.getFor(LINKS_KEY, projectId), {});
  const blogBase = require('./blog').base(); // sem link cadastrado, {newsletter} é a página de assinatura do blog, marcada como vinda do NEWS
  return { youtube_channel: v.youtube_channel || '', whatsapp_community: v.whatsapp_community || '', spotify_show: v.spotify_show || '', newsletter: v.newsletter || (blogBase ? `${blogBase}/newsletter?o=news` : ''), premiere_time: timeOk(v.premiere_time) || PREMIERE_TIME };
}
const httpsOrEmpty = (s) => { const t = String(s || '').trim().slice(0, 500); return /^https:\/\/\S+$/i.test(t) ? t : ''; };
async function setLinks(body, { projectId = null } = {}) {
  const v = { youtube_channel: httpsOrEmpty(body.youtube_channel), whatsapp_community: httpsOrEmpty(body.whatsapp_community), spotify_show: httpsOrEmpty(body.spotify_show), newsletter: httpsOrEmpty(body.newsletter), premiere_time: timeOk(body.premiere_time) || PREMIERE_TIME };
  const bad = ['youtube_channel', 'whatsapp_community', 'spotify_show', 'newsletter'].filter((k) => String(body[k] || '').trim() && !v[k]);
  if (bad.length) return { error: 'Use endereços completos, começando com https://.' };
  await settings.setFor(LINKS_KEY, projectId, JSON.stringify(v));
  return { links: v };
}

// ---------------------------------------------------------------- estreia do episódio
// "hoje, às 9h" · "amanhã, às 9h" · "nesta sexta, às 9h" (até 6 dias) · "na sexta, 8 de janeiro, às 9h". Dia no horário de Brasília.
const WEEKDAY = ['neste domingo', 'nesta segunda', 'nesta terça', 'nesta quarta', 'nesta quinta', 'nesta sexta', 'neste sábado'];
const MONTH = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dayInBrazil = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
function premiereText(day, time = PREMIERE_TIME, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return '';
  const d = new Date(`${day}T12:00:00Z`); const left = Math.round((d - new Date(`${dayInBrazil(now)}T12:00:00Z`)) / 86400_000);
  if (left < 0) return '';
  const [h, m] = time.split(':').map(Number); const hour = `às ${h}h${m ? String(m).padStart(2, '0') : ''}`; const week = WEEKDAY[d.getUTCDay()];
  const when = left === 0 ? 'hoje' : left === 1 ? 'amanhã' : left < 7 ? week : `${week.replace(/^nest/, 'n').replace(/^ne /, 'no ')}, ${d.getUTCDate()} de ${MONTH[d.getUTCMonth()]}`;
  return `${when}, ${hour}`;
}
// O episódio já foi ao ar? Publicado no sistema, ou passou do dia e da hora da estreia (mesmo que ninguém tenha registrado ainda).
// Link do YouTube preenchido antes da hora não conta: é o vídeo agendado, que ainda não abre para ninguém.
function premiereState(ep, time = PREMIERE_TIME, now = new Date()) {
  if (!ep) return null;
  if (ep.status === 'publicado') return { aired: true, text: '' };
  const aired = Boolean(ep.day) && now >= new Date(`${ep.day}T${time}:00-03:00`);
  return { aired, text: aired ? '' : premiereText(ep.day, time, now) };
}
// Dos episódios pedidos, os que ainda não foram ao ar: { id: 'nesta sexta, às 9h' } ('' = sem data de veiculação).
async function upcoming(episodeIds, now = new Date()) {
  const ids = [...new Set(episodeIds.filter(Boolean).map(Number))]; const out = {}; const times = new Map();
  if (!ids.length) return out;
  const { rows } = await db.query("SELECT id, status, project_id, to_char(aired_on, 'YYYY-MM-DD') AS day FROM episodes WHERE id = ANY($1::int[]) AND status <> 'publicado'", [ids]);
  for (const e of rows) {
    if (!times.has(e.project_id)) times.set(e.project_id, (await links(e.project_id)).premiere_time);
    const st = premiereState(e, times.get(e.project_id), now); if (!st.aired) out[e.id] = st.text;
  }
  return out;
}

// ---------------------------------------------------------------- palavra, chamada e mensagem
// "Dra. Tamiris Mariano" -> "TAMIRIS"; "Guto Galamba e Fillipe Holzer" -> "GUTO".
const cleanKeyword = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase().slice(0, KEYWORD_MAX);
function keywordFor(name) {
  const words = String(name || '').trim().split(/\s+/).filter((w) => w && !TITLES.test(w));
  return cleanKeyword(words[0] || '') || 'EPISODIO';
}
// Outros gatilhos: "link, quero ver" -> ['LINK', 'QUERO VER']. Frase vale; pontuação sai.
const TRIGGERS_MAX = 15;
const cleanTriggers = (s) => [...new Set((Array.isArray(s) ? s : String(s || '').split(/[,;\n]/)).map((k) => String(k).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, KEYWORD_MAX)).filter((k) => k.length > 1))].slice(0, TRIGGERS_MAX);
// Grafias que as pessoas digitam no lugar do nome do convidado (ELAINNE -> ELAINE): quem erra uma letra também recebe. Acento e
// maiúscula a comparação já ignora.
const SPELL = {
  ELAINNE: ['ELAYNE', 'ELANE', 'ELIANE'], ELAINE: ['ELAYNE', 'ELANE', 'ELIANE'], FILIPPE: ['FELIPE'], FILIPE: ['FELIPE'], FELIPE: ['FILIPE'], FILLIPE: ['FELIPE'], KATHARINA: ['CATARINA'], CATARINA: ['KATARINA'], RACHEL: ['RAQUEL'], RAQUEL: ['RACHEL'],
  TAMIRIS: ['TAMIRES', 'THAMIRES', 'THAMIRIS'], LUISA: ['LUIZA'], LUIZA: ['LUISA'], LUIS: ['LUIZ'], LUIZ: ['LUIS'], ELISA: ['ELIZA'], JANISA: ['JANIZA', 'JANISSA'], MATEUS: ['MATHEUS'], RAFAEL: ['RAPHAEL'], CAROL: ['KAROL'], TIAGO: ['THIAGO'], VALESKA: ['WALESKA'],
  SOUSA: ['SOUZA'], CRISTINA: ['CHRISTINA'], VITOR: ['VICTOR'], VICTOR: ['VITOR'], MARIANA: ['MARIANNA'], ISABELA: ['IZABELA', 'ISABELLA'],
};
function spellings(word) {
  const base = String(word || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (!/^[A-Z]{3,}$/.test(base)) return [];
  const simple = [(w) => w.replace(/([A-Z])\1/g, '$1'), (w) => w.replace(/PH/g, 'F'), (w) => w.replace(/TH/g, 'T'), (w) => w.replace(/Y/g, 'I'), (w) => w.replace(/W/g, 'V'), (w) => w.replace(/K(?=[EI])/g, 'QU').replace(/K/g, 'C')];
  const out = simple.map((f) => f(base)); const all = simple.slice(0, 4).reduce((w, f) => f(w), base);
  return [...new Set([all, ...out, ...(SPELL[base] || []), ...(SPELL[all] || [])])].filter((w) => w.length > 2 && !w.includes(base)).slice(0, 5);
}
// Respostas públicas: uma por linha, sem repetir, até 10.
const REPLIES_MAX = 10;
const cleanReplies = (s) => {
  const seen = new Set();
  return (Array.isArray(s) ? s : String(s || '').split('\n')).map((l) => fmt.clean(l, 300)).filter((l) => { const k = String(l || '').toLowerCase(); return l && !seen.has(k) && seen.add(k); }).slice(0, REPLIES_MAX);
};
// A resposta deste comentário: alterna entre as variações, na ordem, para a mesma nunca sair duas vezes seguidas.
async function pickReply(rule) {
  const list = (rule.reply_texts || []).length ? rule.reply_texts : [rule.reply_text].filter(Boolean);
  if (list.length < 2) return list[0] || null;
  const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM social_events WHERE rule_id = $1 AND status <> 'ignorado'", [rule.id]); // já conta o comentário de agora
  return list[Math.max(0, n - 1) % list.length];
}
const ACTIONS = ['dm', 'ambos', 'resposta'];
// `reason`: o que a pessoa recebe, dito com o assunto do corte ("o episódio em que ele conta como saiu dos plantões").
const DIRECT_DEFAULT = 'o link do episódio completo';
const cleanReason = (r) => String(r || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').slice(0, 110);
const ctaFor = (keyword, reason = '') => `Comente ${keyword} e receba no direct ${cleanReason(reason) || DIRECT_DEFAULT}.`;
const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// A chamada do Instagram precisa pedir a palavra certa: se não pede, vira a chamada da automação.
const withKeyword = (cta, keyword, reason = '') => (cta && fold(cta).includes(fold(keyword)) ? cta : ctaFor(keyword, reason));

// Lê o bloco "Automação no Instagram" do formulário de publicar. keyword vazia = nome do convidado de cada corte (em massa).
function readForm(body) {
  if (!body || String(body.auto_on || '') !== '1') return null;
  const message = String(body.auto_mensagem || '').replace(/\r/g, '').trim().slice(0, MESSAGE_MAX) || DEFAULT_MESSAGE;
  const before = String(body.auto_antes || '').replace(/\r/g, '').trim().slice(0, MESSAGE_MAX) || DEFAULT_BEFORE;
  const replies = cleanReplies(body.auto_respostas ?? body.auto_resposta);
  let action = ACTIONS.includes(body.auto_acao) ? body.auto_acao : replies.length ? 'ambos' : 'dm';
  if (action === 'ambos' && !replies.length) action = 'dm'; // sem texto, não há o que responder no comentário
  return {
    keyword: cleanKeyword(body.auto_palavra), triggers: cleanTriggers(body.auto_gatilhos), action, message, before, replies: action === 'dm' ? [] : replies,
    days: DAYS.includes(Number(body.auto_dias)) ? Number(body.auto_dias) : 30,
  };
}

// Troca {convidado}, {episodio}, {canal}, {comunidade} e {spotify}. Linha com link que não existe some (ex.: sem comunidade
// cadastrada). Antes da estreia, {episodio} vai como o link do canal.
function render(template, { episode = null, guest = null, linkSet = {}, brief = null, premiere = null } = {}) {
  const values = {
    convidado: guest?.name || 'o convidado', episodio: episode?.youtube_url || linkSet.youtube_channel || '',
    canal: linkSet.youtube_channel || '', comunidade: linkSet.whatsapp_community || '', spotify: episode?.spotify_url || linkSet.spotify_show || '', newsletter: linkSet.newsletter || '', estreia: premiere?.text || '', promessa: String(brief?.promessa || '').trim().replace(/[.!]+$/, ''),
  };
  // a tela mostra os marcadores em caixa alta: {ESTREIA} vale o mesmo que {estreia}
  const lines = String(template || '').replace(/\{\w+\}/g, (m) => m.toLowerCase()).split('\n').filter((line) => !PLACEHOLDERS.some((k) => line.includes(`{${k}}`) && !values[k]));
  return lines.join('\n').replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m)).replace(/\.{2,}(\s|$)/g, '.$1').replace(/\n{3,}/g, '\n\n').trim().slice(0, MESSAGE_MAX);
}

// Valores iniciais do bloco no formulário de um corte (palavra = nome do convidado) e o que falta configurar.
// episodeId: o episódio do corte (página do corte). episodeIds: os dos itens que dá para escolher (Novo post).
async function formDefaults({ guest = null, reason = '', episodeId = null, episodeIds = null } = {}) {
  const [linkSet, status] = await Promise.all([links(), state()]);
  const keyword = guest ? keywordFor(guest.name) : '';
  return { keyword, spellings: spellings(keyword), triggers: [], action: 'dm', replies: [], message: DEFAULT_MESSAGE, before: DEFAULT_BEFORE, premieres: episodeId || episodeIds ? await upcoming(episodeIds || [episodeId]) : null, episodeId, days: 30, linkSet, reason: cleanReason(reason) || DIRECT_DEFAULT, ready: Boolean(status.secret), heard: Boolean(status.last_event_at) };
}

// Os valores de um bloco já preenchido (agenda em massa, escolhas da semana), por cima dos iniciais.
const formValues = (defaults, auto) => (auto ? { ...defaults, on: true, ...auto } : defaults);

// Palavra padrão do que vai ser publicado: o primeiro nome do convidado do episódio do corte (ou das imagens).
async function keywordForTarget({ clipId = null, coverIds = [] } = {}) {
  const { rows: [g] } = clipId
    ? await db.query('SELECT g.name FROM episode_clips c JOIN episodes e ON e.id = c.episode_id JOIN guests g ON g.id = e.guest_id WHERE c.id = $1', [clipId])
    : coverIds.length ? await db.query('SELECT g.name FROM episode_covers cv JOIN episodes e ON e.id = cv.episode_id JOIN guests g ON g.id = e.guest_id WHERE cv.id = ANY($1) LIMIT 1', [coverIds]) : { rows: [] };
  return keywordFor(g?.name);
}

// Prepara a publicação com automação: a palavra (a escolhida ou a do convidado) e a chamada do Instagram pedindo essa palavra.
async function prepare(auto, { platforms, ctas = null, clipId = null, coverIds = [], guestName = null, reason = null } = {}) {
  if (!auto || !platforms.includes('instagram')) return { keyword: null, keywords: [], ctas };
  if (auto.action === 'resposta' && !auto.replies?.length) throw new Error('Escreva ao menos uma resposta para o comentário, ou escolha mandar o direct.');
  if (reason === null && clipId) reason = (await db.query("SELECT ctas->>'direct' AS r FROM episode_clips WHERE id = $1", [clipId])).rows[0]?.r || '';
  const guestWord = guestName ? keywordFor(guestName) : await keywordForTarget({ clipId, coverIds });
  const keyword = auto.keyword || guestWord;
  // as grafias parecidas só entram quando a palavra é o nome do convidado
  const keywords = [...new Set([keyword, ...(keyword === guestWord ? spellings(keyword) : []), ...(auto.triggers || [])])];
  if (auto.action === 'resposta') return { keyword, keywords, ctas }; // sem direct, a chamada do post fica como está
  return { keyword, keywords, ctas: { ...(ctas || {}), instagram: withKeyword(ctas?.instagram, keyword, reason || '') } };
}

// O episódio da publicação: o dela, senão o do corte ou o das imagens.
async function episodeOf(pub) {
  if (pub.episode_id) return pub.episode_id;
  const { rows: [r] } = await db.query('SELECT coalesce((SELECT episode_id FROM episode_clips WHERE id = $1), (SELECT episode_id FROM episode_covers WHERE id = $2)) AS id', [pub.clip_id || null, (pub.cover_ids || [])[0] || null]);
  return r?.id || null;
}

// Cria a regra da publicação (só quando o Instagram está entre as redes). Publicação repetida (clique duplo) não ganha outra.
async function attach(pub, auto, { keyword, keywords = null, userId = null } = {}) {
  if (!auto || !pub || !(pub.platforms || []).includes('instagram')) return null;
  const { rows: [exists] } = await db.query('SELECT id FROM social_rules WHERE publication_id = $1', [pub.id]);
  if (exists) return exists;
  const kw = cleanKeyword(keyword || auto.keyword) || 'EPISODIO';
  const start = pub.scheduled_at ? new Date(pub.scheduled_at) : new Date();
  const until = new Date(Math.max(start.getTime(), Date.now()) + auto.days * 86400_000);
  const { rows: [rule] } = await db.query(
    `INSERT INTO social_rules (name, trigger, platform, scope, publication_id, keywords, action, message, reply_text, active, active_since, provider, expires_at, created_by, message_before, reply_texts)
     VALUES ($1, 'comentario', 'instagram', 'publicacao', $2, $3, $4, $5, $6, true, now(), 'outstand', $7, $8, $9, $10) RETURNING *`,
    [`Comentou ${kw} · ${fmt.clean(pub.title, 80) || 'publicação'}`, pub.id, keywords?.length ? keywords : [kw, ...(auto.triggers || [])], auto.action || 'dm', auto.message, auto.replies?.[0] || null, until, userId, Object.keys(await upcoming([await episodeOf(pub)])).length ? auto.before || DEFAULT_BEFORE : null, auto.replies || []]);
  return rule;
}

// ---------------------------------------------------------------- webhook da Outstand
async function state() {
  const [secret, raw] = await Promise.all([settings.get(SECRET_KEY), settings.get(STATUS_KEY)]);
  return { secret: secret || '', ...parseJson(raw, {}) };
}
async function note(fields) {
  const cur = parseJson(await settings.get(STATUS_KEY), {});
  await settings.set(STATUS_KEY, JSON.stringify({ ...cur, ...fields }));
}
async function newSecret() {
  const s = `whsec_${crypto.randomBytes(24).toString('hex')}`;
  await settings.set(SECRET_KEY, s);
  return s;
}

// Assinatura: "sha256=" + HMAC-SHA256 (hex) do corpo exato que chegou, com o segredo cadastrado no aviso da Outstand.
function signatureOk(raw, header, secret) {
  if (!secret || !header) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  const a = Buffer.from(String(header)); const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Recebe o aviso. Responde rápido (a Outstand espera até 30 s e repete): guarda o comentário e enfileira a resposta.
async function receive(raw, signature) {
  const secret = await settings.get(SECRET_KEY);
  if (!signatureOk(raw, signature, secret)) return { status: 401, body: { ok: false } };
  const body = parseJson(raw.toString('utf8'), null);
  if (!body || typeof body !== 'object') return { status: 400, body: { ok: false } };
  const d = { ...(body.data || {}) };
  if (d.network) d.network = require('./outstand').netOf(d.network); // tiktok-business é o TikTok do painel
  const now = new Date().toISOString();
  await note({ last_event_at: now, last_event: String(body.event || ''), ...(body.event === 'test' ? { last_test_at: now } : {}) });
  if (body.event === 'message.received' && d.messageId && d.conversationId) { // mensagem no direct (automação "mandou a palavra")
    const { rows: [msg] } = await db.query(
      `INSERT INTO social_inbox (provider, event, network, conversation_id, message_id, author_id, author_username, text, payload)
       VALUES ('outstand', $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (provider, message_id) WHERE message_id IS NOT NULL DO NOTHING RETURNING id`,
      [body.event, d.network || 'instagram', String(d.conversationId), String(d.messageId), d.senderId != null ? String(d.senderId) : null,
        d.sender?.username || d.sender?.name || null, String(d.content || '').slice(0, 2000), JSON.stringify(body)]);
    if (msg) await jobs.enqueue('direct_recebido', { refId: Number(msg.id), maxAttempts: 3 });
    return { status: 200, body: { ok: true } };
  }
  if (body.event !== 'comment.received' || !d.commentId) return { status: 200, body: { ok: true } };
  const { rows: [row] } = await db.query(
    `INSERT INTO social_inbox (provider, event, network, account_id, post_ref, platform_post_id, comment_id, parent_comment_id, author_id, author_username, text, payload)
     VALUES ('outstand', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (provider, account_id, comment_id) WHERE comment_id IS NOT NULL DO NOTHING RETURNING id`,
    [body.event, d.network || null, d.accountId != null ? String(d.accountId) : null, d.postId || null, d.platformPostId || null, String(d.commentId),
      d.parentCommentId || null, d.authorId != null ? String(d.authorId) : null, d.authorUsername || null, String(d.text || '').slice(0, 2000), JSON.stringify(body)]);
  if (row) await jobs.enqueue('comentario_recebido', { refId: Number(row.id), maxAttempts: 3 });
  // respostas por IA: lê o post daqui a pouco e faz a triagem (services/commentReplies.js)
  if (row) await require('./commentReplies').fromWebhook({ network: d.network || null, post_ref: d.postId || null, platform_post_id: d.platformPostId || null, comment_id: d.commentId, parent_comment_id: d.parentCommentId || null, author_username: d.authorUsername || null, author_id: d.authorId != null ? String(d.authorId) : null, text: d.text || '' }).catch((err) => console.error('[respostas-ia] aviso:', err.message));
  return { status: 200, body: { ok: true } };
}

// Erro da Outstand/Instagram -> frase para a tela.
function friendly(err) {
  const m = String(err?.message || err);
  if (/\(409\)/.test(m)) return 'Esse comentário já tinha recebido uma resposta no direct.';
  if (/\(422\)/.test(m)) return 'Passou do prazo: o Instagram só deixa responder no direct até 7 dias depois do comentário.';
  if (/\(40[13]\)/.test(m)) return 'O Instagram não deu acesso às mensagens: reconecte o Instagram em Integrações (com acesso às mensagens).';
  if (/\(404\)/.test(m)) return 'A Outstand não achou o comentário nesta conta.';
  return m.slice(0, 300);
}

// Contexto da mensagem: a publicação do post comentado (pela Outstand ou pelo id do post na rede) -> episódio -> convidado.
async function contextOf(rule, m) {
  const { rows: [pub] } = rule.publication_id
    ? await db.query(`SELECT p.id, p.episode_id, p.clip_id, p.cover_ids, ${PUB_PID} AS project_id FROM episode_publications p WHERE p.id = $1`, [rule.publication_id])
    : await db.query(
      `SELECT p.id, p.episode_id, p.clip_id, p.cover_ids, ${PUB_PID} AS project_id FROM episode_publications p, jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) x
        WHERE x->>'platform' = $1 AND ((x->>'ref' = $2 AND $2 IS NOT NULL) OR (x->>'post_id' = $3 AND $3 IS NOT NULL)) ORDER BY p.id DESC LIMIT 1`,
      [m.network, m.post_ref, m.platform_post_id]);
  const episodeId = pub ? await episodeOf(pub) : null;
  const { rows: [episode] } = episodeId ? await db.query("SELECT id, title, youtube_url, spotify_url, guest_id, status, to_char(aired_on, 'YYYY-MM-DD') AS day FROM episodes WHERE id = $1", [episodeId]) : { rows: [] };
  const { rows: [guest] } = episode?.guest_id ? await db.query('SELECT id, name FROM guests WHERE id = $1', [episode.guest_id]) : { rows: [] };
  const brief = episode ? await require('./guestDossier').get(episode.id) : null; // {promessa}: o que o episódio inteiro entrega
  const linkSet = await links(pub?.project_id || null); // os links do projeto do post
  return { episode: episode || null, guest: guest || null, brief, linkSet, premiere: premiereState(episode, linkSet.premiere_time) };
}

// A mensagem deste comentário: até a estreia, a de antes. Regra sem ela (criada antes desta versão, ou feita à mão) usa o texto
// padrão só quando a mensagem entregaria o link do episódio; texto escrito sem {episodio} vai como a pessoa escreveu.
function messageFor(rule, ctx) {
  const before = Boolean(ctx.premiere && !ctx.premiere.aired);
  const template = !before ? rule.message : rule.message_before || (/\{episodio\}/i.test(rule.message) ? DEFAULT_BEFORE : rule.message);
  return { before, text: render(template, ctx) };
}

// ---------------------------------------------------------------- quem espera o link
// O Instagram deixa uma mensagem automática por comentário, e ela já foi antes da estreia. O link é a equipe que manda, pela conversa
// que ficou aberta no Instagram; a lista diz para quem falta. Uma linha por pessoa.
async function waiting(episodeId, { pending = false } = {}) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (lower(e.author)) e.id, e.author, e.created_at, bool_and(e.link_sent_at IS NOT NULL) OVER (PARTITION BY lower(e.author)) AS sent
       FROM social_events e JOIN social_rules r ON r.id = e.rule_id JOIN episode_publications p ON p.id = r.publication_id
       LEFT JOIN episode_clips c ON c.id = p.clip_id
      WHERE coalesce(p.episode_id, c.episode_id) = $1 AND e.before_premiere AND e.status IN ('enviado', 'simulado') AND e.author IS NOT NULL
      ORDER BY lower(e.author), e.created_at`, [episodeId]);
  return rows.filter((r) => !pending || !r.sent).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}
// Os episódios com gente esperando o link, para Social > Automações.
async function waitingEpisodes(projectIds) {
  const { rows } = await db.query(
    `SELECT x.id, x.number, x.title, x.project_id, x.status, count(DISTINCT lower(e.author))::int AS n
       FROM social_events e JOIN social_rules r ON r.id = e.rule_id JOIN episode_publications p ON p.id = r.publication_id
       LEFT JOIN episode_clips c ON c.id = p.clip_id JOIN episodes x ON x.id = coalesce(p.episode_id, c.episode_id)
      WHERE e.before_premiere AND e.link_sent_at IS NULL AND e.status IN ('enviado', 'simulado') AND e.author IS NOT NULL AND x.project_id = ANY($1::int[])
      GROUP BY x.id ORDER BY x.aired_on NULLS LAST, x.number`, [projectIds]);
  return rows;
}
async function markSent(episodeId, author, sent) {
  await db.query(
    `UPDATE social_events e SET link_sent_at = CASE WHEN $3 THEN now() END FROM social_rules r JOIN episode_publications p ON p.id = r.publication_id LEFT JOIN episode_clips c ON c.id = p.clip_id
      WHERE r.id = e.rule_id AND coalesce(p.episode_id, c.episode_id) = $1 AND e.before_premiere AND lower(e.author) = lower($2)`, [episodeId, author, Boolean(sent)]);
}
// O texto para colar na conversa de quem espera.
async function waitingMessage(ep) {
  const { rows: [guest] } = ep.guest_id ? await db.query('SELECT name FROM guests WHERE id = $1', [ep.guest_id]) : { rows: [] };
  return render('Oi! Como combinado, saiu a conversa completa com {convidado}: {episodio}', { episode: ep, guest, linkSet: await links(ep.project_id) });
}
// O episódio foi ao ar: avisa quem cuida das redes que tem gente esperando o link.
async function onAired(ep) {
  const n = (await waiting(ep.id, { pending: true })).length;
  if (!n) return 0;
  const { rows } = await db.query('SELECT id, role FROM users WHERE active'); const { can } = require('../permissions');
  const label = `${(require('./projects').get(ep.project_id) || {}).number_prefix || 'EP.'}${String(ep.number || '').padStart(3, '0')}`;
  await require('./notify').notify({ type: 'redes', users: rows.filter((u) => can(u, 'social.automate', ep.project_id)).map((u) => u.id), actorId: null, projectId: ep.project_id,
    title: `${n} ${n === 1 ? 'pessoa espera' : 'pessoas esperam'} o link do ${label}`, body: 'Comentaram antes da estreia. Abra a lista e mande o link pela conversa do Instagram.', url: `/social/automacoes/espera/${ep.id}`, dedupe: `espera-${ep.id}` });
  return n;
}

// Trabalho: um comentário recebido. Responde no máximo uma vez (o Instagram só aceita uma resposta no direct por comentário).
async function handle(job) {
  const social = require('./social');
  const ost = require('./outstand');
  await require('./socialApi').syncLive();
  const { rows: [m] } = await db.query('SELECT * FROM social_inbox WHERE id = $1', [job.ref_id]);
  if (!m || m.processed_at) return { skipped: true };
  const done = async (result) => { await db.query('UPDATE social_inbox SET processed_at = now(), result = $2 WHERE id = $1', [m.id, result]); return { result }; };
  if (m.parent_comment_id) return done('Resposta a um comentário: fica de fora.');
  const conn = await ost.connected().catch(() => ({ platforms: {} }));
  const me = String(conn.platforms?.[m.network]?.handle || '').replace(/^@/, '').toLowerCase();
  if (me && String(m.author_username || '').toLowerCase() === me) return done('Comentário da própria conta: fica de fora.');
  const { rows: rules } = await db.query(
    `SELECT r.* FROM social_rules r
      WHERE r.active AND r.provider = 'outstand' AND r.trigger = 'comentario' AND r.platform = $1 AND (r.expires_at IS NULL OR r.expires_at > now())
        AND (r.scope = 'recentes'
          OR (r.scope = 'publicacao' AND EXISTS (
            SELECT 1 FROM episode_publications p, jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) x
             WHERE p.id = r.publication_id AND x->>'platform' = $1 AND ((x->>'ref' = $2 AND $2 IS NOT NULL) OR (x->>'post_id' = $3 AND $3 IS NOT NULL))))
          OR (r.scope = 'post' AND EXISTS ( -- "um post específico" (pelo link): casa com a publicação que saiu naquele link
            SELECT 1 FROM episode_publications p, jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) x
             WHERE x->>'platform' = $1 AND x->>'url' = r.post_url AND ((x->>'ref' = $2 AND $2 IS NOT NULL) OR (x->>'post_id' = $3 AND $3 IS NOT NULL)))))
      ORDER BY (r.scope = 'publicacao') DESC, r.id`, [m.network, m.post_ref, m.platform_post_id]);
  if (!rules.length) return done('Nenhuma automação para este post.');
  const item = { id: m.comment_id, author: m.author_username, text: m.text };
  for (const rule of rules) {
    if (!social.has(m.text, rule.keywords || [])) { await social.record(rule, item, 'ignorado', null); continue; }
    if (!(await social.claimItem(rule, item))) return done('Já tratado.');
    const replies = []; let before = false;
    try {
      const simulated = !config.outstand.live;
      if (rule.action === 'dm' || rule.action === 'ambos') {
        const picked = messageFor(rule, await contextOf(rule, m)); const message = picked.text; before = picked.before;
        if (!simulated) await ost.privateReply({ accountId: m.account_id, commentId: m.comment_id, authorId: m.author_id, content: message });
        replies.push(`DM: ${message}`);
      }
      const reply = rule.action === 'dm' || !m.post_ref ? null : await pickReply(rule);
      if (reply) {
        if (!simulated) await ost.replyToComment({ postRef: m.post_ref, commentId: m.comment_id, content: reply, platformPostId: m.platform_post_id });
        replies.push(`Resposta: ${reply}`);
      }
      await social.record(rule, item, simulated ? 'simulado' : 'enviado', replies.join(' · '));
      if (before) await db.query('UPDATE social_events SET before_premiere = true WHERE rule_id = $1 AND external_id = $2', [rule.id, item.id]);
      if (!simulated) await note({ messaging_ok_at: new Date().toISOString() });
      return done(simulated ? 'Simulado (modo de teste).' : rule.action === 'resposta' ? 'Respondido no comentário.' : 'Respondido no direct.');
    } catch (err) {
      await social.record(rule, item, 'erro', replies.join(' · ') || null, friendly(err));
      return done(`Erro: ${friendly(err)}`);
    }
  }
  return done('A palavra não bateu.');
}
jobs.register('comentario_recebido', handle);

// Trabalho: uma mensagem recebida no direct. Responde na própria conversa (a janela de 24 h acabou de abrir) quando a palavra bate.
async function handleDirect(job) {
  const social = require('./social');
  const ost = require('./outstand');
  await require('./socialApi').syncLive();
  const { rows: [m] } = await db.query('SELECT * FROM social_inbox WHERE id = $1', [job.ref_id]);
  if (!m || m.processed_at) return { skipped: true };
  const done = async (result) => { await db.query('UPDATE social_inbox SET processed_at = now(), result = $2 WHERE id = $1', [m.id, result]); return { result }; };
  const { rows: rules } = await db.query(
    `SELECT * FROM social_rules WHERE active AND provider = 'outstand' AND trigger = 'direct' AND platform = $1 AND (expires_at IS NULL OR expires_at > now()) ORDER BY id`,
    [m.network || 'instagram']);
  if (!rules.length) return done('Nenhuma automação de direct ativa.');
  const item = { id: m.message_id, author: m.author_username, text: m.text };
  for (const rule of rules) {
    if (!social.has(m.text, rule.keywords || [])) { await social.record(rule, item, 'ignorado', null); continue; }
    if (!(await social.claimItem(rule, item))) return done('Já tratado.');
    try {
      const simulated = !config.outstand.live;
      const message = render(rule.message, { linkSet: await links() });
      if (!simulated) await ost.sendMessage({ conversationId: m.conversation_id, content: message });
      await social.record(rule, item, simulated ? 'simulado' : 'enviado', `DM: ${message}`);
      if (!simulated) await note({ messaging_ok_at: new Date().toISOString() });
      return done(simulated ? 'Simulado (modo de teste).' : 'Respondido no direct.');
    } catch (err) {
      await social.record(rule, item, 'erro', null, friendly(err));
      return done(`Erro: ${friendly(err)}`);
    }
  }
  return done('A palavra não bateu.');
}
jobs.register('direct_recebido', handleDirect);

// Resumo da automação de uma publicação (página da publicação e do corte).
async function ofPublication(pubId) {
  const { rows: [r] } = await db.query(
    `SELECT r.*, (SELECT count(*)::int FROM social_events e WHERE e.rule_id = r.id AND e.status IN ('enviado','simulado')) AS answered,
            (SELECT count(*)::int FROM social_events e WHERE e.rule_id = r.id AND e.status = 'erro') AS errors
       FROM social_rules r WHERE r.publication_id = $1 LIMIT 1`, [pubId]);
  return r || null;
}

module.exports = {
  LINKS_KEY, SECRET_KEY, STATUS_KEY, DAYS, DEFAULT_MESSAGE, DEFAULT_BEFORE, PLACEHOLDERS, premiereText, premiereState, upcoming, messageFor, episodeOf, waiting, waitingEpisodes, markSent, waitingMessage, onAired, links, setLinks, cleanKeyword, cleanTriggers, cleanReplies, spellings, pickReply, formValues, keywordFor, ctaFor, withKeyword,
  readForm, render, formDefaults, keywordForTarget, prepare, attach, state, note, newSecret, signatureOk, receive, handle, handleDirect, friendly, ofPublication,
};
