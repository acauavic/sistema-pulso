// PIX "copia e cola" (BR Code estático, padrão EMV do Banco Central) e o QR Code dele, montados aqui mesmo: nada de serviço de
// fora. O dinheiro vai direto para a chave informada; o txid identifica a doação no extrato de quem recebe.
const QRCode = require('qrcode');

// CRC16-CCITT-FALSE (polinômio 0x1021, início 0xFFFF), em 4 dígitos hexadecimais maiúsculos.
function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
// Nome e cidade: só ASCII (sem acento), maiúsculas, no limite do padrão.
const ascii = (text, max) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max).trimEnd();

function payload({ key, name, city, amountCents, txid }) {
  const id = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const body = [
    field('00', '01'),
    field('26', field('00', 'br.gov.bcb.pix') + field('01', String(key).trim())),
    field('52', '0000'),
    field('53', '986'),
    field('54', (Number(amountCents) / 100).toFixed(2)),
    field('58', 'BR'),
    field('59', ascii(name, 25) || 'RECEBEDOR'),
    field('60', ascii(city, 15) || 'BRASIL'),
    field('62', field('05', id)),
  ].join('') + '6304';
  return body + crc16(body);
}

const qrSvg = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });

module.exports = { crc16, payload, qrSvg };
