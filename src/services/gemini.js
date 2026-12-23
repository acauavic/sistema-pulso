// Gemini (Google): texto estruturado (JSON) e leitura de imagens. Modelo configurável (padrão: gemini-3.8-flash).
// Quem chama a IA no sistema é services/ai.js, que escolhe o modelo, tenta de novo e passa para a reserva; aqui é só o tradutor.
// Raciocínio: toda chamada vai com thinkingLevel 'low' (sem isso o modelo pensa no nível máximo, e o Google cobra o raciocínio
// como saída). Quem precisar de mais passa `thinking: 'high'`; `thinking: null` manda sem a configuração.
// Consumo: cada chamada (e cada nova tentativa) vira uma linha em ai_usage com a função (`feature`) e os tokens (services/aiUsage).
const config = require('../config');
const keys = require('./aiKeys');

const THINKING = 'low';
const record = (args) => require('./aiUsage').record(args);
const thinkingOf = (level) => (level ? { thinkingConfig: { thinkingLevel: level } } : {});

const imagePart = (buffer, mime = 'image/jpeg') => ({ inline_data: { mime_type: mime, data: Buffer.from(buffer).toString('base64') } });

// Chama o modelo pedindo JSON que obedece ao `schema` (formato OpenAPI do Gemini). Tenta de novo em 429/5xx.
async function generateJson({ system, parts, schema, temperature = 0.7, thinking = THINKING, feature = null, model = config.gemini.model, backup = false, timeoutMs = 180_000, attempts = 5, retryDelayMs = 3000, apiKey = null }) {
  const log = apiKey ? async () => {} : record; // chave em teste, ainda não salva: fora do consumo
  if (!apiKey && !keys.has('gemini')) throw new Error('IA não configurada (GEMINI_KEY).');
  const body = {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature, responseMimeType: 'application/json', ...(schema ? { responseSchema: schema } : {}),
      ...thinkingOf(thinking),
    },
  };
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let res; const t0 = Date.now();
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey || keys.get('gemini') }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) { // passou do tempo ou a rede caiu: tenta de novo (antes, derrubava o trabalho inteiro na primeira vez)
      lastErr = err;
      await log({ feature, model, backup, ok: false, error: err.message, ms: Date.now() - t0 });
      if (attempt < attempts) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    await log({ feature, model, backup, usage: json.usageMetadata, ok: res.ok, status: res.status, error: res.ok ? null : json.error?.message || `HTTP ${res.status}`, ms: Date.now() - t0 });
    if (res.ok) {
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      if (!text) { lastErr = new Error(`Gemini não devolveu texto (${json.candidates?.[0]?.finishReason || json.promptFeedback?.blockReason || 'sem motivo'}).`); } else {
        try { return { data: JSON.parse(text), usage: json.usageMetadata || null, model }; } catch { lastErr = new Error('Gemini devolveu um JSON inválido.'); }
      }
    } else {
      lastErr = new Error(`Gemini recusou (${res.status}): ${json.error?.message || 'erro desconhecido'}`);
      if (res.status !== 429 && res.status < 500) throw lastErr;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
  }
  throw lastErr;
}

// Conversa com ferramentas (function calling). contents: [{ role: 'user'|'model', parts }]. Devolve a resposta do modelo:
// { text, calls: [{ name, args }], parts } — quem chama executa as ferramentas e chama de novo com os resultados.
async function chat({ system, contents, tools = [], temperature = 0.5, thinking = THINKING, feature = null, model = config.gemini.model, backup = false, timeoutMs = 60_000, attempts = 2 }) {
  if (!keys.has('gemini')) throw new Error('IA não configurada (GEMINI_KEY).');
  const body = {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
    generationConfig: { temperature, ...thinkingOf(thinking) },
  };
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const t0 = Date.now();
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.get('gemini') }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) { await record({ feature, model, backup, ok: false, error: err.message, ms: Date.now() - t0 }); throw err; }
    const json = await res.json().catch(() => ({}));
    await record({ feature, model, backup, usage: json.usageMetadata, ok: res.ok, status: res.status, error: res.ok ? null : json.error?.message || `HTTP ${res.status}`, ms: Date.now() - t0 });
    if (res.ok) {
      const parts = json.candidates?.[0]?.content?.parts || [];
      const calls = parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall.name, args: p.functionCall.args || {} }));
      const text = parts.map((p) => p.text || '').join('').trim();
      if (text || calls.length) return { text, calls, parts };
      lastErr = new Error(`Gemini não respondeu (${json.candidates?.[0]?.finishReason || json.promptFeedback?.blockReason || 'sem motivo'}).`);
    } else {
      lastErr = new Error(`Gemini recusou (${res.status}): ${json.error?.message || 'erro desconhecido'}`);
      if (res.status !== 429 && res.status < 500) throw lastErr;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw lastErr;
}

// Igual ao chat, mas a resposta chega aos pedaços (streamGenerateContent em SSE): onText(pedaço) é chamado a cada trecho de
// texto, para a tela ir escrevendo enquanto o modelo gera. Devolve { text, calls, parts } como o chat.
// Sem novas tentativas no meio do texto (já foi mostrado): só tenta de novo se falhar antes do primeiro pedaço.
async function chatStream({ system, contents, tools = [], temperature = 0.5, thinking = THINKING, feature = null, model = config.gemini.model, backup = false, timeoutMs = 60_000, attempts = 2, onText = () => {} }) {
  if (!keys.has('gemini')) throw new Error('IA não configurada (GEMINI_KEY).');
  const body = {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
    generationConfig: { temperature, ...thinkingOf(thinking) },
  };
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let started = false; const t0 = Date.now(); let usage = null; let recorded = false;
    const log = async (fields) => { if (recorded) return; recorded = true; await record({ feature, model, backup, usage, ms: Date.now() - t0, ...fields }); };
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.get('gemini') }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        await log({ ok: false, status: res.status, error: json.error?.message || `HTTP ${res.status}` });
        lastErr = new Error(`Gemini recusou (${res.status}): ${json.error?.message || 'erro desconhecido'}`);
        if (res.status !== 429 && res.status < 500) throw lastErr;
      } else {
        let text = ''; const calls = []; const callParts = []; let finish = null; let buf = '';
        const decoder = new TextDecoder();
        const handle = (line) => {
          if (!line.startsWith('data:')) return;
          let json; try { json = JSON.parse(line.slice(5).trim()); } catch { return; }
          if (json.usageMetadata) usage = json.usageMetadata; // vem no último pedaço, com o total da resposta
          const cand = json.candidates?.[0];
          if (cand?.finishReason) finish = cand.finishReason;
          for (const part of cand?.content?.parts || []) {
            if (part.functionCall) { calls.push({ name: part.functionCall.name, args: part.functionCall.args || {} }); callParts.push(part); } else if (part.text && !part.thought) { text += part.text; started = true; onText(part.text); }
          }
        };
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
        }
        handle(buf.trim());
        await log({ ok: true, status: res.status });
        text = text.trim();
        // o turno do modelo volta no histórico como veio: texto (se houve) + as chamadas de ferramenta (com a assinatura delas)
        const parts = [...(text ? [{ text }] : []), ...callParts];
        if (text || calls.length) return { text, calls, parts };
        lastErr = new Error(`Gemini não respondeu (${finish || 'sem motivo'}).`);
      }
    } catch (err) {
      await log({ ok: false, error: err.message });
      if (started) throw err; // já mostrou parte do texto: não repete
      lastErr = err;
      if (/recusou \((4\d\d)\)/.test(err.message) && !/\(429\)/.test(err.message)) throw err;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw lastErr;
}

// Pesquisa com a busca do Google (grounding): o modelo busca e responde em texto. Quem chama confere os links que vierem
// (o Google nem sempre informa as fontes, e quando informa são endereços de redirecionamento).
async function search({ system, prompt, feature = null, model = config.gemini.model, backup = false, thinking = 'medium', temperature = 0.3, timeoutMs = 240_000, attempts = 3 }) {
  if (!keys.has('gemini')) throw new Error('IA não configurada (GEMINI_KEY).');
  const body = {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature, ...thinkingOf(thinking) },
  };
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const t0 = Date.now(); let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.get('gemini') }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      lastErr = err; await record({ feature, model, backup, ok: false, error: err.message, ms: Date.now() - t0 });
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 3000 * attempt));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    await record({ feature, model, backup, usage: json.usageMetadata, ok: res.ok, status: res.status, error: res.ok ? null : json.error?.message || `HTTP ${res.status}`, ms: Date.now() - t0 });
    if (res.ok) {
      const cand = json.candidates?.[0];
      const text = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
      if (text) return { text, queries: cand?.groundingMetadata?.webSearchQueries || [] };
      lastErr = new Error(`Gemini não respondeu (${cand?.finishReason || json.promptFeedback?.blockReason || 'sem motivo'}).`);
    } else {
      lastErr = new Error(`Gemini recusou (${res.status}): ${json.error?.message || 'erro desconhecido'}`);
      if (res.status !== 429 && res.status < 500) throw lastErr;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
  throw lastErr;
}

// Desenha uma imagem (uma tentativa: quem repete e troca de modelo é services/ai.js). Devolve { buffer, mime, model }.
async function generateImage({ prompt, aspect = '3:2', size = '1K', feature = null, model, backup = false, timeoutMs = 120_000 }) {
  if (!keys.has('gemini')) throw new Error('IA não configurada (GEMINI_KEY).');
  const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: aspect, imageSize: size } } };
  const t0 = Date.now(); let res; let json;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.get('gemini') }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    json = await res.json().catch(() => ({}));
  } catch (err) { await record({ feature, model, backup, ok: false, error: err.message, ms: Date.now() - t0 }); throw err; }
  const cand = json.candidates?.[0]; const part = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.inlineData || p.inline_data).find((d) => d?.data);
  await record({ feature, model, backup, usage: json.usageMetadata, images: part ? 1 : 0, ok: res.ok && Boolean(part), status: res.status, error: !res.ok ? json.error?.message || `HTTP ${res.status}` : part ? null : 'sem imagem', ms: Date.now() - t0 });
  if (!res.ok) throw Object.assign(new Error(`Gemini recusou (${res.status}): ${json.error?.message || 'erro desconhecido'}`), { status: res.status });
  if (!part) throw Object.assign(new Error(`Gemini não desenhou (${cand?.finishReason || json.promptFeedback?.blockReason || 'sem motivo'}).`), { kind: 'recusa' });
  return { buffer: Buffer.from(part.data, 'base64'), mime: part.mimeType || part.mime_type || 'image/png', model };
}

// Esquema JSON comum (o mesmo do Claude) no formato do Gemini: tipos em caixa alta, sem additionalProperties.
function toGeminiSchema(s) {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== 'object') return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'additionalProperties') continue;
    if (k === 'type' && typeof v === 'string') out.type = v.toUpperCase();
    else if (k === 'type' && Array.isArray(v)) { // "pode ser vazio" do JSON Schema: ['string', 'null']
      out.type = String(v.find((t) => String(t).toLowerCase() !== 'null')).toUpperCase();
      if (v.some((t) => String(t).toLowerCase() === 'null')) out.nullable = true;
    }
    else if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toGeminiSchema(pv)]));
    else out[k] = toGeminiSchema(v);
  }
  return out;
}

module.exports = { generateImage, chatStream, generateJson, chat, search, toGeminiSchema, imagePart };
