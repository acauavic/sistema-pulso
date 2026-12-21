// Notícias da saúde (Social > Notícias; carrosséis diários do pulso.news no Instagram do Pulso).
// 1. Toda manhã (NEWS_HOUR, Brasília) o Claude busca na web as notícias de saúde das últimas 24 h e sugere de 7 a 8.
//    Só entra notícia cujo link veio da própria busca (a IA não inventa endereço), e link já sugerido antes não volta.
// 2. A equipe aprova as que saem e escolhe o modelo (Manchete, Boletim, Dado) e a versão (curta: 3 slides; completa: 5).
// 3. Para cada aprovada, o trabalho 'noticia_carrossel' lê a matéria, o Claude escreve os slides e a legenda, a foto da matéria
//    vira o fundo da capa e os slides nascem como capas editáveis de um pedido de conteúdo (tipo carrossel, em revisão).
// 4. Na tela do carrossel: revisar no editor, e "Agendar" aprova o pedido e abre o Novo post com os slides, a legenda e a
//    automação NEWS (quem comentar recebe o link da newsletter no direct). Nada é publicado sem alguém agendar.
const db = require('../db/pool');
const config = require('../config');
const jobs = require('./jobs');
const claude = require('./claude');
const gemini = require('./gemini');

// Qual IA busca e escreve: o Claude quando há ANTHROPIC_API_KEY; sem ela, o Gemini (com a busca do Google).
const ai = () => (config.anthropicConfigured ? 'anthropic' : config.geminiConfigured ? 'gemini' : null);
const aiOn = () => Boolean(ai());
const OFF = 'A busca de notícias está desligada: falta a chave da IA no servidor (GEMINI_KEY ou ANTHROPIC_API_KEY).';
async function aiSearch({ system, prompt }) {
  if (ai() === 'anthropic') return claude.search({ system, prompt, maxUses: 8 });
  if (ai() === 'gemini') return { ...(await gemini.search({ system, prompt, feature: 'noticias_busca' })), results: [] };
  throw new Error(OFF);
}
async function aiJson({ system, prompt, schema }) {
  if (ai() === 'anthropic') return claude.json({ system, prompt, schema });
  if (ai() === 'gemini') return (await gemini.generateJson({ system, parts: [{ text: prompt }], schema: gemini.toGeminiSchema(schema), feature: 'noticias_carrossel', thinking: 'medium', temperature: 0.4 })).data;
  throw new Error(OFF);
}
const nd = require('./newsDesigns');
const fmt = require('../utils/format');

const TZ = 'America/Sao_Paulo';
const PER_DAY = 8; // quantas a busca sugere
const KEYWORD = 'NEWS';
const VERSIONS = { curta: { label: 'Curta', slides: 1, hint: '3 slides: capa, o resumo e a chamada' }, completa: { label: 'Completa', slides: 3, hint: '5 slides: capa, o que aconteceu, por que importa, o que muda e a chamada' } };
const MODELS = nd.MODELS;

const dayBR = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d); // AAAA-MM-DD
const hourBR = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d));
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Endereço comparável: sem #, sem utm_* e sem barra no fim (a busca e o texto da IA às vezes diferem nisso).
function normUrl(u) {
  try {
    const x = new URL(String(u).trim());
    x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/i.test(k)) x.searchParams.delete(k);
    return `${x.protocol}//${x.host.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}${x.search}`;
  } catch { return null; }
}

// ---------------------------------------------------------------- busca do dia
const SEARCH_SYSTEM = `Você é o editor de notícias do pulso.news, o perfil de notícias de saúde do Pulso, um podcast brasileiro sobre saúde, inovação, empreendedorismo e negócios na saúde. O público são médicos, gestores, empreendedores e profissionais da saúde no Brasil.
Seu trabalho é achar, com a busca na web, as notícias de saúde mais relevantes publicadas nas últimas 24 horas e devolver uma lista curta para a equipe aprovar.
Critérios: fato novo e verificável (decisão do Ministério da Saúde, da Anvisa, da ANS ou do CFM; estudo publicado; dado oficial; movimento de mercado na saúde; tecnologia que chegou ao uso). Prefira veículos jornalísticos sérios, órgãos oficiais e revistas científicas. Prefira o que afeta o Brasil; notícia de fora entra só quando muda algo aqui ou é muito grande. Varie os temas (saúde pública, pesquisa, mercado, tecnologia, regulação). Nada de fofoca, celebridade, promoção de produto, notícia sem fonte ou boato.
Só notícia publicada nas últimas 24 horas: nada de retrospectiva, resumo do ano, agenda, página de tag, de categoria ou de busca.
Nunca invente notícia, título, data ou endereço: use só o que a busca trouxe, com o link exato da matéria.`;

function searchPrompt(day, recentTitles) {
  return `Hoje é ${day}. Busque as notícias de saúde publicadas nas últimas 24 horas e escolha as ${PER_DAY} melhores para o pulso.news.
${recentTitles.length ? `Já sugerimos estas nos últimos dias (não repita o mesmo fato):\n${recentTitles.map((t) => `- ${t}`).join('\n')}\n` : ''}
Responda só com um bloco JSON neste formato, sem texto antes ou depois:
{"noticias":[{"url":"link exato da matéria","titulo":"título como o veículo publicou","fonte":"nome do veículo","publicada_em":"AAAA-MM-DD","resumo":"2 ou 3 frases com o fato, quem, quanto e quando","por_que":"1 frase: por que interessa a quem trabalha com saúde","editoria":"até 3 palavras, ex.: Saúde pública","numero":"o dado principal em até 8 caracteres (ex.: 37%, 1.200, R$ 2 bi) ou vazio"}]}`;
}

function parseList(text) {
  const t = String(text || '');
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return [];
  try { const j = JSON.parse(t.slice(a, b + 1)); return Array.isArray(j.noticias) ? j.noticias : []; } catch { return []; }
}

const itemOf = (n, url, hitTitle = '') => ({
  url, title: clean(n.titulo || hitTitle, 300) || clean(hitTitle, 300), source: clean(n.fonte, 80) || new URL(url).hostname.replace(/^www\./, ''),
  summary: clean(n.resumo, 700), why: clean(n.por_que, 300), kicker: clean(n.editoria, 40), number: clean(n.numero, 12),
  published_at: /^\d{4}-\d{2}-\d{2}$/.test(String(n.publicada_em || '')) ? `${n.publicada_em}T12:00:00-03:00` : null,
});

// Junta o que a IA escolheu com o que a busca trouxe de verdade: link fora da busca é descartado.
function pickVerified(list, results) {
  const found = new Map(results.map((r) => [normUrl(r.url), r]));
  const seen = new Set(); const out = [];
  for (const n of list) {
    const key = normUrl(n.url);
    const hit = key && found.get(key);
    if (!hit || seen.has(key)) continue;
    seen.add(key);
    out.push(itemOf(n, hit.url, hit.title));
  }
  return out;
}

// Mesma notícia? Metade das palavras de 4 letras ou mais do título mais curto aparecem no outro (sem acento, sem caixa).
const words = (t) => new Set(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{4,}/g) || []);
function sameStory(a, b) {
  const A = words(a); const B = words(b);
  if (!A.size || !B.size) return false;
  const common = [...A].filter((w) => B.has(w)).length;
  return common / Math.min(A.size, B.size) >= 0.5;
}

// Data de publicação que a página declara (meta article:published_time, itemprop ou JSON-LD), quando declara.
function publishedOf(html) {
  const h = String(html).slice(0, 300_000);
  const m = h.match(/<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|og:article:published_time|datePublished|date|pubdate)["'][^>]*content=["']([^"']+)["']/i)
    || h.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["'](?:article:published_time|datePublished)["']/i)
    || h.match(/"datePublished"\s*:\s*"([^"]+)"/i);
  const d = m && new Date(m[1]);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

// O Studio abre cada link (seguindo o redirecionamento até a matéria): só entra a página que existe, cujo título bate com o
// que a IA disse e que não é velha. Guarda o endereço final (a IA às vezes devolve um link do Google que expira) e a foto.
async function checkPages(items, day) {
  const lp = require('./linkPreview');
  const oldest = new Date(`${day}T00:00:00-03:00`).getTime() - 2 * 86_400_000;
  const out = []; const seen = new Set();
  for (const n of items) {
    let res;
    try { res = await lp.fetchBytes(n.url, { maxBytes: 1_500_000 }); } catch { continue; }
    if (!res || res.status >= 400 || !/html/i.test(String(res.headers?.['content-type'] || 'text/html'))) continue;
    const html = res.body.toString('utf8');
    const finalUrl = res.url || n.url;
    const page = lp.parse(html, finalUrl);
    if (!sameStory(page.title, n.title)) continue;
    const when = publishedOf(html);
    if (when && when.getTime() < oldest) continue;
    const key = normUrl(finalUrl);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ ...n, url: n.url.includes('grounding-api-redirect') || normUrl(n.url) !== key ? finalUrl : n.url, image: page.image || null, published_at: when ? when.toISOString() : n.published_at });
  }
  return out;
}

// Roda a busca de um projeto num dia. trigger 'manual' ("Buscar de novo") refaz mesmo que o dia já tenha rodada.
async function fetchDay(projectId, { trigger = 'rotina', userId = null, day = dayBR(), force = false } = {}) {
  const { rows: [run] } = await db.query(
    `INSERT INTO news_runs (project_id, day, status, trigger, started_by) VALUES ($1,$2,'buscando',$3,$4)
     ON CONFLICT (project_id, day) DO UPDATE SET status = 'buscando', trigger = $3, started_by = $4, started_at = now(), finished_at = NULL, error = NULL
       WHERE news_runs.status <> 'buscando' OR news_runs.started_at < now() - interval '15 minutes' OR $5
     RETURNING *`, [projectId, day, trigger, userId, force]);
  if (!run) return { busy: true };
  try {
    const { rows: recent } = await db.query("SELECT title FROM news_items WHERE project_id = $1 AND day > $2::date - 4 ORDER BY id DESC LIMIT 40", [projectId, day]);
    const { text, results } = await aiSearch({ system: SEARCH_SYSTEM, prompt: searchPrompt(day, recent.map((r) => r.title)) });
    const list = parseList(text);
    const seen = new Set();
    const candidates = results.length ? pickVerified(list, results) // Claude: só o que a busca trouxe
      : list.filter((n) => { const k = normUrl(n.url); if (!k || seen.has(k)) return false; seen.add(k); return true; }).map((n) => itemOf(n, String(n.url).trim()));
    const items = await checkPages(candidates.slice(0, PER_DAY + 4), day);
    let found = 0;
    for (const n of items.slice(0, PER_DAY + 2)) {
      const { rowCount } = await db.query(
        `INSERT INTO news_items (project_id, day, title, source, url, summary, why, kicker, number, published_at, image_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (project_id, url) DO NOTHING`,
        [projectId, day, n.title, n.source, n.url, n.summary || null, n.why || null, n.kicker || null, n.number || null, n.published_at, n.image || null]);
      found += rowCount;
    }
    await db.query("UPDATE news_runs SET status = 'pronta', found = $3, finished_at = now() WHERE project_id = $1 AND day = $2", [projectId, day, found]);
    jobs.enqueue('noticia_imagens', { refId: projectId, payload: { day } }).catch(() => {}); // a foto de cada matéria, em segundo plano
    if (found) {
      await require('./notify').notify({
        type: 'noticias', broadcast: true, projectId, title: `${found === 1 ? '1 notícia da saúde' : `${found} notícias da saúde`} para aprovar`,
        body: 'Escolha as que viram carrossel hoje no pulso.news.', url: '/social/noticias', dedupe: `noticias-${projectId}-${day}-${trigger}`,
      }).catch((err) => console.warn('notícias: aviso não saiu:', err.message));
    }
    return { found };
  } catch (err) {
    await db.query("UPDATE news_runs SET status = 'erro', error = $3, finished_at = now() WHERE project_id = $1 AND day = $2", [projectId, day, clean(err.message, 300)]);
    throw err;
  }
}

// Rotina (de 10 em 10 minutos): na hora marcada, uma busca por dia em cada projeto que usa as notícias.
async function tick(now = new Date()) {
  if (!aiOn() || hourBR(now) < config.anthropic.hour) return [];
  const day = dayBR(now);
  const { rows } = await db.query(
    `SELECT p.id FROM projects p WHERE p.active AND (p.modules->>'noticias')::boolean
        AND NOT EXISTS (SELECT 1 FROM news_runs r WHERE r.project_id = p.id AND r.day = $1)`, [day]);
  const out = [];
  for (const p of rows) out.push(await fetchDay(p.id, { day }).catch((err) => { console.error(`notícias do projeto ${p.id}:`, err.message); return { error: err.message }; }));
  return out;
}

// Foto de cada matéria (og:image), só o endereço: baixar fica para a hora de gerar o carrossel.
async function fillImages({ day, projectId }) {
  const lp = require('./linkPreview');
  const { rows } = await db.query('SELECT id, url FROM news_items WHERE project_id = $1 AND day = $2 AND image_url IS NULL', [projectId, day]);
  for (const n of rows) {
    const p = await lp.preview(n.url).catch(() => null);
    if (p?.image) await db.query('UPDATE news_items SET image_url = $2 WHERE id = $1', [n.id, p.image]);
  }
}
jobs.register('noticia_busca', async (job) => fetchDay(job.ref_id, { trigger: 'manual', userId: job.payload?.userId || null, force: true }), {
  onError: async (job, err) => { await db.query("UPDATE news_runs SET status = 'erro', error = $2, finished_at = now() WHERE project_id = $1 AND status = 'buscando'", [job.ref_id, clean(err.message, 300)]); },
});
jobs.register('noticia_imagens', async (job) => fillImages({ day: job.payload.day, projectId: job.ref_id }));

// ---------------------------------------------------------------- tela
async function day(projectIds, d = dayBR()) {
  const ids = (projectIds || []).map(Number);
  const [{ rows: items }, { rows: runs }, { rows: days }] = await Promise.all([
    db.query(`SELECT n.*, to_char(n.day, 'YYYY-MM-DD') AS day, r.status AS request_status FROM news_items n LEFT JOIN content_requests r ON r.id = n.request_id
               WHERE n.project_id = ANY($1::int[]) AND n.day = $2 ORDER BY CASE n.status WHEN 'sugerida' THEN 0 WHEN 'aprovada' THEN 1 ELSE 2 END, n.id`, [ids, d]),
    db.query('SELECT * FROM news_runs WHERE project_id = ANY($1::int[]) AND day = $2', [ids, d]),
    db.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM news_items WHERE project_id = ANY($1::int[]) GROUP BY day ORDER BY day DESC LIMIT 14", [ids]),
  ]);
  return { day: d, items, run: runs[0] || null, days, configured: aiOn() };
}

const get = async (id) => (await db.query("SELECT *, to_char(day, 'YYYY-MM-DD') AS day FROM news_items WHERE id = $1", [id])).rows[0] || null;

async function discard(item, userId, undo = false) {
  await db.query("UPDATE news_items SET status = $2, decided_by = $3, decided_at = now(), updated_at = now() WHERE id = $1 AND request_id IS NULL",
    [item.id, undo ? 'sugerida' : 'descartada', userId]);
}

// Aprovar = escolher modelo e versão e pedir o carrossel (em segundo plano). Pedir de novo refaz os slides.
async function approve(item, { model, version, userId }) {
  if (!MODELS[model]) throw new Error('Escolha o modelo do carrossel.');
  if (item.request_id && await inPost(item.request_id)) throw new Error('Este carrossel já está num post (em revisão, agendado ou publicado). Cancele o post antes de refazer.');
  if (MODELS[model].single) version = 'curta'; // post único: a versão não se aplica
  if (!VERSIONS[version]) throw new Error('Escolha a versão do carrossel.');
  if (!aiOn()) throw new Error(OFF);
  await db.query(
    `UPDATE news_items SET status = 'aprovada', model = $2, version = $3, gen_status = 'gerando', gen_error = NULL, decided_by = $4, decided_at = now(), updated_at = now() WHERE id = $1`,
    [item.id, model, version, userId]);
  return jobs.enqueue('noticia_carrossel', { refId: item.id, payload: { userId }, createdBy: userId, maxAttempts: 2 });
}

// Os slides do pedido já estão num post que vale (em revisão, agendado, saindo ou no ar)? Refazer apagaria as imagens dele.
async function inPost(requestId) {
  const { rows: [r] } = await db.query(
    `SELECT 1 FROM episode_publications p WHERE p.status IN ('revisao', 'agendado', 'enviando', 'publicado', 'parcial')
        AND p.cover_ids && (SELECT coalesce(array_agg(id), '{}') FROM episode_covers WHERE request_id = $1) LIMIT 1`, [requestId]);
  return Boolean(r);
}

// ---------------------------------------------------------------- carrossel
const WRITE_SYSTEM = `Você escreve os carrosséis do pulso.news, o perfil de notícias de saúde do Pulso no Instagram. Público: médicos, gestores e empreendedores da saúde no Brasil.
Tom: direto, sério e claro, como um bom jornal. Português do Brasil. Frases curtas. Sem emoji, sem exclamação, sem "imperdível", sem superlativo vazio, sem urgência falsa, sem pergunta retórica para prender.
Evite marcas de texto feito por IA: travessão a cada frase, listas de três por hábito, frase de efeito no fim do parágrafo, "vale lembrar", "em suma", "não é só X, é Y", "neste cenário", "é importante destacar".
Use só fatos que estão na matéria (números, nomes, datas). Se a matéria não diz, não escreva. Atribua o que é opinião ou estimativa a quem disse.`;

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['titulo_capa', 'editoria', 'numero', 'slides', 'legenda'],
  properties: {
    titulo_capa: { type: 'string', description: 'Título da capa, até 90 caracteres, com o fato principal' },
    editoria: { type: 'string', description: 'Até 3 palavras' },
    numero: { type: 'string', description: 'O dado principal, até 8 caracteres, ou vazio' },
    slides: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['rotulo', 'numero', 'titulo', 'texto'],
        properties: {
          rotulo: { type: 'string', description: 'Até 3 palavras, ex.: O que aconteceu' },
          numero: { type: 'string', description: 'Um dado em destaque, até 8 caracteres, em no máximo um slide do post (o que mais pesa); nos outros, vazio' },
          titulo: { type: 'string', description: 'Frase curta que acompanha o número, até 60 caracteres, ou vazio' },
          texto: { type: 'string', description: 'Até 260 caracteres' },
        },
      },
    },
    legenda: { type: 'string', description: 'Legenda do post: 2 a 4 parágrafos curtos, até 900 caracteres, terminando com a linha "Fonte: <veículo>". Sem hashtags, sem pedir para comentar (a chamada vai à parte).' },
  },
};

function writePrompt(item, version, articleText, model) {
  const n = VERSIONS[version].slides;
  const single = Boolean(MODELS[model]?.single);
  return `Notícia aprovada para o pulso.news.
Título: ${item.title}
Veículo: ${item.source}
Link: ${item.url}
Resumo da busca: ${item.summary || '(sem resumo)'}
Por que interessa: ${item.why || '(não informado)'}

${articleText ? `Texto da matéria (pode estar incompleto):\n"""\n${articleText}\n"""` : 'Não foi possível ler a matéria: use só o título e o resumo acima e não acrescente nenhum dado.'}

${single ? 'É um post único (uma imagem só): o que importa é o título da capa, curto e forte, e a legenda, que conta a notícia. Em slides, escreva 1 slide com o resumo do fato.' : `Escreva o carrossel na versão ${version}: exatamente ${n} slide${n > 1 ? 's' : ''} de miolo${n === 1 ? ' (o resumo do fato e por que importa)' : ' (1: o que aconteceu; 2: por que importa, com o número se houver; 3: o que muda na prática)'}. A capa e a chamada final já são do modelo; não as escreva nos slides.`}`;
}

const decode = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

// A página da matéria: o texto para o Claude (só o que está em <p>; até ~12 mil caracteres) e o crédito da foto, quando a página diz.
async function articlePage(url) {
  try {
    const res = await require('./linkPreview').fetchBytes(url, { maxBytes: 1_500_000 });
    if (!res || res.status >= 400) return { text: '', credit: '' };
    const html = res.body.toString('utf8');
    const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => decode(m[1])).filter((p) => p.length > 60);
    return { text: paras.join('\n').slice(0, 12_000), credit: creditOf(html), image: bestImage(html, res.url || url) };
  } catch { return { text: '', credit: '', image: null }; }
}
const articleText = async (url) => (await articlePage(url)).text;

// A foto do compartilhamento (og:image) costuma vir pequena; a mesma foto aparece maior no corpo da matéria (<img> com width
// e height, ou srcset). Fica a maior versão com a mesma proporção (até 2400 px de largura, o que a capa usa), senão a og:image.
function bestImage(html, pageUrl) {
  const h = String(html).slice(0, 600_000);
  const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}=["']([^"']+)["']`, 'i')) || [])[1];
  const abs = (u) => { try { const x = new URL(u.replace(/&amp;/g, '&'), pageUrl); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
  const metaOf = (prop) => { const t = h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i')); return t ? attr(t[0], 'content') : null; };
  const og = metaOf('og:image') || metaOf('og:image:secure_url') || metaOf('twitter:image');
  const ow = Number(metaOf('og:image:width')) || 0; const oh = Number(metaOf('og:image:height')) || 0;
  if (!og || !ow || !oh) return og ? abs(og) : null;
  const ratio = ow / oh; const cands = [];
  for (const m of h.matchAll(/<img\b[^>]*>/gi)) {
    const t = m[0]; const w = Number(attr(t, 'width')); const hh = Number(attr(t, 'height'));
    if (!w || !hh || Math.abs(w / hh - ratio) / ratio > 0.06) continue;
    const src = attr(t, 'src'); if (src) cands.push({ url: src, w });
    for (const part of String(attr(t, 'srcset') || attr(t, 'srcSet') || '').split(',')) {
      const [u, d] = part.trim().split(/\s+/); const n = Number(String(d || '').replace(/w$/, ''));
      if (u && n) cands.push({ url: u, w: n });
    }
  }
  const bigger = cands.filter((c) => c.w > ow).sort((a, b) => a.w - b.w);
  const pick = bigger.find((c) => c.w >= 1600 && c.w <= 2400) || bigger.filter((c) => c.w <= 2400).pop() || bigger[0];
  return abs(pick ? pick.url : og);
}

// "Foto: Fernando Frazão/Agência Brasil" na descrição da imagem (og:image:alt, twitter:image:alt) ou na legenda (figcaption).
function creditOf(html) {
  const metas = [...html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image:alt|twitter:image:alt)["'][^>]*>/gi)].map((m) => (m[0].match(/content=["']([^"']*)["']/i) || [])[1] || '');
  const caps = [...html.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi)].map((m) => m[1]);
  for (const t of [...metas, ...caps]) {
    const m = decode(t).match(/(?:(?:Fotos?|Imagem|Crédito)\s*:|©)\s*([^|\n]{3,80})/i);
    if (m) return clean(m[1].replace(/[.\s]+$/, ''), 80);
  }
  return '';
}

// Foto de agência que só licencia para o veículo, "Reprodução" (tirada da TV, de rede social, de outro site) ou
// "proibida reprodução" no crédito: não vai para o pulso.news.
const RESTRICTED = /proibida|reprodu[çc][ãa]o|tv globo|reuters|\bafp\b|\bap photo\b|associated press|getty|\befe\b|folhapress|estadão conteúdo|shutterstock/i;
const restricted = (credit) => RESTRICTED.test(String(credit || ''));

// A imagem é um card de texto ou um logotipo (fundo de uma cor só), e não uma foto? Fotos ficam abaixo de 15% numa cor; cards passam de 80%.
async function isGraphic(buffer) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const im = await loadImage(buffer); const c = createCanvas(64, 64); const x = c.getContext('2d');
  x.drawImage(im, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data; const count = new Map();
  for (let i = 0; i < d.length; i += 4) { const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4); count.set(k, (count.get(k) || 0) + 1); }
  return Math.max(...count.values()) / 4096 > 0.35;
}

async function photoOf(item, requestId, url = item.image_url) {
  if (!url) return null;
  try {
    const res = await require('./linkPreview').fetchBytes(url, { accept: 'image/*', maxBytes: 12 * 1024 * 1024 });
    if (!res || res.status >= 400 || !res.body?.length) return null;
    if (await isGraphic(res.body)) return { graphic: true };
    const frame = await require('./coverStore').addCustomImage(null, { buffer: res.body, requestId, analyze: true }); // lê os rostos quando o Gemini está ligado
    if (frame.error) return null;
    return { ref: `f${frame.id}`, w: frame.width, h: frame.height, frame, faces: frame.analysis?.rostos || [] };
  } catch { return null; }
}

const dateLabel = (d) => { const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}.${m}.${y}`; };

// Um número em destaque por post: com vários, fica o do slide "por que importa" (o 2º) ou o primeiro que houver; os outros
// slides perdem o número e a frase que o acompanhava vira o título deles.
function oneNumber(slides) {
  const keep = slides[1]?.number ? 1 : slides.findIndex((s) => s.number);
  return slides.map((s, i) => (i === keep || !s.number ? s : { ...s, number: '' }));
}

// Monta os slides do modelo a partir do texto escrito (função pura: a tela e os testes usam).
function slidesFor(item, written, model, photo, credit = '') {
  const number = clean(written.numero, 12);
  return nd.buildCarousel(model, {
    headline: clean(written.titulo_capa, 160) || item.title,
    kicker: clean(written.editoria, 40) || item.kicker || 'Saúde', source: item.source, date: dateLabel(item.day), credit: photo ? credit : '',
    number: number || item.number || '', keyword: KEYWORD, photo,
    slides: oneNumber((written.slides || []).slice(0, VERSIONS[item.version || 'completa'].slides).map((s) => ({ label: clean(s.rotulo, 40) || 'O que aconteceu', number: clean(s.numero, 12), title: clean(s.titulo, 90), text: clean(s.texto, 400) }))),
  });
}

async function generate(itemId, { userId = null } = {}) {
  const item = await get(itemId);
  if (!item || item.status !== 'aprovada') return null;
  const store = require('./coverStore');
  const page = await articlePage(item.url);
  const written = await aiJson({ system: WRITE_SYSTEM, prompt: writePrompt(item, item.version, page.text, item.model), schema: SCHEMA });
  // o pedido de conteúdo é o dono do carrossel: projeto, revisão e o caminho de publicar que já existe
  let requestId = item.request_id;
  if (!requestId) {
    const { rows: [r] } = await db.query(
      `INSERT INTO content_requests (kind, title, briefing, status, created_by, project_id) VALUES ('carrossel', $1, $2, 'revisao', $3, $4) RETURNING id`,
      [clean(`Notícia: ${item.title}`, 200), `pulso.news · ${item.source} · ${item.url}`, userId, item.project_id]);
    requestId = r.id;
    await db.query('UPDATE news_items SET request_id = $2 WHERE id = $1', [item.id, requestId]); // nova tentativa do trabalho reaproveita o pedido
  } else {
    if (await inPost(requestId)) throw new Error('Este carrossel já está num post: cancele o post antes de refazer.');
    await db.query("UPDATE content_requests SET status = 'revisao', updated_at = now() WHERE id = $1", [requestId]);
    await db.query("DELETE FROM episode_covers WHERE request_id = $1 AND kind = 'carousel'", [requestId]);
  }
  const warnings = [];
  const blocked = restricted(page.credit);
  if (blocked) warnings.push(`A foto da matéria tem reprodução restrita (${page.credit}): a capa saiu sem foto. Se quiser uma, ponha no editor, em Foto e fundo.`);
  const found = blocked ? null : await photoOf(item, requestId, page.image || item.image_url);
  if (found?.graphic || blocked) {
    if (found?.graphic) warnings.push('A imagem da matéria era um card com texto, não uma foto: a capa saiu sem foto. Se quiser uma, ponha no editor, em Foto e fundo.');
    await db.query('UPDATE news_items SET image_url = NULL WHERE id = $1', [item.id]);
  }
  let photo = found?.graphic ? null : found;
  if (photo && nd.tooSmall(item.model, photo)) {
    warnings.push(`A foto da matéria é pequena demais (${photo.w}×${photo.h}) e ficaria borrada: a capa saiu sem foto. Ponha uma maior no editor, em Foto e fundo.`);
    await db.query('UPDATE news_items SET image_url = NULL WHERE id = $1', [item.id]);
    photo = null;
  }
  const slides = slidesFor(item, written, item.model, photo, page.credit);
  const buffers = photo ? await store.imageBuffers([{ ref: photo.ref, storage_key: photo.frame.storage_key }], [photo.ref]) : {};
  for (const [i, s] of slides.entries()) {
    const res = await store.render(s.spec, buffers, {});
    warnings.push(...s.issues);
    await store.insertCover(null, { kind: 'carousel', spec: s.spec, ctx: {}, lint: res.lint, label: i === 0 ? 'Capa' : i === slides.length - 1 ? 'Chamada NEWS' : clean(written.slides?.[i - 1]?.rotulo, 40) || `Slide ${i + 1}`, group: `noticia-${item.id}`, position: i, requestId }, res, userId);
  }
  await db.query("UPDATE news_items SET request_id = $2, caption = $3, gen_status = 'pronto', gen_error = $4, updated_at = now() WHERE id = $1",
    [item.id, requestId, String(written.legenda || '').trim().slice(0, 2200), warnings.length ? warnings.join(' ') : null]);
  return { requestId, slides: slides.length };
}

jobs.register('noticia_carrossel', async (job) => {
  const out = await generate(job.ref_id, { userId: job.payload?.userId || null });
  if (out) {
    const item = await get(job.ref_id);
    await require('./notify').notify({ type: 'noticias', users: [job.payload?.userId], projectId: item.project_id, title: 'Carrossel pronto para revisar', body: clean(item.title, 140), url: `/social/noticias/carrossel/${out.requestId}` }).catch(() => {});
  }
}, {
  onError: async (job, err) => {
    await db.query("UPDATE news_items SET gen_status = 'erro', gen_error = $2, updated_at = now() WHERE id = $1", [job.ref_id, clean(err.message, 300)]);
  },
});

// O carrossel de um pedido: a notícia, os slides em ordem e a legenda.
async function carousel(requestId) {
  const { rows: [item] } = await db.query("SELECT n.*, to_char(n.day, 'YYYY-MM-DD') AS day, r.status AS request_status, r.project_id AS request_project FROM news_items n JOIN content_requests r ON r.id = n.request_id WHERE n.request_id = $1", [requestId]);
  if (!item) return null;
  const { rows: slides } = await db.query("SELECT id, label, position, updated_at, approved, lint FROM episode_covers WHERE request_id = $1 AND kind = 'carousel' ORDER BY position", [requestId]);
  return { item, slides };
}

// "Agendar": aprova o pedido (os slides passam a valer para publicar) e devolve o endereço do Novo post já preenchido.
async function readyToPost(requestId) {
  await db.query("UPDATE content_requests SET status = 'aprovado', approved_at = coalesce(approved_at, now()), updated_at = now() WHERE id = $1", [requestId]);
  await db.query("UPDATE episode_covers SET approved = true WHERE request_id = $1 AND kind = 'carousel'", [requestId]);
  return `/social/novo?noticia=${requestId}`;
}

// O que o Novo post precisa para nascer preenchido: slides, legenda, chamada do Instagram e a automação NEWS.
async function postDraft(requestId) {
  const c = await carousel(requestId);
  if (!c || c.item.request_status !== 'aprovado') return null;
  const linkSet = await require('./commentAutomation').links(c.item.project_id);
  return {
    requestId, projectId: c.item.project_id, title: clean(c.item.title, 100), coverIds: c.slides.map((s) => s.id), description: c.item.caption || '',
    cta: `Comente ${KEYWORD} e receba no direct o link da newsletter do pulso.news.`, keyword: KEYWORD,
    message: 'Oi, aqui está o link para assinar a newsletter do pulso.news: {newsletter}', newsletterOk: Boolean(linkSet.newsletter),
  };
}

// Quantas buscas manuais um projeto já pediu hoje (cada uma é uma busca paga no Claude).
const MANUAL_PER_DAY = 3;
async function manualToday(projectId) {
  const { rows: [r] } = await db.query(
    "SELECT count(*)::int AS n FROM jobs WHERE kind = 'noticia_busca' AND ref_id = $1 AND created_at >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')", [projectId]);
  return r.n;
}

module.exports = { oneNumber, ai, aiOn, sameStory, checkPages, publishedOf, MANUAL_PER_DAY, manualToday, inPost, KEYWORD, PER_DAY, VERSIONS, MODELS, dayBR, hourBR, normUrl, parseList, pickVerified, fetchDay, tick, fillImages, day, get, discard, approve, generate, slidesFor, carousel, readyToPost, postDraft, articleText, articlePage, bestImage, creditOf, restricted, isGraphic, SCHEMA };
