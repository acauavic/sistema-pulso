// Dossiê do convidado: quem é a pessoa, a história dela, o que ela defende e o que promete o episódio, tirado da própria conversa
// (a transcrição do episódio ou, enquanto ela não existe, as falas dos cortes já enviados) e do cadastro. Fica em
// episode_metadata.guest_brief e entra em todo pedido de texto (corte, capa, descrição, chamada, ideia, direct): sem ele a IA só
// sabe o nome do convidado e escreve um texto que serviria para qualquer pessoa.
//   { quem, credenciais[], historia[], teses[], numeros[{valor, contexto}], publico, promessa, buscas[], expressoes[], cuidado,
//     source: 'episodio' | 'cortes', chars, by: 'ia' | 'equipe', updated_at }
const db = require('../db/pool');
const ai = require('./ai');
const L = require('./platformLimits');

const MIN_CHARS = 1500; // menos que isso não dá para dizer quem é a pessoa
const MAX_CHARS = 110_000; // ~1h30 de conversa
const str = { type: 'STRING' }; const list = { type: 'ARRAY', items: str };
const SCHEMA = {
  type: 'OBJECT', required: ['quem', 'historia', 'teses', 'publico', 'promessa', 'buscas'],
  properties: {
    quem: str, credenciais: list, historia: list, teses: list,
    numeros: { type: 'ARRAY', items: { type: 'OBJECT', required: ['valor', 'contexto'], properties: { valor: str, contexto: str } } },
    publico: str, promessa: str, buscas: list, expressoes: list, cuidado: str,
  },
};

const SYSTEM = `Você prepara o dossiê de um convidado de podcast para a equipe que vai escrever títulos, capas, legendas e chamadas.
Quem vai ler os textos NÃO conhece o convidado: o dossiê existe para que cada texto diga algo que só vale para ESTA pessoa.
Use só o que está na conversa e no cadastro. Não invente cargo, número, empresa, data nem resultado. Na dúvida, deixe de fora.

Campos:
- quem: UMA linha, até 16 palavras, que explica a pessoa a um desconhecido: o que ela faz e o que a torna digna de ser ouvida (ex.: "ginecologista há 40 anos, o primeiro médico a falar de saúde da mulher na TV aberta"). Sem adjetivo vazio ("renomado", "referência", "especialista" sozinho).
- credenciais: até 4 provas curtas de autoridade que foram DITAS (cargo, formação, tempo de carreira, resultado, tamanho do negócio ou da audiência).
- historia: de 3 a 6 marcos da trajetória, em ordem, uma frase curta cada, com o detalhe concreto que foi dito (ano, cidade, valor, nome do lugar, o que deu errado). É a matéria-prima dos ganchos: prefira viradas, perdas, decisões difíceis e começos improváveis.
- teses: de 3 a 6 ideias que a pessoa DEFENDE e que contrariam o senso comum ou incomodam alguém, cada uma em uma frase, perto das palavras dela.
- numeros: até 8 números que ela disse e que impressionam ou provam algo (valor = o número como foi dito; contexto = o que ele mede).
- publico: para quem essa conversa mais serve e que dor ou desejo dessa pessoa ela toca, em uma frase.
- promessa: UMA frase, até 22 palavras, do que alguém ganha vendo o episódio inteiro, abrindo uma curiosidade que só o episódio responde (ex.: "ele conta por que fechou três clínicas antes de entender o que o paciente compra"). Nada de "conversa imperdível" ou "muitos aprendizados".
- buscas: de 6 a 10 termos ou perguntas que alguém digitaria no YouTube, no Google ou no TikTok para achar o assunto desta conversa, do jeito que as pessoas escrevem (ex.: "reposição hormonal engorda", "como abrir clínica").
- expressoes: até 5 expressões, bordões ou comparações próprias da pessoa, literais.
- cuidado: o que os textos NÃO devem prometer ou afirmar por ela (cura, resultado garantido, ataque a alguém, tema delicado). Vazio se não houver.

Português do Brasil, sem emoji, sem ponto de exclamação.`;

const clean = (s, max = 240) => L.fitWords(L.tidy(String(s ?? '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/!+/g, '').replace(/^["“”'\s-]+|["“”'\s]+$/g, '')), max);
const cleanList = (v, n, max) => [...new Set((Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => clean(x, max)).filter(Boolean))].slice(0, n);
const digits = (s) => String(s || '').replace(/\D/g, '');
const fold = (s) => String(s || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Confere e limita o que veio (da IA ou da equipe). `text`: a conversa; com ela, número que ninguém disse sai.
function normalize(raw, text = null) {
  const said = (v) => { const d = digits(v); return !text || !d || fold(text).replace(/[.\s]/g, '').includes(d) || fold(text).includes(fold(v)); };
  const numbers = (Array.isArray(raw?.numeros) ? raw.numeros : []).map((n) => ({ valor: clean(n?.valor, 30), contexto: clean(n?.contexto, 120) }))
    .filter((n) => n.valor && n.contexto && said(n.valor)).slice(0, 8);
  return {
    quem: clean(raw?.quem, 160), credenciais: cleanList(raw?.credenciais, 4, 90), historia: cleanList(raw?.historia, 6, 200), teses: cleanList(raw?.teses, 6, 200),
    numeros: numbers, publico: clean(raw?.publico, 220), promessa: clean(raw?.promessa, 200), buscas: cleanList(raw?.buscas, 10, 60).map((b) => b.toLocaleLowerCase('pt-BR')),
    expressoes: cleanList(raw?.expressoes, 5, 90), cuidado: clean(raw?.cuidado, 240),
  };
}
const empty = (b) => !b || !(b.quem || (b.historia || []).length || (b.teses || []).length);

// O que há para ler: a transcrição do episódio; sem ela, as falas dos cortes já enviados.
async function material(episodeId) {
  const { rows: [tr] } = await db.query('SELECT text FROM episode_transcripts WHERE episode_id = $1', [episodeId]);
  if (tr?.text && tr.text.length >= MIN_CHARS) return { text: tr.text.slice(0, MAX_CHARS), source: 'episodio', chars: tr.text.length };
  const { rows } = await db.query("SELECT transcript FROM episode_clips WHERE episode_id = $1 AND coalesce(transcript, '') <> '' ORDER BY id", [episodeId]);
  const seen = new Set(); const parts = [];
  for (const r of rows) { const k = fold(r.transcript).slice(0, 160); if (!seen.has(k)) { seen.add(k); parts.push(r.transcript.trim()); } } // versões do mesmo corte contam uma vez
  const text = parts.join('\n\n');
  return { text: text.slice(0, MAX_CHARS), source: 'cortes', chars: text.length };
}

const get = async (episodeId) => (episodeId ? (await db.query('SELECT guest_brief FROM episode_metadata WHERE episode_id = $1', [episodeId])).rows[0]?.guest_brief || null : null);
async function save(episodeId, brief) {
  const value = { ...brief, updated_at: new Date().toISOString() };
  await db.query('INSERT INTO episode_metadata (episode_id, guest_brief) VALUES ($1, $2) ON CONFLICT (episode_id) DO UPDATE SET guest_brief = $2, updated_at = now()', [episodeId, JSON.stringify(value)]);
  return value;
}

// O dossiê está velho? O da equipe nunca; o feito só com cortes, quando a transcrição inteira chega ou o material dobra.
const stale = (brief, m) => !brief || empty(brief) || (brief.by !== 'equipe' && brief.source === 'cortes' && (m.source === 'episodio' || m.chars >= (brief.chars || 0) * 2));

function cadastro(guest, episode) {
  return [`Episódio: ${episode?.title || ''}`.trim(), guest && `Nome no cadastro: ${guest.name}`, guest?.job_title && `Cargo: ${guest.job_title}`, guest?.company && `Empresa: ${guest.company}`,
    guest?.positioning && `Posicionamento: ${guest.positioning}`, guest?.bio && `Biografia: ${String(guest.bio).slice(0, 1500)}`, guest?.topic && `Temas combinados: ${guest.topic}`,
    guest?.invite_why && `Por que foi convidado: ${String(guest.invite_why).slice(0, 600)}`, guest?.instagram && `Instagram: @${String(guest.instagram).replace(/^@/, '')}`].filter(Boolean).join('\n');
}

async function generate(episodeId, m = null) {
  const src = m || await material(episodeId);
  if (src.text.length < MIN_CHARS) return null;
  const { rows: [episode] } = await db.query('SELECT * FROM episodes WHERE id = $1', [episodeId]);
  if (!episode) return null;
  const { rows: [guest] } = episode.guest_id ? await db.query('SELECT * FROM guests WHERE id = $1', [episode.guest_id]) : { rows: [] };
  const parts = [{ text: [cadastro(guest, episode), '', src.source === 'cortes' ? 'Ainda não há a conversa inteira: abaixo estão as falas dos cortes já separados (trechos soltos, fora de ordem). Preencha só o que eles sustentam.' : 'Conversa inteira:', src.text].join('\n') }];
  const { data } = await ai.generateJson({ feature: 'dossie', system: SYSTEM, parts, schema: SCHEMA, temperature: 0.3, timeoutMs: 150_000, attempts: 2 });
  const brief = normalize(data, src.text);
  if (empty(brief)) return null;
  return save(episodeId, { ...brief, source: src.source, chars: src.chars, by: 'ia' });
}

// O dossiê do episódio, feito na hora se faltar (ou se ficou velho). Nunca derruba quem chamou: sem IA ou sem material, devolve o
// que houver. Pedidos simultâneos do mesmo episódio (vários cortes chegando juntos) esperam o mesmo resultado.
const running = new Map();
function ensure(episodeId) {
  if (!episodeId) return Promise.resolve(null);
  if (!running.has(episodeId)) running.set(episodeId, fresh(episodeId).finally(() => running.delete(episodeId)));
  return running.get(episodeId);
}
async function fresh(episodeId) {
  const cur = await get(episodeId);
  try {
    if (cur?.by === 'equipe' || !await ai.ready('dossie')) return cur;
    const m = await material(episodeId);
    if (!stale(cur, m) || m.text.length < MIN_CHARS) return cur;
    return (await generate(episodeId, m)) || cur;
  } catch (err) {
    console.error(`[dossiê] episódio ${episodeId}:`, err.message);
    return cur;
  }
}

// A equipe corrige o dossiê: passa a valer o dela, e a IA não troca mais.
async function update(episodeId, patch) {
  const cur = (await get(episodeId)) || {};
  const next = normalize({ ...cur, ...patch });
  return save(episodeId, { ...next, source: cur.source || 'equipe', chars: cur.chars || 0, by: 'equipe' });
}
// Refaz pela IA, por pedido (apaga o que a equipe escreveu).
async function redo(episodeId) {
  const off = await ai.whyOff('dossie');
  if (off) return { error: off };
  const m = await material(episodeId);
  if (m.text.length < MIN_CHARS) return { error: 'Ainda não há conversa suficiente para montar o dossiê: ele sai com a transcrição do episódio ou com os primeiros cortes.' };
  try { return { brief: await generate(episodeId, m) }; } catch (err) { console.error('[dossiê] refazer:', err.message); return { error: ai.friendlyError(err) }; }
}

// O bloco que vai nos pedidos de texto. `lean`: só o essencial (pedidos curtos e em volume).
function forPrompt(brief, { lean = false } = {}) {
  if (empty(brief)) return '';
  const line = (label, v) => (Array.isArray(v) ? (v.length ? `${label}:\n${v.map((x) => `  - ${x}`).join('\n')}` : '') : (v ? `${label}: ${v}` : ''));
  return ['DOSSIÊ DO CONVIDADO (tirado da própria conversa; use para dar contexto, autoridade e especificidade; não afirme nada além do que está aqui e na fala):',
    line('Quem é', brief.quem), line('Credenciais', lean ? (brief.credenciais || []).join('; ') : brief.credenciais), line('História', lean ? (brief.historia || []).slice(0, 4) : brief.historia),
    line('O que defende', lean ? (brief.teses || []).slice(0, 4) : brief.teses), (brief.numeros || []).length ? `Números que disse: ${brief.numeros.map((n) => `${n.valor} (${n.contexto})`).join('; ')}` : '',
    line('Para quem serve', brief.publico), line('O que o episódio inteiro entrega', brief.promessa), (brief.buscas || []).length ? `O que as pessoas buscam sobre isso: ${brief.buscas.join(', ')}` : '',
    !lean && (brief.expressoes || []).length ? `Expressões dele(a): ${brief.expressoes.map((x) => `"${x}"`).join(', ')}` : '', line('Cuidado', brief.cuidado)].filter(Boolean).join('\n');
}

// Trabalho em segundo plano: refazer o dossiê por pedido (a conversa inteira leva um ou dois minutos).
require('./jobs').register('dossie', async (job) => {
  const r = await redo(job.ref_id); const user = job.payload?.userId;
  const { rows: [ep] } = await db.query('SELECT title FROM episodes WHERE id = $1', [job.ref_id]);
  if (user) await require('./notify').toast([user], r.error ? { title: 'O dossiê não foi refeito', body: r.error, url: `/episodios/${job.ref_id}#finalizacao`, tone: 'bad' } : { title: `Dossiê pronto: ${ep?.title || 'episódio'}`, body: r.brief?.quem || 'A IA leu a conversa de novo.', url: `/episodios/${job.ref_id}#finalizacao` });
  return { ok: !r.error };
});

module.exports = { SYSTEM, SCHEMA, MIN_CHARS, normalize, material, get, save, stale, generate, ensure, update, redo, forPrompt, empty };
