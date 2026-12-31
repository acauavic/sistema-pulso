// Consumo da IA (Gestão > Sistema > IA, aba Consumo): cada chamada vira uma linha em ai_usage, com a função que chamou, o modelo, os
// tokens, se deu certo, se foi a reserva que atendeu e quanto custou pelo preço de tabela daquele dia (services/aiCatalog.js).
// É estimativa; a conta de verdade fica no Google AI Studio e no Claude Console.
const db = require('../db/pool');
const config = require('../config');
const C = require('./aiCatalog');
const keys = require('./aiKeys');

const SEARCH_PRICE = 0.01; // busca na web do Claude: US$ 10 por mil
// Custo em dólares de uma chamada pelo preço de hoje. Gemini cobra o raciocínio como saída, à parte; no Claude ele já vem dentro da
// saída, o que foi lido do cache sai mais barato e o que foi escrito nele (cache_write) custa 25% a mais.
function cost({ provider = 'gemini', model = null, input_tokens: i = 0, output_tokens: o = 0, thinking_tokens: t = 0, cached_tokens: c = 0, cache_write: w = 0, searches: n = 0, images = 0 }) {
  let p = C.priceOf(model || (provider === 'anthropic' ? 'claude-opus-5-6' : config.gemini.model));
  if (p.image) return Number(images) * p.image; // modelo que desenha: preço por imagem
  if (provider !== 'anthropic') return (Number(i) * p.input + (Number(o) + Number(t)) * p.output) / 1e6;
  if (p.long && Number(i) + Number(c) > 100_000) p = p.long;
  return ((Number(i) + Number(w) * 0.25) * p.input + Number(o) * p.output + Number(c) * p.cached) / 1e6 + Number(n) * SEARCH_PRICE;
}

// Guarda uma chamada. Nunca derruba quem chamou a IA: se o banco falhar, só avisa no log.
// `usage` no formato do Gemini (promptTokenCount…) ou, com provider 'anthropic', no da Anthropic (input_tokens, output_tokens,
// cache_read_input_tokens, server_tool_use.web_search_requests). A escrita no cache conta como entrada.
// `backup`: quem atendeu foi a reserva da função.
async function record({ feature = null, model = null, usage = null, ok = true, status = null, error = null, ms = null, provider = 'gemini', backup = false, images = 0 }) {
  try {
    const u = usage || {};
    const claude = provider === 'anthropic';
    const row = claude
      ? { input_tokens: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), output_tokens: u.output_tokens || 0, thinking_tokens: 0, cached_tokens: u.cache_read_input_tokens || 0, searches: u.server_tool_use?.web_search_requests || 0 }
      : { input_tokens: u.promptTokenCount || 0, output_tokens: u.candidatesTokenCount || 0, thinking_tokens: u.thoughtsTokenCount || 0, cached_tokens: u.cachedContentTokenCount || 0, searches: 0 };
    const usd = cost({ provider, model, ...row, cache_write: u.cache_creation_input_tokens || 0, images });
    await db.query(
      `INSERT INTO ai_usage (feature, model, input_tokens, output_tokens, thinking_tokens, cached_tokens, searches, provider, ok, status, error, ms, backup, cost_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [C.FEATURES[feature] ? feature : 'outros', model, ...Object.values(row), claude ? 'anthropic' : 'gemini', Boolean(ok), status, error ? String(error).slice(0, 300) : null, ms == null ? null : Math.round(ms), Boolean(backup), usd.toFixed(6)]);
  } catch (err) { console.warn('consumo da IA: não consegui registrar a chamada:', err.message); }
}

// Resumo dos últimos `days` dias: totais, por função e por modelo (do que mais custa para o que menos) e por dia (em Brasília).
// O custo é o que foi gravado na hora da chamada; linha antiga, sem custo, é calculada pelo preço de hoje.
async function report(days = 7) {
  const since = `${Number(days)} days`;
  const sums = `provider, model, count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed, count(*) FILTER (WHERE backup AND ok)::int AS backups,
    coalesce(sum(input_tokens),0)::bigint AS input_tokens, coalesce(sum(output_tokens),0)::bigint AS output_tokens,
    coalesce(sum(thinking_tokens),0)::bigint AS thinking_tokens, coalesce(sum(cached_tokens),0)::bigint AS cached_tokens, coalesce(sum(searches),0)::int AS searches,
    cost_usd IS NULL AS uncosted, sum(cost_usd) AS stored`;
  const by = 'provider, model, cost_usd IS NULL';
  const [{ rows: total }, { rows: byFeature }, { rows: byDay }, stopped] = await Promise.all([
    db.query(`SELECT ${sums} FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY ${by}`, [since]),
    db.query(`SELECT feature, ${sums} FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY feature, ${by}`, [since]),
    db.query(`SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day, ${sums}
                FROM ai_usage WHERE created_at > now() - $1::interval GROUP BY 1, ${by} ORDER BY 1 DESC`, [since]),
    stops(),
  ]);
  const KEYS = ['calls', 'failed', 'backups', 'input_tokens', 'output_tokens', 'thinking_tokens', 'cached_tokens', 'searches'];
  const zero = () => ({ ...Object.fromEntries(KEYS.map((x) => [x, 0])), cost: 0 });
  const merge = (rows, keyOf) => {
    const out = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      const acc = out.get(k) || zero();
      for (const x of KEYS) acc[x] += Number(r[x]) || 0;
      acc.cost += r.uncosted ? cost(r) : Number(r.stored);
      out.set(k, acc);
    }
    return out;
  };
  const t = merge(total, () => 'all').get('all') || zero();
  const share = (r) => ({ ...r, share: t.cost > 0 ? r.cost / t.cost : 0 });
  const costly = (a, b) => b.cost - a.cost || b.calls - a.calls;
  const features = [...merge(byFeature, (r) => r.feature)].map(([feature, r]) => share({ ...r, feature, label: C.label(feature) })).sort(costly);
  const models = [...merge(total, (r) => `${r.provider}|${r.model || ''}`)].map(([k, r]) => { const [provider, id] = k.split('|'); return share({ ...r, provider, model: id, label: id ? C.model(id).label : C.PROVIDERS[provider]?.label || provider }); }).sort(costly);
  const days_ = [...merge(byDay, (r) => r.day)].map(([day, r]) => ({ ...r, day })).sort((a, b) => (a.day < b.day ? 1 : -1));
  return { days: Number(days), total: t, features, models, byDay: days_, stopped };
}

// Conta parada: a última chamada do provedor (nas últimas 24 h) foi recusada por falta de crédito, limite de gasto ou chave.
// Devolve [{ provider, at, text }]; vazio = tudo de pé.
async function stops() {
  const { rows } = await db.query("SELECT DISTINCT ON (provider) provider, created_at, ok, status, error FROM ai_usage WHERE created_at > now() - interval '1 day' ORDER BY provider, id DESC");
  const ai = require('./ai'); const { kindOf } = ai;
  await ai.ready('assistente'); // garante as chaves lidas
  // Falha de antes da troca da chave, ou de conta que ficou sem chave, já não diz nada.
  const stale = (r) => { const p = C.PROVIDERS[r.provider]; const at = p && keys.info(r.provider).at; return !p || !p.ready() || (at && new Date(at) > new Date(r.created_at)); };
  return rows.filter((r) => !r.ok && !stale(r)).map((r) => {
    const p = C.PROVIDERS[r.provider]; const kind = p && kindOf({ message: r.error, status: r.status });
    if (kind === 'credito') {
      const text = /spending cap|spend(ing)? limit/i.test(r.error) ? `O limite de gasto do ${p.label} foi atingido: as chamadas a ele estão sendo recusadas até subir o limite no ${p.where}.` : `Os créditos do ${p.label} acabaram: as chamadas a ele estão sendo recusadas. Ponha crédito no ${p.where}.`;
      return { provider: r.provider, kind, at: r.created_at, text };
    }
    if (kind === 'chave') return { provider: r.provider, kind, at: r.created_at, text: `A chave do ${p.label} foi recusada. Crie outra no ${p.where} e troque em Gestão > Sistema > IA.` };
    return null;
  }).filter(Boolean);
}

const purge = () => db.query("DELETE FROM ai_usage WHERE created_at < now() - interval '400 days'");

module.exports = { cost, record, report, stops, purge };
