// Respostas por IA nos comentários dos posts (Social > Comentários).
// Entrada: o aviso comment.received da Outstand (na hora) e uma varredura por hora dos posts recentes (pega o que o aviso perdeu e
// os Reels de teste). Cada comentário vira uma linha em social_comments; a IA propõe o que fazer: responder, reagir com
// um emoji, ignorar ou chamar a equipe. No modo "aprovar antes" a resposta espera alguém aprovar; no "automático" já entra na fila.
// Envio: uma por vez, com intervalo aleatório, até N por hora e só no horário escolhido (para a conta não parecer robô).
const db = require('../db/pool');
const config = require('../config');
const settings = require('./settings');
const jobs = require('./jobs');
const ai = require('./ai');
const { flawOf, flawOfDm } = require('./replyCheck');

const KEY = 'respostas_ia';
const SEND_KEY = 'respostas_ia_envio';
const NETWORKS = ['instagram', 'facebook', 'threads'];
const NETWORK_LABEL = { instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads' };
const MODES = { aprovar: 'Aprovar antes', automatico: 'Automático' };
const DEFAULTS = { on: false, mode: 'aprovar', per_hour: 25, from: 8, to: 23, team_handles: [], dm_on: true, dm_per_day: 150, invite_on: true };
const DM_KEY = 'respostas_ia_direct';
const DM_MAX_AGE_DAYS = 6.5; // o Instagram aceita a resposta privada até 7 dias depois do comentário
const DM_PER_PERSON_DAYS = 30; // a mesma pessoa recebe no máximo um direct nesse período
const DM_MAX = 900;
const INVITE_EVERY = 4; // no máximo 1 convite para seguir a cada 4 respostas (olhando as 20 últimas)
const REPLY_MAX = 300;
const MIN_CONFIDENCE = 0.6;
const MAX_AI_PER_PERSON = 2; // respostas da IA à mesma pessoa no mesmo post (a conversa continua, mas não vira bate-boca)
const EMOJIS = ['🙌', '🔥', '💚', '✨', '🫶', '💯', '👏'];
// Em que aba cada estado aparece na tela.
const VIEWS = {
  equipe: { label: 'Precisam de você', statuses: ['equipe', 'erro'] },
  aprovar: { label: 'Para aprovar', statuses: ['proposta'] },
  fila: { label: 'Na fila', statuses: ['aprovada'] },
  enviadas: { label: 'Enviadas', statuses: ['enviada', 'simulada', 'apagada'] },
  ignoradas: { label: 'Ignoradas', statuses: ['ignorada', 'respondida'] },
};

const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const handleOf = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();
const clampInt = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

// ---------------------------------------------------------------- configuração
// A configuração é por projeto (cada um tem o seu jeito de responder); o projeto padrão usa a chave de sempre.
async function getConfig(projectId = null) {
  const v = { ...DEFAULTS, ...parseJson(await settings.getFor(KEY, projectId), {}) };
  return { ...v, team_handles: Array.isArray(v.team_handles) ? v.team_handles : [] };
}
// Lê o formulário da janela de configuração (ou só o interruptor: { on }).
async function setConfig(body, { onlyToggle = false, projectId = null } = {}) {
  const cur = await getConfig(projectId);
  const next = onlyToggle ? { ...cur, on: String(body.on) === '1' } : {
    ...cur,
    mode: MODES[body.mode] ? body.mode : cur.mode,
    per_hour: clampInt(body.per_hour, 1, 60, cur.per_hour),
    from: clampInt(body.from, 0, 23, cur.from),
    to: clampInt(body.to, 1, 24, cur.to),
    team_handles: [...new Set(String(body.team_handles || '').split(/[\s,;]+/).map(handleOf).filter((h) => /^[a-z0-9._]{1,30}$/.test(h)))].slice(0, 40),
    dm_on: String(body.dm_on) === '1', dm_per_day: clampInt(body.dm_per_day, 1, 300, cur.dm_per_day), invite_on: String(body.invite_on) === '1',
  };
  if (!onlyToggle && next.to <= next.from) return { error: 'O horário de fim precisa ser depois do de início.' };
  await settings.setFor(KEY, projectId, JSON.stringify(next));
  return { config: next };
}
const summary = (c) => `${MODES[c.mode].toLowerCase()} · até ${c.per_hour} por hora, das ${c.from}h às ${c.to}h${c.dm_on ? ` · direct até ${c.dm_per_day} por dia` : ''}`;

// ---------------------------------------------------------------- posts acompanhados
// Cada rede de cada publicação que saiu pela Outstand, com o contexto que a IA usa. days: só as publicadas nesse período.
async function watchedPosts({ days = 14, pubId = null } = {}) {
  const params = [NETWORKS];
  let where = '';
  if (pubId) { params.push(pubId); where = `AND p.id = $${params.length}`; } else { params.push(String(days)); where = `AND p.ai_replies AND coalesce(p.scheduled_at, p.created_at) >= now() - ($${params.length} || ' days')::interval`; }
  const { rows } = await db.query(
    `SELECT p.id AS publication_id, x->>'platform' AS network, x->>'ref' AS post_ref, x->>'post_id' AS platform_post_id, x->>'url' AS url
       FROM episode_publications p CROSS JOIN LATERAL jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) x
      WHERE x->>'provider' = 'outstand' AND coalesce(x->>'ref', '') <> '' AND (x->>'ok')::boolean IS NOT FALSE
        AND p.status IN ('publicado', 'parcial') AND x->>'platform' = ANY($1) ${where}
      ORDER BY p.id DESC`, params);
  return rows;
}

// O que a IA precisa saber do post: título, legenda, convidado (e o @), se é Reel de teste.
async function postContext(pubId) {
  const { rows: [r] } = await db.query(
    `SELECT p.id, coalesce(cl.post_title, cl.title, p.title) AS title, left(coalesce(p.description, ''), 600) AS caption,
            coalesce(cl.project_id, e.project_id, p.project_id) AS project_id,
            g.name AS guest, g.instagram AS guest_ig, e.number AS ep_number, e.title AS ep_title,
            coalesce(p.options->'instagram'->>'trial', 'false') NOT IN ('false', '') AS trial
       FROM episode_publications p LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id) LEFT JOIN guests g ON g.id = e.guest_id
      WHERE p.id = $1`, [pubId]);
  return r || null;
}

async function ourHandles() {
  const conn = await require('./outstand').connected().catch(() => ({ platforms: {} }));
  const out = {};
  for (const n of NETWORKS) out[n] = handleOf(conn.platforms?.[n]?.handle);
  return out;
}

// ---------------------------------------------------------------- entrada
// Grava os comentários de um post. Comentário que já tem resposta do Pulso fica "respondida"; resposta de terceiros a outra
// pessoa fica de fora; resposta à resposta do Pulso entra (a conversa continua). Devolve quantos entraram como novos.
async function ingest(post, comments, mine) {
  let fresh = 0;
  const me = handleOf(mine);
  // No Instagram, a resposta do Pulso vem aninhada sem o @ e repetida no primeiro nível com o @: é nossa se o id está lá.
  const ourIds = new Set(comments.filter((k) => me && handleOf(k.username) === me).map((k) => String(k.id)));
  const isOurs = (x) => Boolean((me && handleOf(x.username) === me) || ourIds.has(String(x.id)));
  // Toda resposta vem também solta no primeiro nível, com o nome; dentro da conversa ela vem sem o nome. A cópia solta não é
  // comentário novo (tratá-la assim fazia a IA responder sem contexto e sem o limite por pessoa): o nome vem dela para a conversa.
  const topById = new Map(comments.map((k) => [String(k.id), k]));
  const nestedIds = new Set(comments.flatMap((k) => (k.replies || []).map((x) => String(x.id))));
  const fill = (x) => {
    const t = topById.get(String(x.id));
    return t ? { ...x, username: x.username || t.username, authorId: x.authorId || t.authorId, timestamp: x.timestamp || t.timestamp } : x;
  };
  for (const k of comments) {
    if (ourIds.has(String(k.id))) continue; // comentário (ou resposta) da própria conta
    if (nestedIds.has(String(k.id))) continue; // é resposta dentro de uma conversa: entra pela conversa
    const replies = (k.replies || []).map(fill);
    const oursAt = replies.findIndex(isOurs);
    const thread = replies.slice(0, 20).map((x) => ({ id: x.id, usuario: isOurs(x) ? me : (x.username || null), texto: String(x.text || '').slice(0, 400), pulso: isOurs(x) }));
    const base = [post.network, post.post_ref, post.platform_post_id, post.publication_id];
    if (oursAt >= 0) {
      // já respondido (pelo sistema ou à mão no app): não responde de novo
      await db.query(
        `INSERT INTO social_comments (network, post_ref, platform_post_id, publication_id, comment_id, author_username, text, commented_at, likes, thread, status, reason, author_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'respondida','O Pulso já respondeu este comentário.',$11)
         ON CONFLICT (provider, network, comment_id) DO UPDATE SET thread = EXCLUDED.thread, likes = EXCLUDED.likes, updated_at = now(),
           author_id = coalesce(social_comments.author_id, EXCLUDED.author_id), commented_at = coalesce(EXCLUDED.commented_at, social_comments.commented_at),
           status = CASE WHEN social_comments.status IN ('nova','proposta','equipe','aprovada','erro') THEN 'respondida' ELSE social_comments.status END,
           reason = CASE WHEN social_comments.status IN ('nova','proposta','equipe','aprovada','erro') THEN EXCLUDED.reason ELSE social_comments.reason END`,
        [...base, k.id, k.username, String(k.text || '').slice(0, 2000), k.timestamp, k.likes || 0, JSON.stringify(thread), k.authorId || null]);
      // quem comentou voltou a responder depois do Pulso: a conversa continua (até MAX_AI_PER_PERSON respostas da IA)
      const oursCount = replies.filter(isOurs).length;
      const lastOurs = replies.map(isOurs).lastIndexOf(true);
      const back = replies.slice(lastOurs + 1).filter((x) => handleOf(x.username) === handleOf(k.username) && String(x.text || '').trim());
      if (back.length && oursCount < MAX_AI_PER_PERSON) {
        const x = back[back.length - 1];
        const { rows } = await db.query(
          `INSERT INTO social_comments (network, post_ref, platform_post_id, publication_id, comment_id, parent_comment_id, author_username, text, commented_at, thread, author_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (provider, network, comment_id) DO UPDATE SET author_id = coalesce(social_comments.author_id, EXCLUDED.author_id),
             commented_at = coalesce(EXCLUDED.commented_at, social_comments.commented_at)
           RETURNING (xmax = 0) AS inserted`,
          [...base, x.id, k.id, x.username || k.username, String(x.text || '').slice(0, 2000), x.timestamp || null,
            JSON.stringify([{ id: k.id, usuario: k.username, texto: String(k.text || '').slice(0, 400), pulso: false }, ...thread]), x.authorId || k.authorId || null]);
        fresh += rows.filter((r) => r.inserted).length;
      }
      continue;
    }
    const { rows: [ins] } = await db.query(
      `INSERT INTO social_comments (network, post_ref, platform_post_id, publication_id, comment_id, author_username, text, commented_at, likes, thread, author_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (provider, network, comment_id) DO UPDATE SET thread = EXCLUDED.thread, likes = EXCLUDED.likes, updated_at = now(),
         author_id = coalesce(social_comments.author_id, EXCLUDED.author_id), commented_at = coalesce(EXCLUDED.commented_at, social_comments.commented_at)
       RETURNING (xmax = 0) AS inserted`,
      [...base, k.id, k.username, String(k.text || '').slice(0, 2000), k.timestamp, k.likes || 0, JSON.stringify(thread), k.authorId || null]);
    if (ins?.inserted) fresh += 1;
  }
  return fresh;
}

// Lê os comentários de um post na Outstand e grava. -> { read, error }
async function fetchPost(post, mine) {
  try {
    const list = await require('./outstand').listComments({ postRef: post.post_ref, network: post.network });
    await ingest(post, list, mine[post.network]);
    if (post.publication_id) await settlePost(post.publication_id); // respondido direto no app da rede: o "precisa de você" deixa de valer
    return { read: list.length };
  } catch (err) { return { read: 0, error: err.message }; }
}

// Varredura: lê os posts dos últimos `days` dias (ou só um) e põe a triagem na fila de cada post com comentário novo.
async function sweep({ days = 14, pubId = null, force = false } = {}) {
  const c = await getConfig();
  if (!force && !c.on) return { posts: 0, skipped: 'desligada' };
  if (!config.outstandConfigured) return { posts: 0, skipped: 'sem Outstand' };
  const posts = await watchedPosts({ days, pubId });
  const mine = await ourHandles();
  let errors = 0; const failed = [];
  for (const post of posts) {
    const r = await fetchPost(post, mine);
    if (r.error) { errors += 1; if (failed.length < 10) failed.push({ publication_id: post.publication_id, network: post.network, error: String(r.error).slice(0, 200) }); }
    await new Promise((res) => setTimeout(res, process.env.NODE_ENV === 'test' ? 0 : 300));
  }
  const pubs = [...new Set(posts.map((p) => p.publication_id))];
  const { rows: pending } = pubs.length ? await db.query("SELECT DISTINCT publication_id FROM social_comments WHERE status = 'nova' AND publication_id = ANY($1)", [pubs]) : { rows: [] };
  for (const r of pending) await jobs.enqueue('comentarios_ia', { refId: r.publication_id, maxAttempts: 4 });
  await settings.set(`${KEY}_varredura`, JSON.stringify({ at: new Date().toISOString(), posts: posts.length, errors, failed }));
  return { posts: posts.length, errors, queued: pending.length };
}

// Aviso comment.received: lê o post inteiro daqui a 1 minuto (junta comentários que chegam em sequência) e faz a triagem.
async function fromWebhook({ network, post_ref: postRef, platform_post_id: platformPostId, comment_id: commentId = null, parent_comment_id: parentId = null, author_username: author = null, author_id: authorId = null, text = '' }) {
  const c = await getConfig();
  if (!c.on || !NETWORKS.includes(network)) return null;
  const { rows: [pub] } = await db.query(
    `SELECT p.id, x->>'ref' AS post_ref, x->>'post_id' AS platform_post_id FROM episode_publications p, jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) x
      WHERE p.ai_replies AND x->>'platform' = $1 AND ((x->>'ref' = $2 AND $2 IS NOT NULL) OR (x->>'post_id' = $3 AND $3 IS NOT NULL)) ORDER BY p.id DESC LIMIT 1`,
    [network, postRef || null, platformPostId || null]);
  if (!pub) return null;
  // comentário de primeiro nível entra já (resposta a alguém depende da conversa: vem pela leitura do post)
  const mine = commentId && !parentId ? (await ourHandles())[network] : null;
  if (commentId && !parentId && !(mine && handleOf(author) === mine)) {
    await db.query(
      `INSERT INTO social_comments (network, post_ref, platform_post_id, publication_id, comment_id, author_username, text, commented_at, author_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now(), $8) ON CONFLICT (provider, network, comment_id) DO UPDATE SET author_id = coalesce(social_comments.author_id, EXCLUDED.author_id)`,
      [network, pub.post_ref || postRef, pub.platform_post_id || platformPostId, pub.id, String(commentId), author, String(text || '').slice(0, 2000), authorId ? String(authorId) : null]);
  }
  return jobs.enqueue('comentarios_ia', { refId: pub.id, payload: { fetch: true }, delayMs: 60_000, maxAttempts: 4 });
}

// ---------------------------------------------------------------- triagem pela IA
const SYSTEM = (quem) => `Você cuida dos comentários dos posts do ${quem} no Instagram, Facebook e Threads.
Para cada comentário, decida uma ação:
- "reagir": comentário curto de apoio, só emoji, "verdade", elogio curto. A resposta é UM emoji (varie entre ${EMOJIS.join(' ')}), nada mais.
- "responder": opinião, relato, pergunta ou elogio com conteúdo. Resposta curta (até 220 caracteres), concreta sobre o assunto do post, em português do Brasil, falando com a pessoa.
- "ignorar": conversa com o convidado do post ou marcação dele, marcação de amigos (@alguém sozinho), comentário vazio ou sem sentido, robô/spam, texto genérico repetido ("Obrigado pelo Feedback"), comentário da própria equipe ou do convidado, ou continuação de outro comentário da mesma pessoa.
- "equipe": SÓ o que é pesado de verdade: ameaça, ódio explícito, assédio, crise ou risco à vida, pedido de orientação de saúde individual (diagnóstico, remédio, dose, tratamento), assunto jurídico, reclamação séria contra o ${quem} ou o convidado. Também quando você não tiver segurança do que a pessoa quis dizer.
Regras de tom (são da marca e valem sempre):
- Opinião polêmica, generalização ou preconceito (ex.: "toda mulher…", "50% das mulheres mentem"): RESPONDA, com um toque leve de acidez e discordando com elegância. Nunca ofenda a pessoa, nunca xingue, nunca concorde com preconceito. Isso não é caso de equipe.
- Sempre que der, termine com uma pergunta que faça a pessoa comentar de novo (o objetivo é engajamento). Uma pergunta só.
- Direto, sem "!!!", sem "imperdível", sem superlativo vazio, sem hashtags, sem emoji no meio do texto de "responder" (no máximo um no fim, raramente).
- Não dê conselho médico, jurídico ou financeiro individual. Não invente fatos sobre o convidado nem sobre o episódio.
- "Link da bio" só se a pessoa perguntar onde assistir.
- Varie as respostas: duas respostas no mesmo post não podem começar igual nem repetir a mesma ideia.
Convite para seguir ("convite", opcional, só com "responder"): quando couber de forma natural — pessoa engajada, principalmente em Reel de teste (quem vê ainda não segue) —, uma frase curta e calorosa que convide a acompanhar o ${quem}, sem "segue aí", sem pedir like, sem urgência (ex.: "E se ainda não acompanha, toda semana tem conversa nova por aqui."). Não repita o convite dentro da "resposta": ele vai separado.
Direct ("direct", opcional, só Instagram e só com "responder"): para quem comentou com conteúdo (opinião, relato, pergunta, quem respondeu), uma mensagem privada curta (até 350 caracteres), em tom de conversa, citando o que a pessoa disse, chamando para a comunidade no WhatsApp, onde a conversa continua, e terminando com o marcador {comunidade} (vira o link). Sem "olá, tudo bem?" genérico, sem vender nada. Para reação com emoji, ignorar e equipe, deixe vazio.
Cada campo leva só o texto final, pronto para publicar: sem rascunho, sem comentar estas regras, sem nome de campo e sem {comunidade} na "resposta" ou no "convite".
Devolva um item por comentário recebido, com o mesmo id, o motivo em poucas palavras e a confiança (0 a 1).`;

const SCHEMA = {
  type: 'OBJECT', required: ['itens'],
  properties: {
    itens: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT', required: ['id', 'acao', 'motivo', 'confianca'],
        properties: {
          id: { type: 'STRING' }, acao: { type: 'STRING', enum: ['responder', 'reagir', 'ignorar', 'equipe'] },
          motivo: { type: 'STRING' }, resposta: { type: 'STRING' }, confianca: { type: 'NUMBER' }, convite: { type: 'STRING' }, direct: { type: 'STRING' },
        },
      },
    },
  },
};

// Regras que não precisam de IA: vazio, perfis da equipe, o convidado do post, quem pediu o link pela palavra da automação.
async function quickVerdict(row, { team, guestIg, keywords }) {
  const text = String(row.text || '').trim();
  if (!text) return 'Comentário vazio.';
  const who = handleOf(row.author_username);
  if (who && team.includes(who)) return 'Perfil da equipe.';
  if (who && guestIg && who === guestIg) return 'Comentário do próprio convidado.';
  if (/^(@[\w.]+\s*)+$/.test(text)) return 'Só marca outra pessoa.';
  if (keywords.length && require('./social').has(text, keywords)) return 'Pediu o link pela palavra da automação (vai no direct).';
  return null;
}

// Código ou marcação no texto da IA (tag HTML, script, javascript:) nunca vai para a rede: a resposta cai para a equipe.
const looksLikeCode = (t) => /<\/?[a-z!][^>]*>|<script|javascript:|\balert\s*\(|\{\{|\$\{/i.test(String(t || ''));
function cleanReply(action, s) {
  if (looksLikeCode(s)) return null;
  let t = String(s || '').replace(/\s+/g, ' ').replace(/!{2,}/g, '!').replace(/^["“\s]+|["”\s]+$/g, '').trim();
  if (action === 'reagir') return [...t].length && [...t].length <= 4 && !/[\p{L}\p{N}]/u.test(t) ? t : EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  if ([...t].length > REPLY_MAX) t = `${[...t].slice(0, REPLY_MAX - 1).join('').replace(/\s+\S*$/, '')}…`;
  return t;
}

// Direct: limpa o texto e garante o marcador do link (se a IA esqueceu, o link vai no fim).
function cleanDm(s) {
  if (looksLikeCode(s) || flawOfDm(s)) return null;
  let t = String(s || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/!{2,}/g, '!').trim().slice(0, DM_MAX);
  if (!t) return null;
  if (!t.includes('{comunidade}')) t = `${t}\n\n{comunidade}`;
  return t;
}
// A mesma pessoa já recebeu (ou está para receber) um direct nos últimos 30 dias?
async function dmRecently(network, username, exceptId = null) {
  if (!username) return false;
  const { rows: [r] } = await db.query(
    `SELECT 1 FROM social_comments WHERE network = $1 AND lower(author_username) = lower($2) AND id IS DISTINCT FROM $3
        AND ((dm_status IN ('enviada','simulada') AND dm_sent_at > now() - ($4 || ' days')::interval) OR dm_status IN ('proposta','aprovada')) LIMIT 1`,
    [network, username, exceptId, String(DM_PER_PERSON_DAYS)]);
  return Boolean(r);
}
// Cabe mais um convite para seguir? No máximo 1 a cada INVITE_EVERY respostas, olhando as 20 últimas (e nunca duas vezes para a mesma pessoa).
async function inviteAllowed(username) {
  const { rows: last } = await db.query(
    "SELECT invited FROM social_comments WHERE action = 'responder' AND status IN ('proposta','aprovada','enviada','simulada') ORDER BY coalesce(decided_at, updated_at) DESC, id DESC LIMIT 20");
  const used = last.filter((r) => r.invited).length;
  if (used >= Math.ceil(Math.max(last.length, 1) / INVITE_EVERY) && last.length >= INVITE_EVERY) return false;
  if (last.slice(0, INVITE_EVERY - 1).some((r) => r.invited)) return false; // espaçados: não dois convites seguidos
  if (username) {
    const { rows: [r] } = await db.query('SELECT 1 FROM social_comments WHERE invited AND lower(author_username) = lower($1) LIMIT 1', [username]);
    if (r) return false;
  }
  return true;
}

// Triagem dos comentários novos de uma publicação (em lotes de BATCH, uma chamada à IA por lote).
const BATCH = 40;
// Quem a IA é: o nome público do projeto e o que ele é (Gestão > Projetos).
function whoOf(projectId) {
  const projects = require('./projects');
  const name = projects.publicName(projectId);
  const ctx = projects.aiContext(projectId);
  return ctx ? `${name} (${ctx})` : name;
}

async function classifyPublication(pubId) {
  const post = await postContext(pubId);
  if (!post) return { classified: 0 };
  const c = await getConfig(post.project_id); // cada projeto responde do jeito dele
  const { rows: rules } = await db.query("SELECT keywords FROM social_rules WHERE publication_id = $1 AND active", [pubId]);
  const keywords = rules.flatMap((r) => r.keywords || []);
  const ctx = { team: c.team_handles.map(handleOf), guestIg: handleOf(post.guest_ig), keywords };
  let classified = 0; const needTeam = []; let proposed = 0; const tried = [];
  for (let round = 0; round < 20; round += 1) {
    const { rows } = await db.query("SELECT * FROM social_comments WHERE publication_id = $1 AND status = 'nova' AND NOT (id = ANY($2::bigint[])) ORDER BY commented_at NULLS LAST, id LIMIT $3", [pubId, tried, BATCH]);
    if (!rows.length) break;
    const forAi = [];
    for (const row of rows) {
      const quick = await quickVerdict(row, ctx);
      if (quick) { await db.query("UPDATE social_comments SET status = 'ignorada', action = 'ignorar', reason = $2, updated_at = now() WHERE id = $1", [row.id, quick]); classified += 1; } else forAi.push(row);
    }
    if (!forAi.length) continue;
    if (!await ai.ready('comentarios')) break; // fica "nova" até a IA voltar
    tried.push(...forAi.map((r) => r.id)); // o que a IA pular fica "nova" para a próxima leitura (não repete nesta)
    const { rows: done } = await db.query(
      "SELECT reply_text FROM social_comments WHERE publication_id = $1 AND status IN ('proposta','aprovada','enviada','simulada') AND action = 'responder' ORDER BY id DESC LIMIT 12", [pubId]);
    const brief = [
      `Post: ${post.title || 'sem título'}${post.trial ? ' (Reel de teste: aparece primeiro para quem ainda não segue)' : ''}`,
      post.ep_number ? `Episódio ${post.ep_number}${post.ep_title ? `: ${post.ep_title}` : ''}` : '',
      post.guest ? `Convidado: ${post.guest}${post.guest_ig ? ` (@${handleOf(post.guest_ig)})` : ''}` : '',
      post.caption ? `Legenda: ${post.caption}` : '',
      done.length ? `Respostas já dadas neste post (não repita): ${done.map((d) => d.reply_text).join(' | ')}` : '',
      '', 'Comentários (JSON):',
      JSON.stringify(forAi.map((r) => ({ id: String(r.id), usuario: r.author_username, texto: r.text, curtidas: r.likes, conversa: r.thread, e_resposta_ao_pulso: Boolean(r.parent_comment_id) }))),
    ].filter(Boolean).join('\n');
    const { data } = await ai.generateJson({ feature: 'comentarios', system: SYSTEM(whoOf(post.project_id)), parts: [{ text: brief }], schema: SCHEMA, temperature: 0.7, timeoutMs: 90_000, attempts: 3 });
    const byId = new Map((data?.itens || []).map((i) => [String(i.id), i]));
    for (const row of forAi) {
      const it = byId.get(String(row.id));
      if (!it) continue; // a IA pulou: fica "nova" e entra na próxima volta
      const conf = Math.max(0, Math.min(1, Number(it.confianca) || 0));
      let action = ['responder', 'reagir', 'ignorar', 'equipe'].includes(it.acao) ? it.acao : 'equipe';
      const text = action === 'responder' || action === 'reagir' ? cleanReply(action, it.resposta) : null;
      const flaw = action === 'responder' && text ? flawOf(String(it.resposta).trim(), { max: REPLY_MAX }) : null; // rascunho, marca de link, texto que se perdeu
      const odd = (action === 'responder' || action === 'reagir') && (!text || flaw); // vazia, com código ou com defeito: alguém confere
      if (odd || (conf < MIN_CONFIDENCE && action !== 'ignorar')) action = 'equipe';
      const status = action === 'ignorar' ? 'ignorada' : action === 'equipe' ? 'equipe' : c.mode === 'automatico' ? 'aprovada' : 'proposta';
      let reply = flaw ? null : text; let invited = false; let dm = null;
      if (action === 'responder' && c.invite_on && String(it.convite || '').trim() && await inviteAllowed(row.author_username)) {
        const extra = cleanReply('responder', it.convite); // com código, volta vazio e o convite fica de fora
        if (extra && !flawOf(extra) && [...`${reply} ${extra}`].length <= REPLY_MAX) { reply = `${reply} ${extra}`; invited = true; }
      }
      if (action === 'responder' && c.dm_on && row.network === 'instagram' && !(await dmRecently(row.network, row.author_username, row.id))) dm = cleanDm(it.direct);
      await db.query(
        `UPDATE social_comments SET status = $2, action = $3, reason = $4, ai_text = $5, reply_text = $5, confidence = $6, invited = $7,
            dm_text = $8, dm_status = CASE WHEN $8::text IS NULL THEN NULL WHEN $2 = 'aprovada' THEN 'aprovada' ELSE 'proposta' END,
            decided_at = CASE WHEN $2 = 'aprovada' THEN now() ELSE decided_at END, updated_at = now() WHERE id = $1 AND status = 'nova'`,
        [row.id, status, action, looksLikeCode(it.resposta) ? 'A resposta da IA veio com código no texto e não saiu. Escreva a resposta.' : flaw ? `A resposta da IA veio com defeito (${flaw}) e não saiu. Escreva a resposta.` : String(it.motivo || '').slice(0, 200) || null, reply, conf, invited, dm]);
      classified += 1;
      if (status === 'equipe') needTeam.push(row);
      if (status === 'proposta') proposed += 1;
    }
  }
  await warnTeam(post, needTeam, proposed);
  return { classified, team: needTeam.length, proposed };
}
jobs.register('comentarios_varredura', async (job) => sweep({ days: Number(job.payload?.days) || 60, force: true }));
jobs.register('comentarios_ia', async (job) => {
  if (job.payload?.fetch) {
    const posts = await watchedPosts({ pubId: job.ref_id });
    const mine = await ourHandles();
    for (const post of posts) await fetchPost(post, mine);
  }
  return classifyPublication(job.ref_id);
});

// Avisos para gestão e produtora: comentário que precisa de alguém e respostas esperando aprovação (um por dia).
// O "precisa de você" é um aviso por post e por dia, com a conta de quantos esperam: antes era um por lote lido (o mesmo post
// chegava a avisar 6 vezes). Some do sino quando a equipe cuida de todos (settleTeam).
async function warnTeam(post, needTeam, proposed) {
  const { notify } = require('./notify');
  if (needTeam.length) {
    const first = needTeam[0];
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM social_comments WHERE publication_id = $1 AND status = 'equipe'", [post.id]);
    const total = Math.max(needTeam.length, n);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    await notify({
      type: 'redes', broadcast: true,
      title: total === 1 ? `Comentário precisa de você · ${post.title || 'post'}` : `${total} comentários precisam de você · ${post.title || 'post'}`,
      body: `@${first.author_username || 'alguém'}: ${String(first.text).slice(0, 180)}`, url: '/social/comentarios?vista=equipe',
      dedupe: `redes-equipe:${post.id}:${day}`, merge: 'reopen', entity: { type: 'publication', id: post.id }, topic: 'comentarios-equipe',
    });
  }
  if (proposed) {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    await notify({ type: 'redes', broadcast: true, title: 'Respostas da IA esperando aprovação', body: 'Os comentários novos dos posts têm resposta pronta para você conferir.', url: '/social/comentarios?vista=aprovar', dedupe: `redes-aprovar:${day}` });
  }
}

// ---------------------------------------------------------------- envio aos poucos
const hourBR = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(d));
const inWindow = (c, d = new Date()) => { const h = hourBR(d); return h >= c.from && h < c.to; };
const baseGap = (c) => 3600_000 / Math.max(1, c.per_hour);
// Intervalo variado (a conta não parece robô) em volta do ritmo escolhido: de 70% a 110% do intervalo médio, nunca abaixo de 40 s.
// A rotina olha a fila a cada 15 s, então a média sai perto do pedido (antes, de minuto em minuto, 60 por hora viravam ~40).
const randomGap = (c) => Math.max(40_000, baseGap(c) * (0.7 + Math.random() * 0.4));

function friendly(err) {
  const m = String(err?.message || err);
  if (/\(429\)/.test(m)) return 'O Instagram pediu para ir mais devagar. A resposta volta para a fila e sai mais tarde.';
  if (/\(40[13]\)/.test(m)) return 'A conta não deu permissão para responder comentários: reconecte a rede em Integrações.';
  if (/\(404\)/.test(m)) return 'O comentário não existe mais (a pessoa apagou ou o post saiu do ar).';
  if (/\(400\)/.test(m)) return `A rede recusou a resposta: ${m.replace(/^Outstand recusou \(400\):\s*/, '').slice(0, 200)}`;
  return m.slice(0, 300);
}

// Uma volta da rotina (a cada 15 s): manda no máximo uma resposta, se o horário, o limite e o intervalo deixam.
// `projectId`: a rotina roda um projeto por vez (configuração, limites e fila são dele).
// As rotinas rodam para cada projeto que usa redes (cada um com a configuração, a fila e os limites dele).
async function eachProject(fn) {
  const projects = require('./projects');
  await projects.refresh();
  const list = projects.all().filter((p) => projects.has(p, 'redes'));
  const only = list.length ? list : [projects.get(projects.defaultId())].filter(Boolean);
  const out = [];
  for (const p of only) out.push({ project: p.id, ...(await fn(p.id)) });
  return out.length === 1 ? out[0] : { projects: out };
}
const sendTickAll = (opts = {}) => eachProject((projectId) => sendTick({ ...opts, projectId }));
const dmTickAll = (opts = {}) => eachProject((projectId) => dmTick({ ...opts, projectId }));

// Última conferência antes de sair: texto da IA com defeito (de uma versão antiga ou que alguém pôs de volta na fila) não vai para a
// rede. A resposta volta para "nova" e a IA escreve outra; o direct com defeito fica de fora. O que a equipe escreveu não passa por aqui.
async function recheckQueue({ projectId = null, pubId = null } = {}) {
  const q = scoped(pubId, projectId ? [].concat(projectId) : null);
  const { rows } = await db.query(
    `SELECT c.id, c.publication_id, c.status, c.reply_text, c.dm_text, c.dm_status, (c.reply_text IS NOT DISTINCT FROM c.ai_text) AS by_ai
       FROM ${q.from} WHERE (c.status = 'aprovada' OR c.dm_status = 'aprovada')${q.where}`, q.args);
  const again = rows.filter((r) => r.status === 'aprovada' && r.by_ai && flawOf(r.reply_text));
  const dms = rows.filter((r) => r.dm_status === 'aprovada' && !again.includes(r) && flawOfDm(r.dm_text));
  if (again.length) {
    await db.query(`UPDATE social_comments SET status = 'nova', action = NULL, reason = NULL, ai_text = NULL, reply_text = NULL, confidence = NULL, invited = false, dm_text = NULL,
        dm_status = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = ANY($1::bigint[]) AND status = 'aprovada'`, [again.map((r) => r.id)]);
    for (const id of new Set(again.map((r) => r.publication_id).filter(Boolean))) await jobs.enqueue('comentarios_ia', { refId: id, maxAttempts: 4 });
  }
  if (dms.length) await db.query("UPDATE social_comments SET dm_status = 'pulada', dm_error = 'O texto da IA veio com defeito.' WHERE id = ANY($1::bigint[]) AND dm_status = 'aprovada'", [dms.map((r) => r.id)]);
  return { rewritten: again.length, dms: dms.length };
}

async function sendTick({ now = new Date(), projectId = null } = {}) {
  const pids = projectId ? [Number(projectId)] : null;
  const c = await getConfig(projectId);
  if (!c.on || !inWindow(c, now)) return { sent: 0, reason: !c.on ? 'desligada' : 'fora do horário' };
  const state = parseJson(await settings.getFor(SEND_KEY, projectId), {});
  if (state.next_at && new Date(state.next_at) > now) return { sent: 0, reason: 'intervalo' };
  const { rows: [{ n }] } = await db.query(
    `SELECT count(*)::int AS n FROM social_comments c
       LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
      WHERE c.status IN ('enviada','simulada') AND c.sent_at > $1::timestamptz - interval '1 hour'${inProject(pids)}`, [now]);
  if (n >= c.per_hour) return { sent: 0, reason: 'limite por hora' };
  await recheckQueue({ projectId });
  const client = await db.getPool().connect();
  let row;
  try {
    await client.query('BEGIN');
    ({ rows: [row] } = await client.query(
      `SELECT c.* FROM social_comments c
         LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
         LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
        WHERE c.status = 'aprovada' AND coalesce(c.reply_text, '') <> ''${inProject(pids)}
        ORDER BY (c.publication_id IS NOT DISTINCT FROM $1) ASC, c.decided_at NULLS LAST, c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`, [state.last_pub ?? null]));
    if (!row) { await client.query('COMMIT'); return { sent: 0, reason: 'fila vazia' }; }
    const live = config.outstand.live;
    try {
      const r = live ? await require('./outstand').replyToComment({ postRef: row.post_ref, commentId: row.parent_comment_id || row.comment_id, content: row.reply_text, platformPostId: row.platform_post_id }) : { replyId: null };
      await client.query("UPDATE social_comments SET status = $2, reply_id = $3, sent_at = $4, error = NULL, attempts = attempts + 1, updated_at = now() WHERE id = $1",
        [row.id, live ? 'enviada' : 'simulada', r.replyId, now]);
    } catch (err) {
      const slow = /\(429\)/.test(String(err.message));
      await client.query("UPDATE social_comments SET status = $2, error = $3, attempts = attempts + 1, updated_at = now() WHERE id = $1",
        [row.id, slow || row.attempts + 1 < 2 ? 'aprovada' : 'erro', friendly(err)]);
      await client.query('COMMIT');
      await settings.setFor(SEND_KEY, projectId, JSON.stringify({ ...state, next_at: new Date(now.getTime() + (slow ? 15 * 60_000 : randomGap(c))).toISOString() }));
      return { sent: 0, reason: 'erro', error: friendly(err) };
    }
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err; } finally { client.release(); }
  await settings.setFor(SEND_KEY, projectId, JSON.stringify({ last_pub: row.publication_id, next_at: new Date(now.getTime() + randomGap(c)).toISOString() }));
  return { sent: 1, id: row.id };
}

// ---------------------------------------------------------------- direct com a comunidade (Instagram)
// O direct leva um link curto só dele (os cliques dele não se misturam com os da bio): se o link cadastrado já é do encurtador,
// vale o destino dele, com uma marca no fim para o encurtador criar um link novo. Sem encurtador, vai o link cadastrado.
const DM_LINK_KEYWORDS = ['comunidade-direct', 'direct-comunidade'];
async function communityLink(projectId = null) {
  const long = (await require('./commentAutomation').links(projectId)).whatsapp_community;
  if (!long) return null;
  const cache = parseJson(await settings.getFor(`${DM_KEY}_link`, projectId), {});
  if (cache.long === long && cache.short) return cache.short;
  if (!config.yourlsConfigured) return long;
  const y = require('./yourls');
  try {
    let target = y.isOwnLink(long) ? await y.expand(long) : long;
    if (!target) return long;
    const u = new URL(target); u.searchParams.set('origem', 'direct-pulso'); target = u.toString();
    const { shortUrl } = await y.shorten(target, { title: 'Comunidade · direct dos comentários', keywords: DM_LINK_KEYWORDS, projectId });
    await settings.setFor(`${DM_KEY}_link`, projectId, JSON.stringify({ long, short: shortUrl }));
    return shortUrl;
  } catch { return long; }
}
const renderDm = (text, link) => String(text || '').replace(/\{comunidade\}/g, link).trim();
const dmGap = (c) => Math.max(30_000, ((c.to - c.from) * 3600_000 / Math.max(1, c.dm_per_day)) * (0.6 + Math.random() * 0.8));

function dmFriendly(err) {
  const m = String(err?.message || err);
  if (/\(409\)/.test(m)) return 'Esse comentário já tinha recebido um direct.';
  if (/\(422\)/.test(m)) return 'Passou do prazo: o Instagram só deixa mandar direct até 7 dias depois do comentário.';
  if (/\(40[13]\)/.test(m)) return 'O Instagram não deu acesso às mensagens: reconecte o Instagram em Integrações (com acesso às mensagens).';
  if (/\(429\)/.test(m)) return 'O Instagram pediu para ir mais devagar. O direct sai mais tarde.';
  return friendly(err);
}

// Uma volta (a cada minuto): manda no máximo um direct, depois que a resposta pública já saiu, no ritmo do dia.
async function dmTick({ now = new Date(), projectId = null } = {}) {
  const pids = projectId ? [Number(projectId)] : null;
  const c = await getConfig(projectId);
  if (!c.on || !c.dm_on || !inWindow(c, now)) return { sent: 0, reason: !c.on || !c.dm_on ? 'desligado' : 'fora do horário' };
  const state = parseJson(await settings.getFor(DM_KEY, projectId), {});
  if (state.next_at && new Date(state.next_at) > now) return { sent: 0, reason: 'intervalo' };
  const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM social_comments WHERE dm_status IN ('enviada','simulada') AND dm_sent_at > $1::timestamptz - interval '1 day'", [now]);
  if (n >= c.dm_per_day) return { sent: 0, reason: 'limite do dia' };
  await recheckQueue({ projectId });
  // passou do prazo do Instagram: não tenta
  await db.query(`UPDATE social_comments SET dm_status = 'pulada', dm_error = 'Passou de 7 dias do comentário.' WHERE dm_status = 'aprovada'
                   AND coalesce(commented_at, created_at) < $1::timestamptz - ($2 || ' hours')::interval`, [now, String(DM_MAX_AGE_DAYS * 24)]);
  const link = await communityLink(projectId);
  if (!link) return { sent: 0, reason: 'sem link da comunidade' };
  const { rows: [row] } = await db.query(
    `SELECT c.* FROM social_comments c
       LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
      WHERE c.dm_status = 'aprovada' AND c.status IN ('enviada','simulada','respondida') AND c.network = 'instagram' AND c.author_id IS NOT NULL${inProject(pids)}
      ORDER BY c.sent_at NULLS LAST, c.id LIMIT 1`);
  if (!row) return { sent: 0, reason: 'fila vazia' };
  if (await dmRecently(row.network, row.author_username, row.id) && (await db.query(
    "SELECT 1 FROM social_comments WHERE network = $1 AND lower(author_username) = lower($2) AND id <> $3 AND dm_status IN ('enviada','simulada') AND dm_sent_at > now() - ($4 || ' days')::interval",
    [row.network, row.author_username, row.id, String(DM_PER_PERSON_DAYS)])).rows.length) {
    await db.query("UPDATE social_comments SET dm_status = 'pulada', dm_error = 'Já recebeu um direct há pouco.' WHERE id = $1", [row.id]);
    return { sent: 0, reason: 'pessoa já recebeu' };
  }
  const live = config.outstand.live;
  try {
    if (live) {
      const conn = await require('./outstand').connected().catch(() => ({ platforms: {} }));
      const accountId = conn.platforms?.instagram?.accountId;
      if (!accountId) throw new Error('Instagram não conectado na Outstand.');
      await require('./outstand').privateReply({ accountId, commentId: row.comment_id, authorId: row.author_id, content: renderDm(row.dm_text, link) });
    }
    await db.query("UPDATE social_comments SET dm_status = $2, dm_sent_at = $3, dm_error = NULL WHERE id = $1", [row.id, live ? 'enviada' : 'simulada', now]);
  } catch (err) {
    const slow = /\(429\)/.test(String(err.message));
    await db.query('UPDATE social_comments SET dm_status = $2, dm_error = $3 WHERE id = $1', [row.id, slow ? 'aprovada' : /\(422\)/.test(String(err.message)) ? 'pulada' : 'erro', dmFriendly(err)]);
    await settings.setFor(DM_KEY, projectId, JSON.stringify({ next_at: new Date(now.getTime() + (slow ? 30 * 60_000 : dmGap(c))).toISOString() }));
    return { sent: 0, reason: 'erro', error: dmFriendly(err) };
  }
  await settings.setFor(DM_KEY, projectId, JSON.stringify({ next_at: new Date(now.getTime() + dmGap(c)).toISOString() }));
  return { sent: 1, id: row.id };
}
const dmToday = () => db.query("SELECT count(*)::int AS n FROM social_comments WHERE dm_status IN ('enviada','simulada') AND dm_sent_at > now() - interval '1 day'").then((r) => r.rows[0].n);

// Directs que ficaram para trás: comentários do Instagram com resposta pública (da IA ou à mão) que ainda não tiveram direct, até
// 7 dias depois do comentário. Relê os posts (para guardar o id de quem comentou) e a IA escreve o direct só de quem comentou com
// conteúdo. Depois, saem pela rotina de sempre, no ritmo do dia.
const DM_SYSTEM = (quem) => `Você escreve directs do ${quem} para quem comentou num post e já recebeu a resposta pública dele.
Para cada comentário com conteúdo (opinião, relato, pergunta, discordância, quem respondeu), escreva "direct": uma mensagem privada curta (até 350 caracteres), em português do Brasil, em tom de conversa, citando o que a pessoa disse, chamando para a comunidade no WhatsApp, onde a conversa continua, e terminando com o marcador {comunidade} (vira o link).
Sem "olá, tudo bem?" genérico, sem vender nada, sem "!!!", sem urgência, sem repetir a resposta pública.
Deixe "direct" vazio para: só emoji, só marcação de amigo, elogio de uma ou duas palavras, spam, ofensa pesada ou algo sem conteúdo.`;
const DM_SCHEMA = { type: 'OBJECT', properties: { itens: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, direct: { type: 'STRING' } }, required: ['id'] } } }, required: ['itens'] };

// `projectId`: de que projeto são os posts (a configuração, o nome e o contexto da IA são dele).
async function catchUpDms({ postDays = 60, projectId = null } = {}) {
  const c = await getConfig(projectId);
  if (!c.dm_on) return { proposed: 0, skipped: 'direct desligado' };
  if (!await ai.ready('comentarios_direct')) return { proposed: 0, skipped: 'sem IA' };
  if (config.outstandConfigured) {
    const mine = await ourHandles();
    for (const post of (await watchedPosts({ days: postDays })).filter((p) => p.network === 'instagram')) {
      await fetchPost(post, mine);
      await new Promise((res) => setTimeout(res, process.env.NODE_ENV === 'test' ? 0 : 300));
    }
  }
  const { rows } = await db.query(
    `SELECT * FROM social_comments WHERE network = 'instagram' AND status IN ('enviada','simulada','respondida') AND dm_status IS NULL
        AND author_id IS NOT NULL AND coalesce(action, 'responder') = 'responder'
        AND coalesce(commented_at, created_at) > now() - ($1 || ' hours')::interval
      ORDER BY coalesce(commented_at, created_at) DESC, id DESC`, [String(DM_MAX_AGE_DAYS * 24)]);
  const team = new Set(c.team_handles.map(handleOf));
  const guests = new Map(); const seen = new Set(); const pick = [];
  for (const r of rows) {
    const who = handleOf(r.author_username);
    if (!who || team.has(who) || seen.has(who) || !String(r.text || '').trim()) continue;
    if (!guests.has(r.publication_id)) guests.set(r.publication_id, handleOf((await postContext(r.publication_id))?.guest_ig));
    if (guests.get(r.publication_id) === who) continue;
    if (await dmRecently(r.network, r.author_username, r.id)) continue;
    seen.add(who); pick.push(r);
  }
  let proposed = 0;
  for (let i = 0; i < pick.length; i += BATCH) {
    const part = pick.slice(i, i + BATCH);
    const brief = `Comentários (JSON):\n${JSON.stringify(part.map((r) => ({ id: String(r.id), usuario: r.author_username, texto: r.text, conversa: r.thread, resposta_dada: r.reply_text || undefined })))}`;
    const { data } = await ai.generateJson({ feature: 'comentarios_direct', system: DM_SYSTEM(whoOf(projectId)), parts: [{ text: brief }], schema: DM_SCHEMA, temperature: 0.7, timeoutMs: 90_000, attempts: 3 });
    const byId = new Map((data?.itens || []).map((it) => [String(it.id), it]));
    for (const r of part) {
      const dm = cleanDm(byId.get(String(r.id))?.direct);
      if (!dm) continue;
      const { rowCount } = await db.query("UPDATE social_comments SET dm_text = $2, dm_status = $3, updated_at = now() WHERE id = $1 AND dm_status IS NULL",
        [r.id, dm, c.mode === 'automatico' ? 'aprovada' : 'proposta']);
      proposed += rowCount;
    }
  }
  return { candidates: pick.length, proposed };
}

// Previsão de saída de cada resposta da fila (na ordem em que vão sair), para a aba "Na fila".
function estimate(rows, c, { now = new Date(), nextAt = null } = {}) {
  const gap = baseGap(c);
  let t = new Date(Math.max(now.getTime(), nextAt ? new Date(nextAt).getTime() : 0));
  const out = new Map();
  for (const r of rows) {
    for (let guard = 0; guard < 48 && !inWindow(c, t); guard += 1) { t = new Date(t.getTime() + 3600_000); t.setMinutes(0, 0, 0); }
    out.set(String(r.id), t);
    t = new Date(t.getTime() + gap);
  }
  return out;
}

// ---------------------------------------------------------------- ações da equipe
const ACTIONABLE = ['proposta', 'equipe', 'erro'];
// A equipe cuidou de comentários destes posts: o "precisa de você" do post sai do sino quando não sobra nenhum esperando por alguém.
async function settlePost(pubId) {
  const { rows: [left] } = await db.query("SELECT 1 FROM social_comments WHERE publication_id = $1 AND status = 'equipe' LIMIT 1", [pubId]);
  if (!left) await require('./notify').clearTopics({ entity: { type: 'publication', id: pubId }, topics: ['comentarios-equipe'] }).catch(() => {});
}
async function settleTeam(commentIds) {
  const ids = [].concat(commentIds || []).map(Number).filter(Number.isInteger);
  if (!ids.length) return;
  const { rows } = await db.query('SELECT DISTINCT publication_id AS id FROM social_comments WHERE id = ANY($1::bigint[]) AND publication_id IS NOT NULL', [ids]);
  for (const r of rows) await settlePost(r.id);
}
async function approve(ids, userId) {
  const { rowCount } = await db.query(
    `UPDATE social_comments SET status = 'aprovada', decided_by = $2, decided_at = now(), error = NULL, attempts = 0, updated_at = now(),
        dm_status = CASE WHEN dm_status = 'proposta' THEN 'aprovada' ELSE dm_status END
      WHERE id = ANY($1::bigint[]) AND status = ANY($3) AND coalesce(reply_text, '') <> ''`, [ids, userId, ACTIONABLE]);
  if (rowCount) await settleTeam(ids);
  return rowCount;
}
// Os comentários do recorte da tela (post e projetos escolhidos), para "Aprovar todas" e "Tentar de novo todas" mexerem só no que a
// pessoa está vendo e contando (antes, aprovava também as de outros projetos).
const scoped = (pubId, pids) => ({
  from: `social_comments c LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
          LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)`,
  where: `${pubId ? ' AND c.publication_id = $1' : ''}${inProject(pids)}`, args: pubId ? [pubId] : [],
});
async function approveAll({ userId, pubId = null, pids = null }) {
  const q = scoped(pubId, pids);
  const { rows } = await db.query(`SELECT c.id FROM ${q.from} WHERE c.status = 'proposta'${q.where}`, q.args);
  return approve(rows.map((r) => r.id), userId);
}
// "Tentar de novo" em massa: toda resposta que deu erro (com o texto pronto) volta para a fila, e o direct que deu erro também
// (o envio da resposta e o do direct são separados). Texto com defeito não volta: a IA escreve outro. Devolve { replies, dms, rewritten }.
async function retryAll({ userId, pubId = null, pids = null }) {
  const q = scoped(pubId, pids);
  const { rows } = await db.query(`SELECT c.id FROM ${q.from} WHERE c.status = 'erro' AND coalesce(c.reply_text, '') <> ''${q.where}`, q.args);
  const replies = rows.length ? await approve(rows.map((r) => r.id), userId) : 0;
  const { rows: dmRows } = await db.query(`SELECT c.id FROM ${q.from} WHERE c.dm_status = 'erro' AND coalesce(c.dm_text, '') <> ''${q.where}`, q.args);
  const { rowCount: dms } = dmRows.length
    ? await db.query("UPDATE social_comments SET dm_status = 'aprovada', dm_error = NULL WHERE id = ANY($1::bigint[]) AND dm_status = 'erro'", [dmRows.map((r) => r.id)])
    : { rowCount: 0 };
  const re = await recheckQueue({ projectId: pids, pubId });
  return { replies: replies - re.rewritten, dms: dms - re.dms, rewritten: re.rewritten };
}
// Texto escrito (ou editado) por alguém: vai para a fila. Só emoji = reação.
// dm: undefined = não mexe no direct; '' = sem direct; texto = o direct (só Instagram, e só se a pessoa não recebeu um há pouco).
async function setReply(id, text, userId, { dm } = {}) {
  const t = String(text || '').replace(/\r/g, '').trim().slice(0, REPLY_MAX);
  if (!t) return { error: 'Escreva a resposta.' };
  if (/\{[^{}]*\}/.test(t)) return { error: 'A resposta pública não leva marca como {comunidade}: ela sairia escrita assim. O link vai no direct.' };
  const action = /[\p{L}\p{N}]/u.test(t) ? 'responder' : 'reagir';
  const { rows: [row] } = await db.query('SELECT * FROM social_comments WHERE id = $1', [id]);
  if (!row) return { error: 'Comentário não encontrado.' };
  let dmText = row.dm_text; let dmStatus = row.dm_status;
  if (dm !== undefined && !['enviada', 'simulada'].includes(row.dm_status)) {
    const clean = row.network === 'instagram' ? cleanDm(dm) : null;
    if (clean && await dmRecently(row.network, row.author_username, row.id)) return { error: `@${row.author_username} já recebeu um direct nos últimos ${DM_PER_PERSON_DAYS} dias. Deixe o direct em branco.` };
    dmText = clean; dmStatus = clean ? 'aprovada' : null;
  } else if (dmStatus === 'proposta') dmStatus = 'aprovada';
  const { rowCount } = await db.query(
    `UPDATE social_comments SET reply_text = $2, action = $3, status = 'aprovada', decided_by = $4, decided_at = now(), error = NULL, attempts = 0, updated_at = now(),
        dm_text = $5, dm_status = $6, dm_error = NULL
      WHERE id = $1 AND status IN ('proposta','equipe','erro','aprovada','ignorada')`, [id, t, action, userId, dmText, dmStatus]);
  if (rowCount) await settleTeam([id]);
  return rowCount ? { ok: true } : { error: 'Este comentário já foi respondido.' };
}
// Tira só o direct (a resposta pública continua).
const skipDm = (id) => db.query("UPDATE social_comments SET dm_status = 'pulada', updated_at = now() WHERE id = $1 AND dm_status IN ('proposta','aprovada','erro')", [id]).then((r) => r.rowCount);
async function skip(id, userId) {
  const { rowCount } = await db.query(
    `UPDATE social_comments SET status = 'ignorada', dm_status = CASE WHEN dm_status IN ('proposta','aprovada','erro') THEN 'pulada' ELSE dm_status END, reason = coalesce(nullif(reason, ''), 'Sem resposta'), decided_by = $2, decided_at = now(), updated_at = now()
      WHERE id = $1 AND status IN ('proposta','equipe','erro','aprovada')`, [id, userId]);
  if (rowCount) await settleTeam([id]);
  return rowCount;
}
const unqueue = (id) => db.query("UPDATE social_comments SET status = 'proposta', updated_at = now() WHERE id = $1 AND status = 'aprovada'", [id]).then((r) => r.rowCount);
async function undo(id) {
  const { rows: [row] } = await db.query("SELECT * FROM social_comments WHERE id = $1 AND status IN ('enviada','simulada')", [id]);
  if (!row) return { error: 'Esta resposta não está mais publicada.' };
  if (row.status === 'enviada' && row.reply_id) {
    try { await require('./outstand').deleteReply({ postRef: row.post_ref, replyId: row.reply_id, platformPostId: row.platform_post_id }); } catch (err) {
      if (!/\(404\)/.test(String(err.message))) return { error: `Não deu para apagar agora: ${friendly(err)}` };
    }
  } else if (row.status === 'enviada') return { error: 'A rede não devolveu o código da resposta: apague pelo app.' };
  await db.query("UPDATE social_comments SET status = 'apagada', updated_at = now() WHERE id = $1", [id]);
  return { ok: true };
}

// ---------------------------------------------------------------- leitura para as telas
// Recorte: o comentário é do projeto do post (o corte manda; senão o episódio; senão a própria publicação). Ids inteiros conferidos aqui.
const inProject = (pids) => {
  if (!pids) return '';
  const ids = pids.map(Number).filter(Number.isInteger);
  return ` AND coalesce(cl.project_id, e.project_id, p.project_id) = ANY('{${ids.join(',')}}'::int[])`;
};

async function counts({ pubId = null, pids = null } = {}) {
  const { rows } = await db.query(
    `SELECT c.status, count(*)::int AS n FROM social_comments c
       LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
      WHERE true ${pubId ? 'AND c.publication_id = $1' : ''}${inProject(pids)} GROUP BY c.status`, pubId ? [pubId] : []);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.n]));
  return Object.fromEntries(Object.entries(VIEWS).map(([k, v]) => [k, v.statuses.reduce((s, st) => s + (by[st] || 0), 0)]));
}
// Contagem do que precisa de alguém (para o rótulo da aba): para aprovar + precisam de você.
async function pendingCount({ pids = null } = {}) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM social_comments c
       LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
      WHERE c.status IN ('proposta','equipe','erro')${inProject(pids)}`);
  return r.n;
}
async function list(view, { pubId = null, limit = 60, offset = 0, pids = null } = {}) {
  const v = VIEWS[view] || VIEWS.aprovar;
  const order = view === 'fila' ? 'c.decided_at NULLS LAST, c.id' : view === 'enviadas' ? 'c.sent_at DESC NULLS LAST, c.id DESC' : 'c.commented_at DESC NULLS LAST, c.id DESC';
  const params = [v.statuses];
  if (pubId) params.push(pubId);
  const { rows } = await db.query(
    `SELECT c.*, coalesce(cl.post_title, cl.title, p.title) AS post_title, g.name AS guest, e.number AS ep_number, p.clip_id, coalesce(p.cover_id, p.cover_ids[1]) AS thumb_cover, cv.updated_at AS thumb_at, u.name AS decided_by_name
       FROM social_comments c LEFT JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id) LEFT JOIN guests g ON g.id = e.guest_id LEFT JOIN users u ON u.id = c.decided_by
       LEFT JOIN episode_covers cv ON cv.id = coalesce(p.cover_id, p.cover_ids[1])
      WHERE c.status = ANY($1) ${pubId ? 'AND c.publication_id = $2' : ''}${inProject(pids)} ORDER BY ${order} LIMIT ${Math.min(200, limit) + 1} OFFSET ${Math.max(0, offset)}`, params);
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
// Posts com comentários acompanhados (filtro da tela).
async function postsWithComments({ pids = null } = {}) {
  const { rows } = await db.query(
    `SELECT p.id, coalesce(cl.post_title, cl.title, p.title) AS title, count(c.*)::int AS n
       FROM social_comments c JOIN episode_publications p ON p.id = c.publication_id LEFT JOIN episode_clips cl ON cl.id = p.clip_id
       LEFT JOIN episodes e ON e.id = coalesce(p.episode_id, cl.episode_id)
      WHERE true${inProject(pids)}
      GROUP BY p.id, cl.post_title, cl.title, p.title ORDER BY max(c.commented_at) DESC NULLS LAST LIMIT 200`);
  return rows;
}
async function ofPublication(pubId) {
  const n = await counts({ pubId });
  const { rows: [p] } = await db.query('SELECT ai_replies FROM episode_publications WHERE id = $1', [pubId]);
  return { on: Boolean(p?.ai_replies), counts: n, total: Object.values(n).reduce((a, b) => a + b, 0) };
}

module.exports = {
  retryAll, recheckQueue, KEY, SEND_KEY, NETWORKS, NETWORK_LABEL, MODES, DEFAULTS, VIEWS, EMOJIS, REPLY_MAX, SYSTEM,
  getConfig, setConfig, summary, watchedPosts, postContext, ingest, sweep, fromWebhook, classifyPublication, cleanReply,
  hourBR, inWindow, sendTick, estimate, friendly, approve, approveAll, setReply, skip, unqueue, undo,
  DM_KEY, DM_PER_PERSON_DAYS, sendTickAll, dmTickAll, eachProject, cleanDm, looksLikeCode, dmRecently, inviteAllowed, communityLink, catchUpDms, renderDm, dmTick, dmToday, skipDm, counts, pendingCount, list, postsWithComments, ofPublication,
};
