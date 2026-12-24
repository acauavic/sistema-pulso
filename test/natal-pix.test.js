const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const pix = require('../src/services/pix');

describe('PIX: BR Code (copia e cola) e QR Code', () => {
  it('CRC16-CCITT confere com o valor de referência', () => {
    assert.equal(pix.crc16('123456789'), '29B1');
  });

  it('monta o payload com chave, valor, favorecido, cidade, txid e CRC', () => {
    const p = pix.payload({ key: '65698052000129', name: 'CEPAC Barueri', city: 'Barueri', amountCents: 12000, txid: 'NATAL0042' });
    assert.ok(p.startsWith('000201'));
    assert.ok(p.includes('0014br.gov.bcb.pix011465698052000129'));
    assert.ok(p.includes('52040000'));
    assert.ok(p.includes('5303986'));
    assert.ok(p.includes('5406120.00'));
    assert.ok(p.includes('5802BR'));
    assert.ok(p.includes('5913CEPAC BARUERI'));
    assert.ok(p.includes('6007BARUERI'));
    assert.ok(p.includes('62130509NATAL0042'));
    const body = p.slice(0, -4);
    assert.ok(body.endsWith('6304'));
    assert.equal(p.slice(-4), pix.crc16(body));
  });

  it('valor com milhar sai com ponto decimal', () => {
    const p = pix.payload({ key: 'k', name: 'X', city: 'Y', amountCents: 125050, txid: 'A' });
    assert.ok(p.includes('54071250.50'));
  });

  it('nome com acento e longo: sem acento, maiúsculo, até 25; txid só alfanumérico', () => {
    const p = pix.payload({ key: '65698052000129', name: 'Associação Beneficente São José de Barueri', city: 'São Paulo de Olivença do Norte', amountCents: 5000, txid: 'natal-42!' });
    assert.ok(p.includes('5925ASSOCIACAO BENEFICENTE '));
    assert.ok(p.includes('6015SAO PAULO DE OL'));
    assert.ok(p.includes('0507natal42'));
    assert.equal(p.slice(-4), pix.crc16(p.slice(0, -4)));
  });

  it('nome cortado num espaço não deixa espaço no fim', () => {
    const p = pix.payload({ key: 'k', name: 'ABCDEFGHIJKLMNOPQRSTUVWX YZ', city: 'Y', amountCents: 100, txid: 'A' });
    assert.ok(p.includes('5924ABCDEFGHIJKLMNOPQRSTUVWX6001Y'));
  });

  it('txid vazio vira ***', () => {
    const p = pix.payload({ key: 'k', name: 'X', city: 'Y', amountCents: 100, txid: '' });
    assert.ok(p.includes('62070503***'));
  });

  it('gera o QR Code em SVG', async () => {
    const svg = await pix.qrSvg(pix.payload({ key: 'k', name: 'X', city: 'Y', amountCents: 100, txid: 'A' }));
    assert.ok(svg.trim().startsWith('<svg'));
  });
});
