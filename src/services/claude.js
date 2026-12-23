// Claude (Anthropic), pelo SDK oficial. Traduz o formato interno do sistema (o do Gemini: parts, schema em caixa alta, contents com
// functionCall/functionResponse) para a API de mensagens, e a resposta de volta. Quem escolhe o modelo, tenta de novo e passa para a
// reserva é services/ai.js: aqui cada função faz UMA tentativa.
// Toda chamada (e cada volta de uma busca longa) vira uma linha em ai_usage com provider 'anthropic', os tokens e as buscas.
const Anthropic = require('@anthropic-ai/sdk');
const config = require('../config');
const keys = require('./aiKeys');

const record = (args) => require('./aiUsage').record({ ...args, provider: 'anthropic' });
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_PAUSES = 4; // busca longa: a API devolve pause_turn e a conversa continua de onde parou
const MAX_TOKENS = 16_000; // teto da resposta (o raciocínio conta); só se paga o que sair

// Cliente novo a cada chamada: barato, e o fetch é lido na hora (os testes trocam o global.fetch).
const client = (apiKey) => new Anthropic({ apiKey: apiKey || keys.get('anthropic'), maxRetries: 0, timeout: 10 * 60_000, fetch: (...a) => globalThis.fetch(...a) });

function ensure() {
  if (!keys.has('anthropic')) throw Object.assign(new Error('Falta a chave do Claude.'), { kind: 'desligada' });
}
const fail = (message, kind) => Object.assign(new Error(message), { kind });

// ---------------------------------------------------------------- tradução
// Esquema (o do Gemini ou JSON Schema comum) no que a API aceita: tipos em caixa baixa, todo objeto fechado, "pode ser vazio" como união.
// Limites que a API recusa (mínimo, máximo) viram texto na descrição.
const LIMITS = { minimum: 'mínimo', maximum: 'máximo', minItems: 'mínimo de itens', maxItems: 'máximo de itens' };
function toJsonSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const types = [].concat(s.type || []).map((t) => String(t).toLowerCase());
  if (s.nullable && !types.includes('null')) types.push('null');
  const out = {};
  if (types.length) out.type = types.length === 1 ? types[0] : types;
  const limits = Object.keys(LIMITS).filter((k) => s[k] !== undefined).map((k) => `${LIMITS[k]}: ${s[k]}`).join(', ');
  const description = [s.description, limits].filter(Boolean).join(' · ');
  if (description) out.description = description;
  if (s.enum) out.enum = s.nullable && !s.enum.includes(null) ? [...s.enum, null] : s.enum;
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    if (s.required) out.required = s.required;
  }
  if (types.includes('object')) { out.properties ||= {}; out.additionalProperties = false; }
  if (s.items) out.items = toJsonSchema(s.items);
  return out;
}

function toBlock(p) {
  const img = p.inline_data || p.inlineData;
  if (img) return { type: 'image', source: { type: 'base64', media_type: img.mime_type || img.mimeType, data: img.data } };
  return String(p.text || '').trim() ? { type: 'text', text: p.text } : null;
}
const toContent = (parts) => { const b = parts.map(toBlock).filter(Boolean); return b.length === 1 && b[0].type === 'text' ? b[0].text : b; };

// A conversa inteira. Turno que o próprio modelo escreveu volta como veio (com o raciocínio, que ele exige intacto); turno de outro
// modelo vai só com o texto e as consultas, com um id novo para casar com a resposta.
function toMessages(contents, model) {
  const out = []; let ids = [];
  contents.forEach((turn, i) => {
    if (turn.role === 'model') {
      const own = turn.native?.provider === 'anthropic' && turn.native.model === model ? turn.native.content : null;
      const blocks = own || (turn.parts || []).map((p, j) => (p.functionCall ? { type: 'tool_use', id: `t${i}_${j}`, name: p.functionCall.name, input: p.functionCall.args || {} } : toBlock(p))).filter(Boolean);
      ids = blocks.filter((b) => b.type === 'tool_use').map((b) => b.id);
      if (blocks.length && out.length) out.push({ role: 'assistant', content: blocks }); // a conversa começa sempre por quem pergunta
      return;
    }
    let n = 0;
    const blocks = (turn.parts || []).map((p) => {
      if (!p.functionResponse) return toBlock(p);
      const id = ids[n]; n += 1;
      const text = JSON.stringify(p.functionResponse.response ?? {});
      return id ? { type: 'tool_result', tool_use_id: id, content: text } : { type: 'text', text: `Resultado de ${p.functionResponse.name}: ${text}` };
    }).filter(Boolean);
    if (blocks.length) out.push({ role: 'user', content: blocks });
  });
  return out;
}

// Raciocínio: 'low' | 'medium' | 'high', o mesmo nome usado no Gemini. Temperatura não existe nestes modelos.
const effortOf = (thinking) => (['low', 'medium', 'high'].includes(thinking) ? thinking : 'medium');
const textOf = (content) => content.filter((b) => b.type === 'text').map((b) => b.text).join('');

// O erro da API com o código, em português; o texto dela fica em `detail` (ai.js lê os dois para decidir o que fazer).
function wrap(err) {
  if (err.kind) return err;
  const detail = err.error?.error?.message || err.message;
  const slow = /timed out|aborted|timeout/i.test(err.message);
  const e = new Error(slow ? 'O Claude demorou demais (timeout).' : `O Claude recusou (${err.status || 'sem conexão'}): ${detail}`);
  const wait = Number(err.headers?.get?.('retry-after'));
  return Object.assign(e, { cause: err, status: err.status || null, detail, retryAfterMs: wait > 0 ? wait * 1000 : null, ...(err.status || slow ? {} : { kind: 'fora' }) });
}

// Uma chamada com registro. `send` recebe o cliente e devolve a mensagem pronta.
async function run({ feature, model, backup = false, apiKey = null }, send) {
  if (!apiKey) ensure();
  const log = apiKey ? async () => {} : record; // chave em teste, ainda não salva: fora do consumo
  const t0 = Date.now(); let res;
  try { res = await send(client(apiKey)); } catch (err) {
    await log({ feature, model, backup, ok: false, status: err.status || null, error: err.error?.error?.message || err.message, ms: Date.now() - t0 });
    throw wrap(err);
  }
  const refused = res.stop_reason === 'refusal';
  await log({ feature, model: res.model && res.model !== model && /^claude/.test(res.model) ? res.model : model, backup, usage: res.usage, ok: !refused, status: 200, error: refused ? 'recusa' : null, ms: Date.now() - t0 });
  if (refused) throw fail('O Claude recusou o pedido desta vez. Tente de novo mais tarde.', 'recusa');
  return res;
}

// ---------------------------------------------------------------- chamadas
// Texto estruturado: JSON que obedece ao `schema`. Mesmos argumentos do gemini.generateJson.
async function generateJson({ system, parts, schema, thinking = 'low', feature = null, model, backup, timeoutMs = 180_000, apiKey = null }) {
  const body = {
    model, max_tokens: MAX_TOKENS, ...(system ? { system } : {}), messages: [{ role: 'user', content: toContent(parts) }],
    output_config: { effort: effortOf(thinking), ...(schema ? { format: { type: 'json_schema', schema: toJsonSchema(schema) } } : {}) },
  };
  const res = await run({ feature, model, backup, apiKey }, (c) => c.messages.create(body, { timeout: timeoutMs }));
  if (res.stop_reason === 'max_tokens') throw fail('O Claude devolveu uma resposta cortada.', 'formato');
  const text = textOf(res.content).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return { data: JSON.parse(text), usage: res.usage, model }; } catch { throw fail('O Claude devolveu um texto fora do formato. Tente de novo.', 'formato'); }
}

// Conversa com ferramentas. Devolve { text, calls: [{ name, args }], parts, turn }; `turn` é o que volta para o histórico.
// As ferramentas e a conversa ficam no cache do Claude: numa pergunta com várias consultas, a repetição sai por 5% do preço.
function chatBody({ system, contents, tools = [], thinking, model }) {
  const list = tools.map((t) => ({ name: t.name, description: t.description, input_schema: toJsonSchema(t.parameters) || { type: 'object', properties: {} } }));
  if (list.length) list[list.length - 1].cache_control = { type: 'ephemeral' };
  return {
    model, max_tokens: MAX_TOKENS, ...(system ? { system } : {}), messages: toMessages(contents, model), ...(list.length ? { tools: list, cache_control: { type: 'ephemeral' } } : {}),
    output_config: { effort: effortOf(thinking) },
  };
}
function reply(res, model) {
  const text = textOf(res.content).trim();
  const uses = res.content.filter((b) => b.type === 'tool_use');
  if (!text && !uses.length) throw fail(`O Claude não respondeu (${res.stop_reason || 'sem motivo'}).`, 'formato');
  if (res.stop_reason === 'max_tokens' && uses.length) throw fail('O Claude devolveu uma consulta cortada.', 'formato');
  const parts = [...(text ? [{ text }] : []), ...uses.map((u) => ({ functionCall: { name: u.name, args: u.input || {} } }))];
  return { text, calls: uses.map((u) => ({ name: u.name, args: u.input || {} })), parts, turn: { role: 'model', parts, native: { provider: 'anthropic', model, content: res.content } } };
}
async function chat({ thinking = 'low', feature = null, model, backup, timeoutMs = 60_000, ...req }) {
  return reply(await run({ feature, model, backup }, (c) => c.messages.create(chatBody({ ...req, thinking, model }), { timeout: timeoutMs })), model);
}
// A mesma conversa com a resposta chegando aos pedaços: onText(pedaço).
async function chatStream({ thinking = 'low', feature = null, model, backup, timeoutMs = 60_000, onText = () => {}, ...req }) {
  const res = await run({ feature, model, backup }, (c) => {
    const stream = c.messages.stream(chatBody({ ...req, thinking, model }), { signal: AbortSignal.timeout(timeoutMs) });
    stream.on('text', (t) => onText(t));
    return stream.finalMessage();
  });
  return reply(res, model);
}

// Pesquisa com busca na web. Devolve o texto final e os resultados que a busca trouxe de verdade ({ url, title, page_age }):
// quem chama só aceita link que esteja nessa lista (a IA não inventa notícia nem endereço).
// Recusa por segurança: `fallbacks: 'default'` deixa a própria API tentar num modelo de reserva dela antes da nossa reserva.
async function search({ system, prompt, maxUses = 8, feature = 'noticias_busca', model = config.anthropic.model, backup }) {
  const tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: maxUses, user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' } }];
  const messages = [{ role: 'user', content: prompt }];
  const results = new Map();
  let res;
  for (let i = 0; i <= MAX_PAUSES; i += 1) {
    res = await run({ feature, model, backup }, (c) => c.beta.messages.create({
      model, betas: [FALLBACK_BETA], fallbacks: 'default', max_tokens: MAX_TOKENS, system, tools, messages, output_config: { effort: 'medium' },
    }));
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

module.exports = { search, generateJson, chat, chatStream, toJsonSchema, toMessages, textOf };
