// Segredo guardado no banco (a senha de envio da newsletter): cifrado com AES-256-GCM e uma chave derivada do SESSION_SECRET, que não
// está no banco nem no backup dele. Mesmo desenho das chaves da IA (services/aiKeys.js). O valor nunca volta para a tela nem para o log.
const crypto = require('crypto');
const config = require('../config');

const key = (purpose) => Buffer.from(crypto.hkdfSync('sha256', String(config.sessionSecret || 'dev'), 'health-scale-studio', purpose, 32));
function seal(purpose, value) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key(purpose), iv);
  const body = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}
function open(purpose, text) {
  try {
    const [, iv, tag, body] = String(text).split('.').map((x) => Buffer.from(x, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(purpose), iv, { authTagLength: 16 }).setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString('utf8');
  } catch { return null; }
}
// Assinatura curta para endereços públicos (confirmar, sair, clique): quem não tem o segredo não monta um válido.
const mac = (purpose, text) => crypto.createHmac('sha256', key(purpose)).update(text).digest('base64url').slice(0, 22);
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = { seal, open, mac, same };
