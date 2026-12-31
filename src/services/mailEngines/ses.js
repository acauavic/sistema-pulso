// Motor de envio da newsletter: Amazon SES, pela porta SMTP (o nodemailer já é do projeto; não precisa do SDK da AWS).
// O motor só entrega. Lista, conteúdo e medição são do Studio; trocar de motor é escrever outro arquivo com estas mesmas funções.
// Sem "Enviar de verdade" ligado, ou sem usuário e senha, nada sai: a mensagem fica em `outbox` (modo de teste).
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const outbox = []; const OUTBOX_MAX = 500; // modo de teste: guarda só as últimas, para a memória não crescer
let pool = null; let poolKey = '';
// MAIL_DRY_RUN=true (desenvolvimento e testes) vence tudo: nem com o envio ligado no painel a mensagem sai.
const dry = () => require('../../config').mailDryRun;
const ready = (s) => Boolean(!dry() && s && s.live && s.user && s.pass && s.fromEmail);
// A fila de uma edição pode andar? No modo de teste do servidor, sim (e nada sai). Fora dele, só com o envio ligado e a senha no lugar:
// é isto que impede uma edição de ser marcada como enviada sem ter saído.
const can = (s) => dry() || ready(s);
function transport(s) {
  const key = crypto.createHash('sha256').update([s.host, s.port, s.user, s.pass, s.perSecond].join('|')).digest('hex');
  if (pool && key === poolKey) return pool;
  if (pool) pool.close();
  poolKey = key;
  // maxRequeues: 0 → se a conexão cair no meio de uma mensagem, o nodemailer NÃO manda de novo sozinho (poderia chegar duas vezes).
  pool = nodemailer.createTransport({ host: s.host, port: s.port, secure: [465, 2465].includes(s.port), requireTLS: ![465, 2465].includes(s.port), auth: { user: s.user, pass: s.pass },
    pool: true, maxConnections: 4, maxMessages: 500, maxRequeues: 0, rateDelta: 1000, rateLimit: s.perSecond, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 });
  return pool;
}
// O que fazer com um erro de envio:
//   conta   → o problema é do remetente (usuário ou senha, conta pausada, cota do dia, remetente não verificado): para a edição, ninguém é pulado;
//   tentar  → o servidor disse "agora não" (4xx) ou nem chegou a conectar: a mensagem com certeza não saiu, vale tentar de novo;
//   destino → o servidor recusou este endereço (5xx): não adianta repetir;
//   incerto → a conexão caiu no meio: não dá para saber se saiu, então não repete.
function classify(err) {
  const code = String(err?.code || ''); const rc = Number(err?.responseCode) || 0; const text = `${code} ${err?.message || ''} ${err?.response || ''}`;
  if (code === 'EAUTH' || [530, 534, 535].includes(rc) || /quota|sending paused|not authorized|access denied|not verified|credential/i.test(text)) return 'conta';
  if (rc >= 400 && rc < 500) return 'tentar';
  if (rc >= 500) return 'destino';
  if (err?.command === 'CONN' || /^(EDNS|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNECTION|EHOSTUNREACH|ENETUNREACH|ETLS)$/.test(code)) return 'tentar';
  return 'incerto';
}

// msg: { to, subject, html, text, headers, tags: { issue, send, sub, kind } }. Devolve { id, dry }.
async function send(s, msg) {
  const from = { name: s.fromName || 'pulso.news', address: s.fromEmail || 'news@exemplo.test' };
  const tags = Object.entries(msg.tags || {}).filter(([, v]) => v != null).map(([k, v]) => `${k}=${String(v).replace(/[^A-Za-z0-9_-]/g, '')}`).join(', ');
  const headers = { ...(msg.headers || {}), ...(s.configSet ? { 'X-SES-CONFIGURATION-SET': s.configSet } : {}), ...(tags ? { 'X-SES-MESSAGE-TAGS': tags } : {}) };
  if (!ready(s)) {
    outbox.push({ from, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text, headers, tags: msg.tags || {} }); if (outbox.length > OUTBOX_MAX) outbox.splice(0, outbox.length - OUTBOX_MAX);
    return { id: `teste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, dry: true };
  }
  const info = await transport(s).sendMail({ from, to: msg.to, replyTo: s.replyTo || undefined, subject: msg.subject, html: msg.html, text: msg.text, headers });
  const m = String(info.response || '').match(/\b([0-9a-f]{16}-[0-9a-f-]{20,})\b/i); // o SES devolve o id dele na resposta "250 Ok <id>"
  return { id: m ? m[1] : info.messageId || null, dry: false };
}
// Confere usuário e senha sem enviar nada.
async function verify(s) {
  if (!s.user || !s.pass) return { ok: false, error: 'Faltam o usuário e a senha de envio.' };
  if (dry()) return { ok: true, dry: true };
  const t = nodemailer.createTransport({ host: s.host, port: s.port, secure: [465, 2465].includes(s.port), requireTLS: ![465, 2465].includes(s.port), auth: { user: s.user, pass: s.pass }, connectionTimeout: 12_000, greetingTimeout: 12_000 });
  try { await t.verify(); return { ok: true }; } catch (err) {
    return { ok: false, error: /auth|535|credentials/i.test(`${err.code} ${err.message}`) ? 'O SES recusou o usuário ou a senha de envio.' : 'Não deu para falar com o servidor de envio agora. Tente de novo.' };
  } finally { t.close(); }
}

module.exports = { name: 'Amazon SES', outbox, ready, can, send, verify, classify };
