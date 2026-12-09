// A cartinha do embaixador em PDF (Natal que Pulsa): uma página A5 com o pedido, o valor e o QR Code do PIX. Segue o visual da
// página pública (bone, papel, vermelho de Natal) e usa as fontes do repositório.
const { PDFDocument } = require('@napi-rs/canvas');
const QRCode = require('qrcode');
const covers = require('./covers');

const W = 840; const H = 1190; const M = 64; // desenhado em dobro; a página sai em A5 (420 x 595 pt)
const C = { bone: '#F0EDE3', paper: '#FFFDF6', white: '#FFFFFF', black: '#0A0A0A', text2: '#3A3832', muted: '#5C5850', line: '#E2DDD0', red: '#B5301C' };
const sans = (w) => (s) => `${w} ${s}px Inter`;
const mono = (w) => (s) => `${w} ${s}px "JetBrains Mono"`;
const display = (s) => `700 ${s}px "Space Grotesk"`;
const serif = (s) => `italic 400 ${s}px "Instrument Serif"`;

function wrap(ctx, text, width) {
  const lines = []; let line = '';
  for (const raw of String(text).split(/\s+/)) {
    let word = raw;
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width) { line = next; continue; }
    if (line) lines.push(line);
    while (ctx.measureText(word).width > width) { // palavra maior que a linha
      let n = word.length - 1;
      while (n > 1 && ctx.measureText(word.slice(0, n)).width > width) n--;
      lines.push(word.slice(0, n)); word = word.slice(n);
    }
    line = word;
  }
  return line ? [...lines, line] : lines;
}

// Diminui a letra até o texto caber no número de linhas.
function fit(ctx, text, { font, size, min, width, lines }) {
  for (let s = size; ; s -= 2) {
    ctx.font = font(s);
    const out = wrap(ctx, text, width);
    if (out.length <= lines || s <= min) return { size: s, lines: out };
  }
}

function draw(ctx, { donor, cartinha, valor, txid, copiaECola }) {
  const put = (text, x, y, font, color, align = 'left') => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(text, x, y); };
  const block = (text, x, y, color, opts, leading) => {
    const b = fit(ctx, text, opts);
    b.lines.forEach((l, i) => put(l, x, y + b.size + i * b.size * leading, opts.font(b.size), color));
    return y + b.size * (1 + (b.lines.length - 1) * leading);
  };
  ctx.fillStyle = C.bone; ctx.fillRect(0, 0, W, H);

  // marca da campanha
  let x = M;
  for (const [t, font, color] of [['natal ', display(38), C.black], ['que ', serif(42), C.red], ['pulsa', display(38), C.black], ['.', display(38), C.red]]) {
    put(t, x, 94, font, color); x += ctx.measureText(t).width;
  }
  put('ATÉ 15/12', W - M, 92, mono(500)(20), C.muted, 'right');
  block(`${donor}, esta cartinha está guardada para você.`, M, 134, C.black, { font: display, size: 44, min: 22, width: W - 2 * M, lines: 2 }, 1.12);

  // a carta
  const top = 268; const height = 460; const px = M + 44; const inner = W - 2 * px;
  ctx.beginPath(); ctx.roundRect(M, top, W - 2 * M, height, 20); ctx.fillStyle = C.paper; ctx.fill();
  ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.stroke();
  put(`CARTINHA•${String(cartinha.numero).padStart(3, '0')}`, px, top + 62, mono(500)(22), C.red);
  ctx.beginPath(); // o batimento da campanha
  [[8, 100], [176, 100], [200, 80], [224, 112], [310, 30], [396, 112], [420, 80], [444, 100], [612, 100]]
    .forEach(([bx, by], i) => ctx[i ? 'lineTo' : 'moveTo'](W - px - 150 + bx * 0.242, top + 34 + by * 0.242));
  ctx.strokeStyle = C.black; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke();
  put('Meu Natal vai pulsar com…', px, top + 138, serif(38), C.text2);
  block(cartinha.presente, px, top + 152, C.red, { font: serif, size: 84, min: 34, width: inner, lines: 2 }, 1);
  const who = fit(ctx, `${cartinha.nome}, ${cartinha.faixa_etaria}`, { font: sans(600), size: 28, min: 12, width: inner, lines: 1 });
  put(who.lines[0], px, top + height - 78, sans(600)(who.size), C.black);
  put('O nome é inventado, para proteger a criança.', px, top + height - 40, sans(400)(21), C.muted);

  // o PIX
  const qr = QRCode.create(copiaECola, { errorCorrectionLevel: 'M' }).modules;
  const box = 300; const qy = 770; const quiet = 4; const cell = box / (qr.size + quiet * 2);
  ctx.fillStyle = C.white; ctx.fillRect(M, qy, box, box);
  ctx.fillStyle = C.black;
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) if (qr.get(r, c)) ctx.fillRect(M + (c + quiet) * cell, qy + (r + quiet) * cell, cell + 0.15, cell + 0.15);
  }
  const tx = M + box + 40; const tw = W - M - tx;
  put('DOE POR PIX', tx, qy + 24, mono(500)(20), C.red);
  const v = fit(ctx, valor.replace(/\s/g, ' '), { font: display, size: 62, min: 30, width: tw, lines: 1 });
  put(v.lines[0], tx, qy + 92, display(v.size), C.black);
  const y = block('Direto na conta do CEPAC Barueri, que compra o presente e entrega.', tx, qy + 116, C.text2, { font: sans(400), size: 23, min: 23, width: tw, lines: 3 }, 1.4);
  put('CNPJ 65.698.052/0001-29', tx, y + 46, mono(500)(19), C.black);
  put(`IDENTIFICADOR ${txid}`, tx, y + 78, mono(400)(19), C.muted);
  put('Está no celular? Use o código PIX que mandamos na conversa.', M, 1122, sans(400)(22), C.text2);
}

function render(data) {
  covers.ensureFonts();
  const doc = new PDFDocument({ title: `Natal que Pulsa, cartinha ${String(data.cartinha.numero).padStart(3, '0')}` });
  const ctx = doc.beginPage(W / 2, H / 2);
  ctx.scale(0.5, 0.5);
  draw(ctx, data);
  doc.endPage();
  return doc.close();
}

module.exports = { render };
