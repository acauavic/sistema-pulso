// Consumo da IA (Gestão > Sistema > Consumo da IA): cada chamada ao Gemini vira uma linha em ai_usage, com a função que chamou,
// os tokens de entrada, de saída e de raciocínio (o Google cobra o raciocínio como saída) e se deu certo.
// O custo é estimativa pelo preço de tabela (GEMINI_PRICE_IN / GEMINI_PRICE_OUT, US$ por milhão de tokens); a conta de verdade
// fica no Google AI Studio.
const db = require('../db/pool');

const FEATURES = {
  comentarios: 'Respostas a comentários',
  comentarios_direct: 'Directs dos comentários',
  corte_textos: 'Título, legenda e capa do corte',
  quadros: 'Leitura dos quadros do vídeo',
  capas_ficha: 'Ficha das capas do episódio',
  episodio_textos: 'Títulos, descrições e capítulos do episódio',
  sugerir_texto: 'Sugerir com IA',
  assistente: 'Assistente',
  resumo_chat: 'Resumo das mensagens',
  tarefa_voz: 'Tarefa por voz ou mensagem',
  ideias: 'Ideias para as redes',
  noticias_busca: 'Notícias da saúde: busca do dia',
  noticias_carrossel: 'Notícias da saúde: carrossel e legenda',
  blog_materia: 'Blog: matéria escrita da notícia',
  outros: 'Outros',
};
const label = (key) => FEATURES[key] || FEATURES.outros;

const num = (v, dflt) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : dflt);
const prices = () => ({ input: num(process.env.GEMINI_PRICE_IN, 0.5), output: num(process.env.GEMINI_PRICE_OUT, 3) });
// Claude (Anthropic): preço de tabela por modelo, em US$ por milhão de tokens (entrada, saída, leitura de cache), e a busca na web
// a US$ 10 por mil. Modelo fora da lista: o preço do Opus (o mais caro dos que usamos), para nunca subestimar.
const CLAUDE_PRICES = { 'claude-opus-5-5': [4, 20, 0.2], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.01] };
const SEARCH_PRICE = 0.01;
const claudePrice = (model) => CLAUDE_PRICES[model] || CLAUDE_PRICES['claude-opus-5-5'];
// Custo em dólares. Gemini: entrada pelo preço de entrada; resposta e raciocínio pelo de saída. Claude: pela tabela do modelo
// (o raciocínio já vem dentro da saída), mais a busca na web.
const cost = ({ provider = 'gemini', model = null, input_tokens: i = 0, output_tokens: o = 0, thinking_tokens: t = 0, cached_tokens: c = 0, searches: n = 0 }, p = prices()) => {
  if (provider === 'anthropic') { const [pi, po, pc] = claudePrice(model); return (Number(i) * pi + Number(o) * po + Number(c) * pc) / 1e6 + Number(n) * SEARCH_PRICE; }
  return (Number(i) * p.input + (Number(o) + Number(t)) * p.output) / 1e6;
};

// Guarda uma chamada. Nunca derruba quem chamou a IA: se o banco falhar, só avisa no log.
// `usage` no formato do Gemini (promptTokenCount…) ou, com provider 'anthropic', no da Anthropic (input_tokens, output_tokens,
// cache_read_input_tokens, server_tool_use.web_search_requests). A escrita no cache conta como entrada.
async function record({ feature = null, model = null, usage = null, ok = true, status = null, error = null, ms = null, provider = 'gemini' }) {
  try {
    const u = usage || {};
    const claude = provider === 'anthropic';
    const row = claude
      ? [(u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.output_tokens || 0, 0, u.cache_read_input_tokens || 0, u.server_tool_use?.web_search_requests || 0]
      : [u.promptTokenCount || 0, u.candidatesTokenCount || 0, u.thoughtsTokenCount || 0, u.cachedContentTokenCount || 0, 0];
    await db.query(
      `INSERT INTO ai_usage (feature, model, input_tokens, output_tokens, thinking_tokens, cached_tokens, searches, provider, ok, status, error, ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [FEATURES[feature] ? feature : 'outros', model, ...row, claude ? 'anthropic' : 'gemini', Boolean(ok), status, error ? String(error).slice(0, 300) : null, ms == null ? null : Math.round(ms)]);
  } catch (err) { console.warn('consumo da IA: não consegui registrar a chamada:', err.message); }
}

// Resumo dos últimos `days` dias: totais, por função (do que mais custa para o que menos) e por dia (em Brasília).
// Soma por provedor e modelo antes, porque cada modelo tem o seu preço; depois junta.
async function report(days = 7) {
  const p = prices();
  const since = `${Number(days)} days`;
  const sums = `provider, model, count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed,
    coalesce(sum(input_tokens),0)::bigint AS input_tokens, coalesce(sum(output_tokens),0)::bigint AS output_tokens,
    coalesce(sum(thinking_tokens),0)::bigint AS thinking_tokens, coalesce(sum(cached_tokens),0)::bigint AS cached_tokens, coalesce(sum(searches),0)::int AS searches`;
  const [{ rows: total }, { rows: byFeature }, { rows: byDay }, { rows: [last] }] = await Promise.all([
    db.query(`SELECT ${sums} FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY provider, model`, [since]),
    db.query(`SELECT feature, ${sums} FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY feature, provider, model`, [since]),
    db.query(`SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day, ${sums}
                FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY 1, provider, model ORDER BY 1 DESC`, [since]),
    db.query("SELECT created_at, ok, status, error, provider FROM ai_usage WHERE created_at > now() - interval '1 day' ORDER BY id DESC LIMIT 1"),
  ]);
  const KEYS = ['calls', 'failed', 'input_tokens', 'output_tokens', 'thinking_tokens', 'cached_tokens', 'searches'];
  const merge = (rows, keyOf) => {
    const out = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      const acc = out.get(k) || { ...Object.fromEntries(KEYS.map((x) => [x, 0])), cost: 0 };
      for (const x of KEYS) acc[x] += Number(r[x]) || 0;
      acc.cost += cost(r, p);
      out.set(k, acc);
    }
    return out;
  };
  const t = merge(total, () => 'all').get('all') || { ...Object.fromEntries(KEYS.map((x) => [x, 0])), cost: 0 };
  const features = [...merge(byFeature, (r) => r.feature)].map(([feature, r]) => ({ ...r, feature, label: label(feature) }))
    .map((r) => ({ ...r, share: t.cost > 0 ? r.cost / t.cost : 0 }))
    .sort((a, b) => b.cost - a.cost || b.calls - a.calls);
  const days_ = [...merge(byDay, (r) => r.day)].map(([day, r]) => ({ ...r, day })).sort((a, b) => (a.day < b.day ? 1 : -1));
  return { days: Number(days), prices: p, total: t, features, byDay: days_, stopped: stoppedReason(last) };
}

// A última chamada do dia falhou porque o Google cortou a conta? Diz o motivo em palavras simples (senão, null).
function stoppedReason(last) {
  if (!last || last.ok || last.provider === 'anthropic') return null;
  const m = String(last.error || '');
  if (last.status === 402 || /prepayment|credits are depleted/i.test(m)) return { at: last.created_at, text: 'Os créditos do Gemini acabaram: toda chamada à IA está sendo recusada. Ponha crédito no Google AI Studio.' };
  if (/spending cap/i.test(m)) return { at: last.created_at, text: 'O limite de gasto mensal do Gemini foi atingido: toda chamada à IA está sendo recusada até subir o limite no Google AI Studio.' };
  return null;
}

const purge = () => db.query("DELETE FROM ai_usage WHERE created_at < now() - interval '400 days'");

module.exports = { FEATURES, CLAUDE_PRICES, SEARCH_PRICE, label, prices, cost, record, report, purge };
