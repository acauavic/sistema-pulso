// Imagens do blog pulso.news feitas na hora, a partir da foto de cada matéria:
// - `card`: a capa de compartilhamento (WhatsApp, Facebook, X, LinkedIn), 1200×630: a foto, um escurecido por cima e o título. O escurecido
//   é medido, não fixo: sobe até o texto ter contraste de sobra sobre o ponto mais claro da foto que fica atrás dele.
// - `crop`: a mesma foto sem texto em 16:9, 4:3 e 1:1, com 1200 px ou mais. É a que o Google recebe (ele pede para evitar imagem com texto).
// O arquivo fica no disco (a pasta do webImage, limpa pela mesma rotina) e é refeito quando o título ou a foto mudam.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ensureFonts, engine } = require('./covers');
const webImage = require('./webImage');

const VERSION = 1; // mudou o desenho? some 1: todas as capas são refeitas e as redes veem um endereço novo
const W = 1200; const H = 630; const PAD = 64;
const LIME = '#C8FF42';
const MIN = { title: 7, small: 4.5 }; // contraste mínimo (WCAG AAA no título, AA no resto)
const RATIOS = { '16x9': [1600, 900], '4x3': [1600, 1200], '1x1': [1200, 1200] };

const hash = (...parts) => crypto.createHash('sha1').update(JSON.stringify([VERSION, ...parts])).digest('hex');
// A foto ocupa a área toda; o que sobra na altura sai mais de baixo do que de cima, onde costuma estar o rosto.
function cover(ctx, img, w, h) {
  const k = Math.max(w / img.width, h / img.height); const sw = w / k; const sh = h / k;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) * 0.35, sw, sh, 0, 0, w, h);
}
// O ponto mais claro (percentil 99) atrás de um retângulo.
function brightest(ctx, r) {
  const x = Math.max(0, Math.floor(r.x)); const y = Math.max(0, Math.floor(r.y));
  const { data } = ctx.getImageData(x, y, Math.min(W - x, Math.ceil(r.w)), Math.min(H - y, Math.ceil(r.h)));
  const lums = [];
  for (let i = 0; i < data.length; i += 12) lums.push(engine.luminance(data[i], data[i + 1], data[i + 2])); // um pixel a cada três
  lums.sort((a, b) => a - b);
  return lums[Math.floor(lums.length * 0.99)] || 0;
}

const font = (ctx, weight, size, family = 'Inter', tracking = 0) => { ctx.font = `${weight} ${size}px "${family}"`; ctx.letterSpacing = `${tracking * size}px`; };
function wrap(ctx, text, width) {
  const lines = []; let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  return line ? [...lines, line] : lines;
}
// O maior tamanho em que o título cabe em até 4 linhas, sem palavra sozinha na última quando dá para equilibrar.
function fit(ctx, text, width, height) {
  for (let size = 80; ; size -= 2) {
    font(ctx, 600, size, 'Inter', -0.028);
    const lines = wrap(ctx, text, width); const lh = size * 1.12;
    const wide = lines.some((l) => ctx.measureText(l).width > width);
    if ((!wide && lines.length <= 4 && lines.length * lh <= height) || size <= 34) {
      for (let w = width * 0.95; w > width * 0.6; w -= width * 0.05) { // linhas de tamanho parecido
        const tight = wrap(ctx, text, w); if (tight.length > lines.length || tight.some((l) => ctx.measureText(l).width > w)) break; lines.splice(0, lines.length, ...tight);
      }
      return { size, lines, lh };
    }
  }
}

function wordmark(ctx, x, y, size) {
  font(ctx, 700, size, 'Space Grotesk', -0.06); ctx.fillStyle = '#FFFFFF'; ctx.fillText('pulso', x, y);
  let at = x + ctx.measureText('pulso').width; ctx.fillStyle = LIME; ctx.fillText('.', at, y); at += ctx.measureText('.').width;
  font(ctx, 400, size, 'Space Grotesk', -0.05); ctx.fillStyle = '#FFFFFF'; ctx.fillText('news', at + size * 0.02, y);
}

// Desenha a capa. Devolve { buffer, contrast: { title, small }, shade } (o teste confere o contraste medido).
async function draw({ title, kicker = '', photo = null }) {
  ensureFonts();
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d'); ctx.textBaseline = 'alphabetic';
  const text = String(title).replace(/\s+/g, ' ').trim(); const label = String(kicker || '').replace(/\s+/g, ' ').trim();
  const t = fit(ctx, text, W - PAD * 2, 350);
  const top = H - PAD - t.lines.length * t.lh; // o bloco fica apoiado embaixo
  font(ctx, 600, 30); const labelW = label ? ctx.measureText(label).width : 0;
  const zones = [
    { x: PAD, y: top, w: W - PAD * 2, h: H - PAD - top, fg: 1, need: MIN.title, key: 'title' },
    ...(label ? [{ x: PAD, y: top - 58, w: labelW, h: 40, fg: engine.luminance(...engine.hexToRgb(LIME)), need: MIN.small, key: 'small' }] : []),
    { x: PAD, y: 48, w: 230, h: 52, fg: 1, need: MIN.small, key: 'small' },
  ];
  const img = photo ? await loadImage(photo) : null;
  let shade = 0.62; let seen;
  for (;;) {
    ctx.fillStyle = '#0A0A0A'; ctx.fillRect(0, 0, W, H);
    if (img) {
      cover(ctx, img, W, H);
      // Um degradê só, contínuo: escuro no logotipo, mais leve no meio (onde a foto aparece) e escuro atrás do texto. As curvas são suaves
      // (cosseno), para não aparecer faixa nem numa foto branca.
      const mid = shade * 0.88; const ease = (n) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, n)))) / 2;
      const flat = Math.max(120, top - 62); const from = Math.min(110, flat - 10); const deep = Math.min(0.97, shade + 0.12);
      const at = (y) => { if (y <= from) return shade; if (y >= flat) return shade + (deep - shade) * ((y - flat) / (H - flat)); const n = (y - from) / (flat - from); return n < 0.5 ? shade - (shade - mid) * ease(n * 2) : mid + (shade - mid) * ease(n * 2 - 1); };
      const g = ctx.createLinearGradient(0, 0, 0, H);
      for (let i = 0; i <= 42; i += 1) g.addColorStop(i / 42, `rgba(10,10,10,${at((i / 42) * H).toFixed(3)})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    seen = { title: 21, small: 21 };
    for (const z of zones) { z.ratio = engine.contrast(z.fg, brightest(ctx, z)); seen[z.key] = Math.min(seen[z.key], z.ratio); }
    if (!img || shade >= 0.94 || zones.every((z) => z.ratio >= z.need)) break;
    shade += 0.04;
  }
  if (!img) { ctx.fillStyle = LIME; ctx.fillRect(PAD, H - 10, 160, 10); }
  wordmark(ctx, PAD, 88, 44);
  if (label) { font(ctx, 600, 30); ctx.fillStyle = LIME; ctx.fillText(label, PAD, top - 26); }
  font(ctx, 600, t.size, 'Inter', -0.028); ctx.fillStyle = '#FFFFFF';
  t.lines.forEach((l, i) => ctx.fillText(l, PAD, top + t.size * 0.9 + i * t.lh));
  return { buffer: canvas.toBuffer('image/jpeg', 88), contrast: seen, shade, size: t.size, lines: t.lines };
}

async function cropped(photo, ratio) {
  const img = await loadImage(photo); const [rw, rh] = RATIOS[ratio];
  const natural = Math.min(img.width, img.height * (rw / rh)); const w = Math.round(Math.min(rw, Math.max(1200, natural))); const h = Math.round(w * (rh / rw));
  const canvas = createCanvas(w, h); cover(canvas.getContext('2d'), img, w, h);
  return canvas.toBuffer('image/jpeg', 88);
}

// ---------------------------------------------------------------- disco: cada imagem é feita uma vez; pedidos iguais ao mesmo tempo esperam a mesma
const inflight = new Map(); let queue = Promise.resolve();
async function stored(id, make) {
  const file = path.join(path.dirname(webImage.fileFor('blog', '', 0)), `blog-${id}.jpg`);
  try { if (fs.statSync(file).size > 0) return file; } catch { /* ainda não existe */ }
  if (inflight.has(id)) return inflight.get(id);
  const job = queue.then(make).then(async (buf) => { // uma por vez: foto aberta ocupa memória
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`; await fs.promises.writeFile(tmp, buf); await fs.promises.rename(tmp, file);
    return file;
  }).finally(() => inflight.delete(id));
  queue = job.catch(() => {}); inflight.set(id, job);
  return job;
}
async function photoOf(key) {
  const obj = await require('./b2').getObject(key);
  if (!obj) throw new Error('A foto não está no armazenamento.');
  return Buffer.from(await obj.arrayBuffer());
}

// spec: { title, kicker, key } (key = a foto no armazenamento, ou nada). `version` vai no endereço, para a rede social buscar a nova.
const version = (spec) => hash('card', spec.title, spec.kicker || '', spec.key || '').slice(0, 10);
const card = (spec) => stored(hash('card', spec.title, spec.kicker || '', spec.key || ''), async () => {
  const photo = spec.key ? await photoOf(spec.key).catch((err) => { console.warn('[capa do blog]', err.message); return null; }) : null;
  if (spec.key && !photo) throw new Error('A foto não abriu agora.'); // não guarda uma capa sem a foto
  return (await draw({ ...spec, photo })).buffer;
});
const crop = (key, ratio) => stored(hash('foto', key, ratio), async () => cropped(await photoOf(key), ratio));

module.exports = { W, H, MIN, RATIOS, draw, cropped, card, crop, version };
