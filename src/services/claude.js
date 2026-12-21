// Claude (Anthropic), pelo SDK oficial: hoje só nas notícias da saúde (busca do dia com busca na web e os textos do carrossel).
// Toda chamada (e cada volta de uma busca longa) vira uma linha em ai_usage com provider 'anthropic', os tokens e as buscas.
// Recusa por segurança: `fallbacks: 'default'` deixa a própria API tentar de novo num modelo de reserva; se mesmo assim recusar,
// o erro diz em português.
const Anthropic = require('@anthropic-ai/sdk');
const config = require('../config');

const record = (args) => require('./aiUsage').record({ ...args, provider: 'anthropic' });
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_PAUSES = 4; // busca longa: a API devolve pause_turn e a conversa continua de onde parou

// Cliente novo a cada chamada: barato, e o fetch é lido na hora (os testes trocam o global.fetch).
const client = () => new Anthropic({ apiKey: config.anthropic.key, maxRetries: 2, timeout: 10 * 60_000, fetch: (...a) => globalThis.fetch(...a) });

function ensure() {
  if (!config.anthropicConfigured) throw Object.assign(new Error('A busca de notícias está desligada: falta a chave do Claude (ANTHROPIC_API_KEY).'), { code: 'sem_chave' });
}

async function call({ feature, model, body }) {
  const t0 = Date.now();
  try {
    const res = await client().beta.messages.create({ model, betas: [FALLBACK_BETA], fallbacks: 'default', ...body });
    await record({ feature, model, usage: res.usage, ok: res.stop_reason !== 'refusal', status: 200, error: res.stop_reason === 'refusal' ? 'recusa' : null, ms: Date.now() - t0 });
    if (res.stop_reason === 'refusal') throw Object.assign(new Error('O Claude recusou o pedido desta vez. Tente de novo mais tarde.'), { code: 'recusa' });
    return res;
  } catch (err) {
    if (err.code === 'recusa') throw err;
    await record({ feature, model, ok: false, status: err.status || null, error: err.message, ms: Date.now() - t0 });
    throw Object.assign(new Error(`O Claude não respondeu (${err.status || 'sem conexão'}).`), { cause: err, status: err.status });
  }
}

const textOf = (content) => content.filter((b) => b.type === 'text').map((b) => b.text).join('');

// Pesquisa com busca na web. Devolve o texto final e os resultados que a busca trouxe de verdade ({ url, title, page_age }):
// quem chama só aceita link que esteja nessa lista (a IA não inventa notícia nem endereço).
async function search({ system, prompt, maxUses = 8, feature = 'noticias_busca', model = config.anthropic.model }) {
  ensure();
  const tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: maxUses, user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' } }];
  const messages = [{ role: 'user', content: prompt }];
  const results = new Map();
  let res;
  for (let i = 0; i <= MAX_PAUSES; i += 1) {
    res = await call({ feature, model, body: { max_tokens: 16000, system, tools, messages, output_config: { effort: 'medium' } } });
    for (const b of res.content) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content) if (r.type === 'web_search_result' && r.url) results.set(r.url, { url: r.url, title: r.title || '', page_age: r.page_age || null });
      }
    }
    if (res.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: res.content });
  }
  if (res.stop_reason === 'pause_turn') throw new Error('A busca demorou demais e não terminou. Tente de novo.');
  return { text: textOf(res.content), results: [...results.values()] };
}

// Texto estruturado (JSON que obedece ao `schema`), sem ferramentas.
async function json({ system, prompt, schema, feature = 'noticias_carrossel', model = config.anthropic.writeModel, effort = 'medium' }) {
  ensure();
  const res = await call({ feature, model, body: { max_tokens: 16000, system, messages: [{ role: 'user', content: prompt }], output_config: { effort, format: { type: 'json_schema', schema } } } });
  try { return JSON.parse(textOf(res.content)); } catch { throw new Error('O Claude devolveu um texto fora do formato. Tente de novo.'); }
}

module.exports = { search, json, textOf };
