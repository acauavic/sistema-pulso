// Chaves das contas de IA. A do painel (tabela ai_keys) ganha da do servidor (.env); removida no painel, nenhuma das duas vale.
// No banco ela fica cifrada (AES-256-GCM) com uma chave derivada do SESSION_SECRET, que não está no banco nem no backup dele: trocar o
// SESSION_SECRET inutiliza o que foi salvo, e a tela pede a chave de novo. O valor nunca volta para a tela, para o log ou para a auditoria.
const crypto = require('crypto');
const config = require('../config');
const db = require('../db/pool');

const ENV = {
  anthropic: { on: () => Boolean(config.anthropicConfigured), key: () => config.anthropic.key },
  propria: { on: () => Boolean(config.ownAiConfigured), key: () => config.ownAi.key },
  gemini: { on: () => Boolean(config.geminiConfigured), key: () => config.gemini.key },
};

const secret = () => Buffer.from(crypto.hkdfSync('sha256', String(config.sessionSecret), 'health-scale-studio', 'chaves-da-ia', 32));
function seal(provider, value) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', secret(), iv).setAAD(Buffer.from(provider));
  const body = Buffer.concat([c.update(value, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), body].map((x) => (Buffer.isBuffer(x) ? x.toString('base64url') : x)).join('.');
}
function open(provider, text) {
  try {
    const [, iv, tag, body] = String(text).split('.').map((x) => Buffer.from(x, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', secret(), iv, { authTagLength: 16 }).setAAD(Buffer.from(provider)).setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString('utf8');
  } catch { return null; }
}

let saved = {}; // o que o banco tem: { [provider]: { key, removed, broken, at, by } }
// Lê o banco. Devolve os provedores cuja chave mudou desde a última leitura (services/ai.js tira a pausa deles).
async function load() {
  const { rows } = await db.query('SELECT k.provider, k.cipher, k.changed_at, u.name FROM ai_keys k LEFT JOIN users u ON u.id = k.changed_by');
  const next = {};
  for (const r of rows) {
    const same = saved[r.provider]?.cipher === r.cipher && !saved[r.provider]?.broken ? saved[r.provider] : null;
    const key = r.cipher ? same?.key ?? open(r.provider, r.cipher) : null;
    next[r.provider] = { cipher: r.cipher, key, removed: !r.cipher, broken: Boolean(r.cipher && !key), at: r.changed_at, by: r.name };
  }
  const changed = Object.keys(ENV).filter((p) => (saved[p]?.cipher) !== (next[p]?.cipher));
  saved = next;
  return changed;
}

const usesEnv = (p) => !saved[p] || saved[p].broken;
const get = (p) => (usesEnv(p) ? (ENV[p].on() ? ENV[p].key() : null) : saved[p].key);
const has = (p) => (usesEnv(p) ? ENV[p].on() : Boolean(saved[p].key));

// Para a tela: de onde vem a chave e os quatro últimos caracteres (só de chave comprida, para nunca mostrar uma inteira).
function info(p) {
  const s = saved[p]; const key = get(p);
  return { source: has(p) ? (usesEnv(p) ? 'servidor' : 'painel') : null, end: key && key.length >= 20 ? key.slice(-4) : null, at: s?.at || null, by: s?.by || null,
    removed: Boolean(s?.removed), broken: Boolean(s?.broken), envReady: ENV[p].on(), own: Boolean(s) };
}

// O que a pessoa colou serve? Nada fora do alfabeto das chaves: um caractere estranho faria o erro da requisição repetir a chave no log.
function check(p, value) {
  const v = String(value || '').trim();
  if (!v) return { error: 'Cole a chave.' };
  if (p === 'anthropic' && !v.startsWith('sk-ant-')) return { error: 'Esta não parece uma chave do Claude: ela começa com "sk-ant-". Nada mudou.' };
  if (p === 'propria' && !v.startsWith('ia_')) return { error: 'Esta não parece uma chave da IA própria: ela começa com "ia_". Nada mudou.' };
  if (p === 'gemini' && /^(sk-|ia_)/.test(v)) return { error: 'Esta não parece uma chave do Gemini. Nada mudou.' };
  if (!/^[A-Za-z0-9._-]{20,300}$/.test(v)) return { error: 'A chave está incompleta ou tem um caractere a mais. Copie de novo e cole. Nada mudou.' };
  return { value: v };
}

const put = (p, cipher, by) => db.query(`INSERT INTO ai_keys (provider, cipher, changed_by) VALUES ($1,$2,$3)
  ON CONFLICT (provider) DO UPDATE SET cipher = EXCLUDED.cipher, changed_by = EXCLUDED.changed_by, changed_at = now()`, [p, cipher, by]);
const save = (p, value, by) => put(p, seal(p, value), by);
const remove = (p, by) => put(p, null, by);
const useServer = (p) => db.query('DELETE FROM ai_keys WHERE provider = $1', [p]);

module.exports = { load, get, has, info, check, save, remove, useServer };
