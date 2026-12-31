// A IA do sistema, sem depender de um modelo: toda tela e todo serviço chama daqui, dizendo a função (`feature`) e o pedido num formato
// só (o do Gemini: parts, schema, contents). Este arquivo escolhe o modelo principal da função, tenta, passa para a reserva quando ele
// falha e avisa a gestão quando uma conta para. Os modelos e as funções estão em aiCatalog.js; os tradutores, em claude.js e gemini.js.
//
// Gestão > Sistema > IA muda o que vale: `app_settings.ia_rotas` = { providers: { gemini: false }, features: { corte_textos: { on, primary, backup } } },
// só com o que difere do recomendado. Provedor sem chave ou desligado é pulado, e a reserva vira a principal.
const config = require('../config');
const db = require('../db/pool');
const C = require('./aiCatalog');
const keys = require('./aiKeys');
const gemini = require('./gemini');
const claude = require('./claude');

const KEY = 'ia_rotas';
const TTL = process.env.NODE_ENV === 'test' ? 0 : 15_000; // o painel roda em mais de um processo: a mudança chega a todos em até 15 s
const ADAPTER = { gemini, anthropic: claude };

// ---------------------------------------------------------------- ajustes
let cache = { at: 0, value: {} };
async function load() {
  if (cache.at && Date.now() - cache.at < TTL) return cache.value;
  try {
    for (const p of await keys.load()) unpause(p); // chave nova: a conta volta para a vez
    const { rows: [r] } = await db.query('SELECT value FROM app_settings WHERE key = $1', [KEY]);
    cache = { at: Date.now(), value: r ? JSON.parse(r.value) || {} : {} };
  } catch (err) { console.warn('IA: não consegui ler as rotas, seguem as últimas:', err.message); }
  return cache.value;
}
// Muda os ajustes com a linha travada: duas pessoas salvando ao mesmo tempo não apagam a mudança uma da outra.
async function change(fn) {
  const c = await db.getPool().connect();
  try {
    await c.query('BEGIN');
    await c.query("INSERT INTO app_settings (key, value) VALUES ($1, '{}') ON CONFLICT (key) DO NOTHING", [KEY]);
    const { rows: [r] } = await c.query('SELECT value FROM app_settings WHERE key = $1 FOR UPDATE', [KEY]);
    let v; try { v = JSON.parse(r.value) || {}; } catch { v = {}; }
    v.providers ||= {}; v.features ||= {};
    fn(v);
    await c.query('UPDATE app_settings SET value = $2, updated_at = now() WHERE key = $1', [KEY, JSON.stringify(v)]);
    await c.query('COMMIT');
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; } finally { c.release(); }
  cache = { at: 0, value: cache.value };
}

// Como a função está hoje: ligada ou não, principal e reserva (null = sem reserva).
function setupOf(feature, s) {
  const rec = C.recommended(feature); const own = s.features?.[feature] || {};
  const primary = own.primary || rec.primary;
  const backup = own.backup === undefined ? rec.backup : own.backup;
  return { on: own.on !== false, primary, backup: backup === primary ? null : backup, custom: Boolean(own.primary) };
}
const providerOn = (p, s) => s.providers?.[p] !== false && C.PROVIDERS[p].ready();
// Os modelos que podem atender agora, na ordem. Função que o catálogo não conhece usa o que houver.
function routesOf(feature, s) {
  const known = Boolean(C.FEATURES[feature]);
  const set = known ? setupOf(feature, s) : { on: true, primary: 'claude-sonnet-5-6', backup: config.gemini.model };
  if (!set.on) return [];
  return [set.primary, set.backup].filter(Boolean).map((id, i) => ({ model: id, provider: C.providerOf(id), backup: i > 0 })).filter((r) => providerOn(r.provider, s));
}

// Uma conta de Contas está de pé? (com chave e sem o interruptor desligado)
const accountOn = async (p) => { const s = await load(); return s.providers?.[p] !== false && C.ACCOUNTS[p].ready(); };
// A função pode ser usada agora? (ligada e com pelo menos um provedor de pé)
const ready = async (feature) => routesOf(feature, await load()).length > 0;
const OFF = 'Esta função da IA está desligada em Gestão > Sistema > IA.';
const NO_KEY = 'A IA não está configurada neste servidor.';
// Por que não pode, em uma frase para a tela. null = pode.
async function whyOff(feature) {
  const s = await load();
  if (routesOf(feature, s).length) return null;
  const anyKey = Object.values(C.PROVIDERS).some((p) => p.ready());
  return anyKey ? (C.FEATURES[feature] && !setupOf(feature, s).on ? OFF : 'Os modelos desta função estão sem conta ativa. A gestão ajusta em Gestão > Sistema > IA.') : NO_KEY;
}

// ---------------------------------------------------------------- falhas
// credito, chave: a conta parou. cota, fora, tempo: passageiro. recusa, formato, pedido: só este pedido. desligada: não há quem atenda.
function kindOf(err) {
  if (err?.kind) return err.kind;
  const m = `${err?.message || err} ${err?.detail || ''}`; const status = Number(err?.status || (m.match(/recusou \((\d{3})\)/) || [])[1]) || 0;
  if (status === 402 || /credits are depleted|prepayment|credit balance|spending cap|spend(ing)? limit|billing_error/i.test(m)) return 'credito';
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|invalid x-api-key/i.test(m)) return 'chave';
  if (status === 429 || /RESOURCE_EXHAUSTED|\bquota\b/i.test(m)) return 'cota';
  if (/timeout|timed out|aborted/i.test(m)) return 'tempo';
  if (status >= 500 || /fetch failed|ECONN|EAI_AGAIN|ENOTFOUND|socket|network|terminated/i.test(m)) return 'fora';
  if (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(m)) return 'recusa';
  if (status >= 400) return 'pedido';
  return 'formato';
}
const ACCOUNT = new Set(['credito', 'chave']);
const PASSING = new Set(['cota', 'fora', 'tempo']);

// Espera: a conta que parou fica 10 min sem ser a primeira opção; o modelo sobrecarregado, 1 min. Vale por processo.
const paused = new Map();
const holdKey = (r, kind) => (ACCOUNT.has(kind) ? r.provider : r.model);
function hold(r, kind) {
  if (ACCOUNT.has(kind)) paused.set(holdKey(r, kind), Date.now() + 10 * 60_000);
  else if (kind === 'cota' || kind === 'fora') paused.set(holdKey(r, kind), Date.now() + 60_000);
}
const isPaused = (r) => [r.provider, r.model].some((k) => (paused.get(k) || 0) > Date.now());
const unpause = (p) => { for (const k of [...paused.keys()]) if (k === p || C.providerOf(k) === p) paused.delete(k); };
const resume = (r) => { paused.delete(r.provider); paused.delete(r.model); };

// A conta parou: o sino da gestão recebe um aviso por semana (o problema continua escrito na tela da IA).
// `covered`: há outro modelo na fila desta função.
function warn(r, kind, covered) {
  const p = C.PROVIDERS[r.provider];
  const week = Math.floor((Date.now() / 86_400_000 + 3) / 7); // muda na segunda-feira
  require('./notify').notify({
    type: 'integracao', broadcast: true, house: true, url: '/gestao/ia', dedupe: `ia-${r.provider}-${kind}-${week}`,
    title: kind === 'credito' ? `A conta do ${p.label} ficou sem crédito` : `A chave do ${p.label} foi recusada`,
    body: r.backup ? 'Ele é a reserva de algumas funções, que seguem sem reserva até a conta ser resolvida.'
      : covered ? 'A reserva atende enquanto isso. Para voltar ao modelo principal, resolva a conta.' : `As funções que usam só o ${p.label} ficam paradas até a conta ser resolvida.`,
  }).catch((err) => console.warn('IA: o aviso não saiu:', err.message));
}

// O erro que sai daqui: o passageiro, se houver (quem chamou tenta de novo mais tarde); senão, o da principal.
function finalError(errors) {
  const e = errors.find((x) => PASSING.has(kindOf(x))) || errors[0];
  const kind = kindOf(e);
  const out = e instanceof Error ? e : new Error(String(e));
  try { out.kind = kind; if (ACCOUNT.has(kind)) out.retryable = false; else if (kind === 'fora' || kind === 'tempo') out.retryable = true; } catch { /* DOMException: só leitura */ }
  return out;
}

const wait = (ms) => new Promise((r) => { setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : ms); });

// Roda `call(rota)` na principal e, se ela falhar, na reserva. Com reserva, a principal tem no máximo 2 tentativas e tempo esgotado não
// repete; quem fica por último usa todas as tentativas de quem pediu.
async function attempt({ feature, attempts, delay, repeatTimeout = true, beforeRetry = () => {}, only = null }, call) {
  const s = await load();
  const all = only ? [only] : routesOf(feature, s);
  if (!all.length) throw Object.assign(new Error(await whyOff(feature)), { kind: 'desligada', retryable: false });
  const routes = [...all.filter((r) => !isPaused(r)), ...all.filter(isPaused)];
  const errors = [];
  for (let i = 0; i < routes.length; i += 1) {
    const r = routes[i]; const last = i === routes.length - 1; const max = last ? attempts : Math.min(attempts, 2);
    for (let n = 1; n <= max; n += 1) {
      try {
        const out = await call(r); // eslint-disable-line no-await-in-loop
        resume(r);
        return out;
      } catch (err) {
        const kind = kindOf(err);
        errors.push(err); hold(r, kind);
        if (ACCOUNT.has(kind) && !only) warn(r, kind, routes.length > 1);
        const again = n < max && (kind === 'cota' || kind === 'fora' || kind === 'formato' || (kind === 'tempo' && last && repeatTimeout));
        console.warn(`[ia] ${feature || 'sem função'}: ${r.model} falhou (${kind})${again ? ', tenta de novo' : last ? '' : `, passa para ${routes[i + 1].model}`}`);
        if (again || !last) beforeRetry();
        if (!again) break;
        await wait(Math.min(30_000, Math.max(delay * n, err.retryAfterMs || 0))); // eslint-disable-line no-await-in-loop
      }
    }
  }
  throw finalError(errors);
}

// ---------------------------------------------------------------- chamadas (os mesmos argumentos em qualquer modelo)
// Texto estruturado: devolve { data, usage, model }. `schema` aceita o formato do Gemini ou JSON Schema.
const generateJson = ({ feature = null, attempts = 5, retryDelayMs = 3000, ...req }) => attempt({ feature, attempts, delay: retryDelayMs }, (r) => ask(r, feature, req));
const ask = (r, feature, req) => ADAPTER[r.provider].generateJson({ ...req, schema: r.provider === 'gemini' && req.schema ? gemini.toGeminiSchema(req.schema) : req.schema, feature, model: r.model, backup: r.backup, attempts: 1 });

// A conversa para o Gemini: a consulta que outro modelo pediu não tem a assinatura que ele exige, então vai como texto.
function forGemini(contents) {
  let foreign = false;
  return contents.map((t) => {
    if (t.role === 'model') {
      foreign = Boolean(t.native && t.native.provider !== 'gemini');
      if (!foreign) return { role: t.role, parts: t.parts };
      return { role: 'model', parts: t.parts.map((p) => (p.functionCall ? { text: `(consultei ${p.functionCall.name} com ${JSON.stringify(p.functionCall.args || {})})` } : p)) };
    }
    if (!foreign) return { role: t.role, parts: t.parts };
    return { role: t.role, parts: t.parts.map((p) => (p.functionResponse ? { text: `Resultado de ${p.functionResponse.name}: ${JSON.stringify(p.functionResponse.response ?? {})}` } : p)) };
  });
}
async function talk(kind, r, feature, req) {
  if (r.provider !== 'gemini') return claude[kind]({ ...req, feature, model: r.model, backup: r.backup });
  const out = await gemini[kind]({ ...req, contents: forGemini(req.contents), feature, model: r.model, backup: r.backup, attempts: 1 });
  return { ...out, turn: { role: 'model', parts: out.parts, native: { provider: 'gemini', model: r.model } } };
}
// Conversa com ferramentas: { text, calls, turn }. `turn` é o que se guarda no histórico da conversa em andamento.
const chat = ({ feature = null, attempts = 2, ...req }) => attempt({ feature, attempts, delay: 2000, repeatTimeout: false }, (r) => talk('chat', r, feature, req));
// Com a resposta chegando aos pedaços. onReset: o que já apareceu não vale mais (a resposta recomeça, na mesma IA ou na reserva).
function chatStream({ feature = null, attempts = 2, onText = () => {}, onReset = () => {}, ...req }) {
  let shown = false;
  const show = (t) => { shown = true; onText(t); };
  return attempt({ feature, attempts, delay: 2000, repeatTimeout: false, beforeRetry: () => { if (shown) onReset(); shown = false; } }, (r) => talk('chatStream', r, feature, { ...req, onText: show }));
}
// Busca na web: { text, results }. `results` só vem do Claude; do Gemini vem vazio, e quem chama confere cada link.
const search = ({ feature, attempts = 3, maxUses = 8, system, prompt }) => attempt({ feature, attempts, delay: 3000 }, async (r) => (r.provider === 'gemini'
  ? { ...(await gemini.search({ system, prompt, feature, model: r.model, backup: r.backup, attempts: 1 })), results: [] }
  : claude.search({ system, prompt, maxUses, feature, model: r.model, backup: r.backup })));

const cheapest = (provider) => C.models().filter((x) => x.provider === provider).sort((a, b) => C.priceOf(a.id).output - C.priceOf(b.id).output)[0];
const PING = { parts: [{ text: 'Responda com ok verdadeiro.' }], schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }, timeoutMs: 30_000 };

const OWN = { id: 'transcricao', label: 'A IA própria' };
// Chave nova pelo painel: pergunta ao provedor antes de salvar. Recusada, nada muda e a chave atual continua valendo; qualquer outra
// falha (sem crédito, fora do ar) salva e diz o que faltou. Devolve { error } ou { model, problem }.
async function setKey(provider, value, by) {
  if (!C.ACCOUNTS[provider]) return { error: 'Provedor desconhecido.' };
  const c = keys.check(provider, value);
  if (c.error) return c;
  if (provider === 'propria' && !config.ownAi.url) return { error: 'Falta o endereço da IA própria no servidor (IA_PROPRIA_URL). Nada mudou.' };
  const m = provider === 'propria' ? OWN : cheapest(provider); let problem = null;
  try { await (provider === 'propria' ? require('./transcriber').ping(c.value) : ask({ provider, model: m.id, backup: false }, null, { ...PING, apiKey: c.value })); } catch (err) {
    const kind = kindOf(err);
    console.warn(`[ia] chave nova do ${C.ACCOUNTS[provider].label}: ${kind}`);
    if (kind === 'chave') return { error: `${C.the(provider)} recusou esta chave. Confira no ${C.ACCOUNTS[provider].where}. Nada mudou.` };
    problem = kind;
  }
  await keys.save(provider, c.value, by); await refresh();
  return { model: m, problem };
}
const refresh = () => { cache = { at: 0, value: cache.value }; return load(); };
const removeKey = async (provider, by) => { if (!C.ACCOUNTS[provider]) return { error: 'Provedor desconhecido.' }; await keys.remove(provider, by); await refresh(); return {}; };
const useServerKey = async (provider) => {
  if (!C.ACCOUNTS[provider]) return { error: 'Provedor desconhecido.' };
  if (!keys.info(provider).envReady) return { error: `Não há chave ${C.ofThe(provider)} no servidor.` };
  await keys.useServer(provider); await refresh(); return {};
};

// Imagem: { buffer, mime, model }. Só modelos da função "imagem" (hoje, todos do Gemini).
const generateImage = ({ feature = 'imagem', attempts = 2, ...req }) => attempt({ feature, attempts, delay: 3000, repeatTimeout: false }, (r) => gemini.generateImage({ ...req, feature, model: r.model, backup: r.backup }));

// Botão Testar: uma pergunta mínima ao modelo mais barato do provedor. Devolve { ok, model, ms } ou { ok: false, error }.
async function test(provider) {
  const p = C.ACCOUNTS[provider];
  if (!p) return { ok: false, error: 'Provedor desconhecido.' };
  if (!p.ready()) return { ok: false, error: `Falta a chave ${C.ofThe(provider)}. Cadastre em Contas.` };
  const m = provider === 'propria' ? OWN : cheapest(provider);
  const t0 = Date.now();
  try {
    if (provider === 'propria') await require('./transcriber').ping();
    else await attempt({ feature: null, attempts: 1, delay: 0, only: { provider, model: m.id, backup: false } }, (r) => ask(r, null, PING));
    return { ok: true, model: m, ms: Date.now() - t0 };
  } catch (err) { console.warn(`[ia] teste ${C.ofThe(provider)}:`, err.message); return { ok: false, error: friendlyError(err) }; }
}

// Mensagem para a equipe quando a IA falha (sem jargão).
const SAY = {
  credito: 'Os créditos da IA acabaram. Peça à gestão para colocar crédito e tente de novo.',
  chave: 'A conta da IA recusou o acesso. Peça à gestão para conferir em Gestão > Sistema > IA.',
  cota: 'A cota da IA acabou por agora. Tente de novo mais tarde.',
  tempo: 'A IA demorou demais para responder. Tente de novo.',
  recusa: 'A IA preferiu não responder a este pedido. Mude o texto e tente de novo.',
};
function friendlyError(err, fallback = 'A IA não conseguiu responder agora. Tente de novo em instantes.') {
  const kind = kindOf(err);
  return kind === 'desligada' ? String(err.message) : SAY[kind] || fallback;
}

// ---------------------------------------------------------------- tela da gestão
async function overview() {
  const s = await load();
  const features = Object.keys(C.FEATURES).map((key) => {
    const f = C.FEATURES[key]; const set = setupOf(key, s); const routes = routesOf(key, s); const rec = C.recommended(key);
    const why = (id) => { const p = C.providerOf(id); return s.providers?.[p] === false ? `o ${C.PROVIDERS[p].label} está desativado` : !C.PROVIDERS[p].ready() ? `o ${C.PROVIDERS[p].label} está sem chave` : null; };
    return { key, group: f.group, label: f.label, what: f.what, why: f.why, ...set, primaryModel: C.model(set.primary), backupModel: set.backup ? C.model(set.backup) : null,
      now: routes[0] ? C.model(routes[0].model) : null, primaryOut: why(set.primary), backupOut: set.backup ? why(set.backup) : null,
      recommended: { primary: C.model(rec.primary), backup: C.model(rec.backup) }, isRecommended: set.primary === rec.primary && set.backup === rec.backup, options: C.modelsFor(key) };
  });
  const providers = Object.entries(C.ACCOUNTS).map(([key, p]) => ({ key, label: p.label, company: p.company, env: p.env, where: p.where, only: p.only || null, of: C.ofThe(key), ready: p.ready(), on: s.providers?.[key] !== false, chave: keys.info(key) }));
  return { features, providers };
}
// Cada mudança devolve { error } ou {}.
async function setRoute(feature, { primary, backup }) {
  if (!C.FEATURES[feature]) return { error: 'Função desconhecida.' };
  const ok = new Set(C.modelsFor(feature).map((m) => m.id)); const second = backup || null;
  if (!ok.has(primary) || (second && !ok.has(second))) return { error: 'Escolha um modelo da lista.' };
  if (primary === second) return { error: 'A reserva precisa ser um modelo diferente do principal.' };
  await change((v) => { v.features[feature] = { ...v.features[feature], primary, backup: second }; });
  return {};
}
async function setAll({ primary, backup }) {
  const keys = Object.keys(C.FEATURES); const ids = new Set(C.models().map((m) => m.id)); const second = backup || null;
  if (!ids.has(primary) || (second && !ids.has(second))) return { error: 'Escolha um modelo da lista.' };
  if (primary === second) return { error: 'A reserva precisa ser um modelo diferente do principal.' };
  const fits = (k) => { const ok = new Set(C.modelsFor(k).map((m) => m.id)); return ok.has(primary) && (!second || ok.has(second)); };
  const skipped = keys.filter((k) => !fits(k));
  await change((v) => { for (const k of keys.filter(fits)) v.features[k] = { ...v.features[k], primary, backup: second }; });
  return { skipped: skipped.map((k) => C.FEATURES[k].label) };
}
// feature null = todas. O ligado/desligado continua como está.
const useRecommended = (feature = null) => change((v) => {
  for (const k of feature ? [feature] : Object.keys(v.features)) { const on = v.features[k]?.on; if (on === false) v.features[k] = { on }; else delete v.features[k]; }
});
const setOn = async (feature, on) => (C.FEATURES[feature] ? change((v) => { v.features[feature] = { ...v.features[feature], on: Boolean(on) }; }).then(() => ({})) : { error: 'Função desconhecida.' });
const setProvider = async (provider, on) => (C.ACCOUNTS[provider] ? change((v) => { v.providers[provider] = Boolean(on); }).then(() => ({})) : { error: 'Provedor desconhecido.' });

module.exports = {
  accountOn, generateJson, generateImage, chat, chatStream, search, imagePart: gemini.imagePart, ready, whyOff, friendlyError, kindOf, test,
  overview, setRoute, setAll, useRecommended, setOn, setProvider, setKey, removeKey, useServerKey, resetPauses: () => paused.clear(),
};
