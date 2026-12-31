// Modelos do carrossel de notícias da saúde (Instagram do Pulso, 1080×1350). Peça externa: segue o manual de marca do Pulso
// (preto domina, lime pulsa, plum para o especial, Space Grotesk no título, JetBrains Mono nos dados, Inter no texto).
// Cada modelo devolve slides no formato do motor de capas (src/public/design/engine.js), então o editor completo abre e mexe
// em qualquer slide. Três modelos:
//   - manchete: carrossel, foto grande + título forte sobre preto (o padrão de todo dia);
//   - boletim: carrossel, fundo bone, foto emoldurada, leitura de jornal (notícia de serviço, política pública);
//   - destaque: post único, foto cheia, logotipo no alto e manchete centralizada embaixo (notícia rápida, de portal).
// Sem foto, o modelo continua de pé (a capa vira tipográfica).
const { engine, measureContext } = require('./covers');

const { BRAND, FONTS } = engine;
const W = 1080; const H = 1350; const M = 84; // margem lateral
const BODY = { family: 'Inter', weight: 500, italic: false };
const DISPLAY = FONTS.display; const MONO = FONTS.mono;
const MAX_ZOOM = 2.2; // acima disso a foto fica borrada

const MODELS = {
  manchete: { label: 'Manchete', hint: 'Foto grande e título forte sobre preto. O padrão do dia a dia.' },
  boletim: { label: 'Boletim', hint: 'Fundo claro e foto emoldurada. Para notícia de serviço e política pública.' },
  destaque: { label: 'Destaque', hint: 'Post único: foto cheia e a manchete centralizada embaixo. Para a notícia rápida.', single: true },
};
const THEMES = {
  manchete: { bg: BRAND.black, fg: BRAND.white, accent: BRAND.lime, mute: BRAND.silver, line: '#2A2A2A', alt: BRAND.graphite },
  boletim: { bg: BRAND.bone, fg: BRAND.black, accent: BRAND.plum, mute: BRAND.steel, line: '#D8D3C4', alt: '#E6E1D3', dot: BRAND.plum, suffix: BRAND.steel },
  destaque: { bg: BRAND.black, fg: BRAND.white, accent: BRAND.lime, mute: BRAND.silver, line: '#2A2A2A', alt: BRAND.graphite },
};
const PLUM = { bg: BRAND.plum, fg: BRAND.white, accent: BRAND.lime, mute: '#B9A6E8', line: '#45306E', alt: '#24153F' }; // fecho do boletim

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// "Fonte: Agência Brasil · Foto: Fernando Frazão" (a agência do crédito sai quando é a mesma da fonte).
const sourceLine = (n) => {
  let c = tidy(n.credit);
  if (c && n.source) c = c.replace(new RegExp(`\\s*/\\s*${tidy(n.source).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '');
  return `Fonte: ${tidy(n.source)}${c ? ` · ${/gerada por IA$/.test(c) ? '' : 'Foto: '}${c}` : ''}`;
};
const pad2 = (n) => String(n).padStart(2, '0');

const text = (id, str, x, y, w, size, o = {}) => ({
  id, type: 'text', role: o.role || 'main', text: tidy(str), x: Math.round(x), y: Math.round(y), w: Math.round(w), size,
  font: { ...(o.font || DISPLAY) }, color: o.color, align: o.align || 'left', lineHeight: o.lh ?? 1.02, tracking: o.tracking ?? -0.03,
  shadow: 0, upper: Boolean(o.upper), ...(o.marks ? { marks: o.marks } : {}), ...(o.chip ? { chip: o.chip } : {}),
});
const mono = (id, str, x, y, w, size, color, o = {}) => text(id, str, x, y, w, size, { font: MONO, lh: 1.25, tracking: 0.12, role: 'meta', color, upper: true, ...o });
const rect = (id, x, y, w, h, color) => ({ id, type: 'rect', role: 'deco', x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), color });
// Assinatura das notícias: pulso.news (o ponto lime separa a marca da editoria; no claro, o ponto e o sufixo escurecem).
const wordmark = (x, y, size, color, dotColor = BRAND.lime, suffixColor = BRAND.silver) => ({ id: 'logo', type: 'wordmark', role: 'meta', x, y, size, color, dotColor, suffix: 'news', suffixColor });

// Foto cobrindo o painel (como object-fit: cover), com o ponto de interesse (focus 0–1) no centro quando dá.
function photo(p, x, y, w, h, o = {}) {
  if (!p || !p.w || !p.h) return null;
  const s = Math.max(w / p.w, h / p.h);
  const dw = p.w * s; const dh = p.h * s;
  // rostos (0–1, lidos pela IA): todos cabem no corte? centra o grupo; não cabem? centra o maior (o assunto da foto)
  let { x: fx = 0.5, y: fy = 0.42 } = p.focus || {};
  const faces = (p.faces || []).filter((f) => f.w > 0 && f.h > 0);
  if (faces.length) {
    const big = faces.reduce((a, f) => (f.w * f.h > a.w * a.h ? f : a));
    const keep = faces.filter((f) => f.w * f.h >= big.w * big.h * 0.25);
    const x0 = Math.min(...keep.map((f) => f.x)); const x1 = Math.max(...keep.map((f) => f.x + f.w));
    const y0 = Math.min(...keep.map((f) => f.y)); const y1 = Math.max(...keep.map((f) => f.y + f.h));
    fx = (x1 - x0) <= (w / dw) * 0.9 ? (x0 + x1) / 2 : big.x + big.w / 2;
    fy = (y1 - y0) <= (h / dh) * 0.9 ? (y0 + y1) / 2 : big.y + big.h / 2;
  }
  const ix = Math.min(0, Math.max(w - dw, w / 2 - fx * dw)); const iy = Math.min(0, Math.max(h - dh, h / 2 - fy * dh));
  return {
    id: 'foto', type: 'photo', role: 'deco', ref: p.ref, x, y, w, h, shape: 'rect', bgColor: o.bgColor || BRAND.black,
    img: { x: Math.round(ix), y: Math.round(iy), w: Math.round(dw), h: Math.round(dh) }, filter: o.filter || { saturate: 0.9, contrast: 1.05 },
  };
}

// Texto que cabe na caixa: o maior tamanho entre max e min. Devolve a camada já com o tamanho e a altura ocupada.
function fit(id, str, box, o) {
  const ctx = measureContext();
  const f = engine.fitText(ctx, tidy(str), { w: box.w, h: box.h, font: o.font || DISPLAY, maxSize: o.max, minSize: o.min, lineHeight: o.lh ?? 1.02, tracking: o.tracking ?? -0.03, maxLines: o.maxLines || 6 });
  return { layer: text(id, str, box.x, box.y, box.w, f.size, o), height: f.height, fits: f.fits };
}

// Rodapé comum: logotipo, número do slide e a seta (menos no último).
function footer(t, index, total, { last = false, logo = true } = {}) {
  const y = H - 92;
  return [
    rect('filete', M, y - 36, W - 2 * M, 2, t.line),
    ...(logo ? [wordmark(M, y - 6, 40, t.fg, t.dot, t.suffix)] : []),
    mono('pagina', `${pad2(index + 1)}/${pad2(total)}`, W - M - 300 - (last ? 0 : 64), y, 300, 24, t.mute, { align: 'right' }),
    ...(last ? [] : [{ id: 'seta', type: 'arrow', role: 'deco', x: W - M - 40, y: y - 8, size: 40, color: t.fg }]),
  ];
}


// ------------------------------------------------------------------ capas
// Capa sem foto: o bloco editoria + título + fonte desce para perto do rodapé (sem foto em cima, ele ficava colado no alto).
function anchorLow(layers, bottom = H - 250) {
  const block = layers.filter((l) => ['editoria', 'titulo', 'fonte'].includes(l.id));
  const fonte = block.find((l) => l.id === 'fonte');
  const shift = Math.max(0, bottom - (fonte.y + 30));
  for (const l of block) l.y += shift;
}

function coverManchete(n, total) {
  const t = THEMES.manchete; const issues = [];
  const photoH = n.photo ? 780 : 0;
  const layers = [];
  if (n.photo) {
    layers.push(photo(n.photo, 0, 0, W, photoH + 120));
    layers.push({ id: 'escurecer', type: 'gradient', role: 'deco', x: 0, y: photoH - 360, w: W, h: 481, dir: 'down', stops: [[0, 'rgba(10,10,10,0)'], [0.75, 'rgba(10,10,10,0.92)'], [1, BRAND.black]] });
    layers.push({ id: 'topo', type: 'gradient', role: 'deco', x: 0, y: 0, w: W, h: 260, dir: 'down', stops: [[0, 'rgba(10,10,10,0.8)'], [0.45, 'rgba(10,10,10,0.5)'], [1, 'rgba(10,10,10,0)']] });
  } else layers.push({ id: 'pontos', type: 'dots', role: 'deco', x: 0, y: 0, w: W, h: H, step: 44, r: 2.5, color: '#1C1C1C' });
  layers.push(wordmark(M, 72, 46, t.fg));
  layers.push(mono('selo', tidy(n.date), W - M - 640, 86, 640, 26, t.fg, { align: 'right' }));
  const top = n.photo ? photoH - 110 : 360;
  layers.push(mono('editoria', `[ ${tidy(n.kicker)} ]`, M, top, W - 2 * M, 30, t.accent));
  const title = fit('titulo', n.headline, { x: M, y: top + 62, w: W - 2 * M, h: H - 220 - (top + 62) - 70 }, { max: n.photo ? 100 : 104, min: 56, color: t.fg, maxLines: n.photo ? 4 : 6 });
  if (!title.fits) issues.push('O título não coube: encurte para caber em até 4 linhas.');
  layers.push(title.layer);
  layers.push(mono('fonte', sourceLine(n), M, top + 62 + title.height + 30, W - 2 * M, 24, t.mute));
  if (!n.photo) anchorLow(layers);
  layers.push(...footer(t, 0, total, { logo: false }));
  return { spec: { format: 'post_4x5', width: W, height: H, bg: { kind: 'solid', color: t.bg }, layers }, issues };
}

function coverBoletim(n, total) {
  const t = THEMES.boletim; const issues = [];
  const layers = [
    wordmark(M, 72, 46, t.fg, BRAND.plum, BRAND.steel),
    mono('selo', tidy(n.date), W - M - 640, 86, 640, 26, t.fg, { align: 'right' }),
    rect('regua', M, 150, W - 2 * M, 3, t.fg),
  ];
  let y = 196;
  if (n.photo) {
    layers.push(photo(n.photo, M, y, W - 2 * M, 560, { bgColor: t.alt }));
    y += 560 + 44;
  } else y += 120;
  layers.push(mono('editoria', `[ ${tidy(n.kicker)} ]`, M, y, W - 2 * M, 28, t.accent));
  const title = fit('titulo', n.headline, { x: M, y: y + 52, w: W - 2 * M, h: H - 200 - (y + 52) - 50 }, { max: n.photo ? 80 : 96, min: 50, color: t.fg, maxLines: n.photo ? 4 : 6 });
  if (!title.fits) issues.push('O título não coube: encurte para caber em até 4 linhas.');
  layers.push(title.layer);
  layers.push(mono('fonte', sourceLine(n), M, y + 52 + title.height + 24, W - 2 * M, 24, t.mute));
  if (!n.photo) anchorLow(layers);
  layers.push(...footer(t, 0, total, { logo: false }));
  return { spec: { format: 'post_4x5', width: W, height: H, bg: { kind: 'solid', color: t.bg }, layers }, issues };
}

// Post único: a foto ocupa tudo, o logotipo fica centrado no alto e a manchete centrada embaixo, sobre o escuro.
function coverDestaque(n) {
  const t = THEMES.destaque; const issues = [];
  const layers = [];
  if (n.photo) {
    // foto pequena: em vez de esticar até borrar, ela ocupa só o alto (o quanto aguenta) e o degradê leva ao preto
    const ph = Math.min(H, Math.round(n.photo.h * MAX_ZOOM));
    layers.push(photo(n.photo, 0, 0, W, ph));
    const g0 = Math.min(Math.round(H * 0.36), ph - 380);
    const end = (ph - g0) / (H - g0); // onde a foto acaba, na escala do degradê
    layers.push({ id: 'escurecer', type: 'gradient', role: 'deco', x: 0, y: g0, w: W, h: H - g0, dir: 'down', stops: [[0, 'rgba(10,10,10,0)'], [end * 0.55, 'rgba(10,10,10,0.82)'], [end, BRAND.black], [1, BRAND.black]] });
    layers.push({ id: 'topo', type: 'gradient', role: 'deco', x: 0, y: 0, w: W, h: 240, dir: 'down', stops: [[0, 'rgba(10,10,10,0.7)'], [1, 'rgba(10,10,10,0)']] });
  } else layers.push({ id: 'pontos', type: 'dots', role: 'deco', x: 0, y: 0, w: W, h: H, step: 44, r: 2.5, color: '#1C1C1C' });
  const logo = wordmark(0, 70, 48, t.fg);
  logo.x = Math.round((W - engine.layerBox(measureContext(), logo).w) / 2);
  layers.push(logo);
  const title = fit('titulo', n.headline, { x: M, y: 0, w: W - 2 * M, h: n.photo ? 420 : 640 }, { max: n.photo ? 84 : 104, min: 52, color: t.fg, align: 'center', lh: 1.05, maxLines: n.photo ? 4 : 6 });
  if (!title.fits) issues.push('O título não coube: encurte para caber em até 4 linhas.');
  const bottom = H - 128;
  title.layer.y = Math.round(bottom - title.height);
  layers.push(mono('editoria', `[ ${tidy(n.kicker)} ]`, M, title.layer.y - 62, W - 2 * M, 28, t.accent, { align: 'center' }));
  layers.push(title.layer);
  layers.push(mono('fonte', sourceLine(n), M, bottom + 40, W - 2 * M, 24, t.mute, { align: 'center' }));
  return { spec: { format: 'post_4x5', width: W, height: H, bg: { kind: 'solid', color: t.bg }, layers }, issues };
}

// ------------------------------------------------------------------ miolo e chamada
// Slide de texto: rótulo mono (01 · O QUE ACONTECEU), número em destaque opcional, título curto em display e o texto em Inter.
// O bloco fica centrado na altura útil, para o slide não ficar com o pé vazio.
function bodySlide(model, s, index, total) {
  const t = THEMES[model]; const issues = [];
  const top = 230; const bottom = H - 200; const gap = 44;
  const parts = [];
  if (s.number) parts.push(fit('numero', s.number, { x: M, y: 0, w: W - 2 * M, h: 240 }, { max: 240, min: 110, color: t.accent === BRAND.lime ? t.fg : t.accent, tracking: -0.06, lh: 0.95, maxLines: 1 }));
  if (s.title) parts.push(fit('titulo', s.title, { x: M, y: 0, w: W - 2 * M, h: 320 }, { max: 76, min: 48, color: t.fg, maxLines: 4 }));
  const used = parts.reduce((a, p) => a + p.height + gap, 0);
  const body = fit('texto', s.text, { x: M, y: 0, w: W - 2 * M, h: bottom - top - used }, { font: BODY, max: 54, min: 34, lh: 1.32, tracking: -0.012, color: t.fg, maxLines: 14 });
  if (!body.fits) issues.push(`O texto do slide ${index + 1} não coube: encurte.`);
  parts.push(body);
  const total_h = parts.reduce((a, p) => a + p.height, 0) + gap * (parts.length - 1);
  let y = top + Math.max(0, (bottom - top - total_h) / 2.4); // um pouco acima do centro: o olho começa em cima
  const layers = [mono('secao', `${pad2(index)} · ${tidy(s.label)}`, M, Math.round(y - 76), W - 2 * M, 28, t.accent)];
  for (const p of parts) { p.layer.y = Math.round(y); layers.push(p.layer); y += p.height + gap; }
  layers.push(...footer(t, index, total));
  return { spec: { format: 'post_4x5', width: W, height: H, bg: { kind: 'solid', color: t.bg }, layers }, issues };
}

// Último slide: a chamada (n.cta: a palavra e, fora a newsletter, o rótulo, a frase e o que a pessoa recebe). A palavra vai numa
// tarja (o único lime grande do carrossel), que encolhe até caber na largura.
function ctaSlide(model, n, total) {
  const t = model === 'boletim' ? PLUM : THEMES[model]; // o boletim fecha em plum (rotação do manual)
  const s = n.cta?.slide || { label: 'Newsletter pulso.news', headline: 'As notícias da saúde do dia na sua caixa de entrada.', after: 'e receba o link da newsletter no direct.' };
  const tarja = { id: 'palavra', type: 'tarja', role: 'main', text: tidy(n.cta?.keyword || 'NEWS').toUpperCase(), x: M, y: 780, size: 170, font: { ...DISPLAY }, color: BRAND.black, bg: BRAND.lime, pad: { t: 14, r: 34, b: 30, l: 24 }, tracking: -0.04, lineHeight: 0.85 };
  while (tarja.size > 80 && engine.layerBox(measureContext(), tarja).w > W - 2 * M) tarja.size -= 4;
  const layers = [
    mono('secao', s.label, M, 150, W - 2 * M, 28, t.mute),
    fit('chamada', s.headline, { x: M, y: 250, w: W - 2 * M, h: 380 }, { max: 92, min: 56, color: t.fg, lh: 1.02, maxLines: 4 }).layer,
    text('comente', 'Comente', M, 690, 500, 64, { color: t.fg, font: { ...BODY, weight: 600 }, tracking: -0.02 }),
    tarja,
    text('direct', s.after, M, 1010, W - 2 * M, 44, { color: t.fg, font: BODY, tracking: -0.01, lh: 1.3 }),
    ...footer(t, total - 1, total, { last: true }),
  ];
  return { spec: { format: 'post_4x5', width: W, height: H, bg: { kind: 'solid', color: t.bg }, layers }, issues: [] };
}

const COVERS = { manchete: coverManchete, boletim: coverBoletim, destaque: coverDestaque };

// Quanto a foto precisa ser ampliada para cobrir a moldura do modelo na capa. Acima de MAX_ZOOM fica borrada: a capa sai sem foto.
const PHOTO_BOX = { manchete: [W, 900], boletim: [W - 2 * M, 560], destaque: [W, 760] }; // destaque: o mínimo de foto que ele aceita no alto
const zoomOf = (model, p) => (p?.w && p?.h && PHOTO_BOX[model] ? Math.max(PHOTO_BOX[model][0] / p.w, PHOTO_BOX[model][1] / p.h) : 0);
const tooSmall = (model, p) => zoomOf(model, p) > MAX_ZOOM;

// n: { headline, kicker, source, date, number?, photo?: { ref, w, h, focus? }, cta?, slides: [{ label, title?, text, number? }] }
// Devolve [{ spec, issues }] na ordem: capa, miolo, chamada. O modelo de post único devolve só a capa.
function buildCarousel(model, n) {
  if (!COVERS[model]) throw new Error(`Modelo de carrossel desconhecido: ${model}`);
  if (MODELS[model].single) return [COVERS[model](n, 1)];
  const slides = (n.slides || []).filter((s) => tidy(s.text));
  const total = slides.length + 2;
  return [
    COVERS[model](n, total),
    ...slides.map((s, i) => bodySlide(model, s, i + 1, total)),
    ctaSlide(model, n, total),
  ];
}

// Só a capa (prévia do modelo e troca da foto): a mesma que buildCarousel põe em primeiro.
const coverOf = (model, n, total = 1) => COVERS[model](n, MODELS[model].single ? 1 : total);

module.exports = { MODELS, THEMES, buildCarousel, coverOf, ctaSlide, zoomOf, tooSmall };
