// Gera, renderiza e guarda capas/posts de um episódio (usa os quadros analisados e as citações da IA).
const db = require('../db/pool');
const b2 = require('./b2');
const covers = require('./covers');
const designs = require('./designs');
const L = require('./platformLimits');
const { normalizeBoxes } = require('./finalization');
const fs = require('fs');
const path = require('path');
const ai = require('./ai');
const media = require('./media');

const MAX_THUMB_BYTES = 1.9 * 1024 * 1024; // YouTube aceita até 2 MB

// Quadros do episódio no formato dos construtores: ref "f<id>" + caixas já normalizadas (0–1).
// clipId: undefined = todos os quadros do episódio (editor), null = só os do episódio inteiro, número = só os de um corte.
// requestId: os quadros de um pedido sem episódio (a foto do carrossel de notícia).
async function loadFrames(episodeId, { clipId, requestId = null, custom = false } = {}) {
  // custom: inclui as imagens que a equipe enviou no editor (não entram na geração automática)
  const notCustom = custom ? '' : " AND NOT (coalesce(analysis, '{}'::jsonb) ? 'custom')";
  // corte (pode ainda não ter episódio): só pelo id do corte
  const [cond, args] = requestId ? ['request_id = $1', [requestId]] : typeof clipId === 'number' ? ['clip_id = $1', [clipId]]
    : clipId === null ? ['episode_id = $1 AND clip_id IS NULL', [episodeId]] : ['episode_id = $1', [episodeId]];
  const { rows } = await db.query(`SELECT id, clip_id, at_ms, storage_key, width, height, analysis, score FROM episode_frames WHERE ${cond}${notCustom} ORDER BY at_ms`, args);
  // Defensivo: análises antigas guardaram caixas em 0–1000 (ou pixels). normalizeBoxes é idempotente para o que já está em 0–1.
  return rows.map((r) => {
    const a = r.analysis || {};
    return { ...r, ref: `f${r.id}`, analysis: { ...a, rostos: normalizeBoxes(a.rostos, r), caixas_de_texto: normalizeBoxes(a.caixas_de_texto, r) } };
  });
}

// Baixa os quadros pedidos, 4 de cada vez (antes: um depois do outro).
async function imageBuffers(frames, refs) {
  const out = {};
  const todo = [...new Set(refs)].map((ref) => frames.find((x) => x.ref === ref)).filter(Boolean);
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async (f) => {
      const obj = await b2.getObject(f.storage_key);
      if (obj) out[f.ref] = Buffer.from(await obj.arrayBuffer());
    }));
  }
  return out;
}

// refs usadas por um spec (fundo ou painéis).
function refsOf(spec) {
  const refs = new Set();
  if (spec.bg?.ref) refs.add(spec.bg.ref);
  for (const p of spec.bg?.panels || []) refs.add(p.ref);
  for (const l of spec.layers || []) if (l.ref) refs.add(l.ref);
  return [...refs];
}

// JPEG sempre abaixo do limite (reduz a qualidade se precisar); posts do Instagram ficam em JPEG alto, capas pequenas também.
// Se o texto principal ficou com pouco contraste sobre a imagem (medido na imagem de verdade), reforça o fundo atrás dele: primeiro
// escurece as faixas, depois põe uma mancha escura atrás do texto. Altera o spec (que é o que fica salvo).
function boostContrast(spec, step) {
  const mctx = covers.measureContext();
  if (step === 1) {
    for (const s of spec.scrims || []) if (['bottom', 'top', 'left', 'right'].includes(s.side)) s.strength = Math.min(0.92, (s.strength ?? 0.5) + 0.2);
    spec.dim = Math.min(0.4, (spec.dim || 0) + 0.08);
    return;
  }
  for (const l of spec.layers || []) {
    if (l.hidden || l.type !== 'text' || (l.role || 'main') !== 'main') continue;
    const b = covers.engine.layerBox(mctx, l);
    spec.scrims = [...(spec.scrims || []).filter((s) => !(s.side === 'spot' && s.auto === l.id)), { side: 'spot', auto: l.id, rect: { x: b.x - 40, y: b.y - 20, w: b.w + 80, h: b.h + 40 }, strength: step === 2 ? 0.75 : 0.9 }];
  }
  if (step >= 3) spec.dim = Math.min(0.4, (spec.dim || 0) + 0.1);
}

async function render(spec, buffers, ctxData, { thumb = false } = {}) {
  let quality = thumb ? 0.92 : 0.93;
  let res = await covers.renderSpec(spec, buffers, ctxData, { type: 'image/jpeg', quality });
  for (let step = 1; step <= 3 && res.lint.issues.some((i) => /contraste/.test(i)); step += 1) {
    boostContrast(spec, step);
    res = await covers.renderSpec(spec, buffers, ctxData, { type: 'image/jpeg', quality });
  }
  while (thumb && res.buffer.length > MAX_THUMB_BYTES && quality > 0.5) {
    quality -= 0.08;
    res = await covers.renderSpec(spec, buffers, ctxData, { type: 'image/jpeg', quality });
  }
  return res;
}

// Prefixo das imagens no bucket: cortes têm pasta própria (podem ainda não ter episódio).
const ownerKey = (episodeId, clipId, requestId = null) => (clipId ? ['cortes', clipId] : !episodeId && requestId ? ['pedidos', requestId] : ['episodios', episodeId]);
// Os quadros de uma capa: do corte, do pedido (capa sem episódio, como o carrossel de notícia) ou do episódio.
const framesOfCover = (cover) => loadFrames(cover.episode_id, { clipId: cover.clip_id ?? null, requestId: !cover.episode_id && !cover.clip_id ? cover.request_id : null, custom: true });

// Miniatura das listas (quadro, cortes, posts, capas do episódio): WebP de até 640 px, feito na hora em que a capa nasce (a imagem
// já está na memória), para a primeira visita não esperar a conversão.
const THUMB_SIDE = 640;
function prewarm(row, buffer) {
  if (!row?.storage_key || !buffer) return;
  setImmediate(() => {
    require('./webImage').cached(row.storage_key, { version: String(new Date(row.updated_at).getTime()), maxSide: THUMB_SIDE, load: async () => buffer }).catch(() => {});
  });
}

async function insertCover(episodeId, { kind, spec, ctx, lint, label, group, position = 0, clipId = null, requestId = null }, res, userId = null) {
  const key = await b2.keyFor(...ownerKey(episodeId, clipId, requestId), 'capas', `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jpg`);
  await b2.putObject(key, res.buffer, 'image/jpeg');
  const { rows: [row] } = await db.query(
    `INSERT INTO episode_covers (episode_id, kind, group_key, position, label, spec, ctx, lint, storage_key, mime, width, height, size_bytes, created_by, clip_id, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'image/jpeg',$10,$11,$12,$13,$14,$15) RETURNING *`,
    [episodeId, kind, group || null, position, label || null, JSON.stringify(spec), JSON.stringify(ctx || {}), JSON.stringify(lint || {}), key, res.width, res.height, res.buffer.length, userId, clipId, requestId]);
  prewarm(row, res.buffer);
  return row;
}

// Substitui a imagem de uma capa existente (depois de editar no editor) e atualiza o spec e a conferência.
async function updateCover(cover, spec, ctx, userId) {
  const frames = await framesOfCover(cover);
  const buffers = await imageBuffers(frames, refsOf(spec));
  const res = await render(spec, buffers, ctx, { thumb: cover.kind === 'youtube_thumb' });
  const key = await b2.keyFor(...ownerKey(cover.episode_id, cover.clip_id, cover.request_id), 'capas', `${cover.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jpg`);
  await b2.putObject(key, res.buffer, 'image/jpeg');
  const { rows: [row] } = await db.query(
    `UPDATE episode_covers SET spec = $2, ctx = $3, lint = $4, storage_key = $5, width = $6, height = $7, size_bytes = $8, auto = false, updated_at = now()
      WHERE id = $1 RETURNING *`,
    [cover.id, JSON.stringify(spec), JSON.stringify(ctx || {}), JSON.stringify(res.lint), key, res.width, res.height, res.buffer.length]);
  await b2.deleteObject(cover.storage_key).catch((err) => console.error('Falha ao apagar imagem antiga:', err.message));
  prewarm(row, res.buffer);
  return { row, lint: res.lint };
}

// Imagem enviada pela equipe para ser o fundo de uma capa. Reduz para no máximo 2400 px, guarda como JPEG e tenta ler os rostos
// com a IA; se a IA não estiver disponível, a imagem é aceita mas marcada como "não conferida" (o editor avisa).
// fromFile: id da fotografia do episódio de onde a imagem veio (para reaproveitar se usarem a mesma foto de novo).
// analyze: true = lê os rostos com a IA antes de devolver (como sempre); false = não lê; 'later' = devolve na hora, marcada como
// "não conferida", e quem chamou pede a leitura depois (readFaces): a foto aparece no editor sem esperar a IA.
async function addCustomImage(episodeId, { buffer, clipId = null, requestId = null, fromFile = null, analyze = true }) {
  const previews = require('./previews');
  const raw = Buffer.from(buffer);
  let big;
  // abre o arquivo uma vez só (antes eram três: conferir, reduzir e a cópia pequena da IA) e já deixa em pé
  try { big = await previews.upright(raw, 2400, previews.jpegOrientation(raw)); } catch { return { error: 'Não consegui abrir esta imagem. Use JPG, PNG ou WebP (HEIC e RAW não abrem aqui).' }; }
  if (big.width < 400 || big.height < 400) return { error: 'A imagem é muito pequena (mínimo 400 px de cada lado).' };
  const jpeg = await big.encode('jpeg', 92);
  const base = { rostos: [], caixas_de_texto: [], custom: true, up: 2, ...(fromFile ? { from_file: Number(fromFile) } : {}) }; // up: 2 = em pé de verdade (2.17)
  let analysis = { ...base, unchecked: true };
  if (analyze === true && await ai.ready('quadros')) {
    const a = await facesOfImage(await previews.resized(big, 768).encode('jpeg', 80), big);
    if (a) analysis = { ...a, ...base, rostos: a.rostos || [], caixas_de_texto: a.caixas_de_texto || [] };
  }
  const key = await b2.keyFor(...ownerKey(episodeId, clipId, requestId), 'quadros', `enviada-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.jpg`);
  await b2.putObject(key, jpeg, 'image/jpeg');
  const { rows: [r] } = await db.query(
    'INSERT INTO episode_frames (episode_id, clip_id, at_ms, storage_key, width, height, analysis, score, request_id) VALUES ($1,$2,0,$3,$4,$5,$6,NULL,$7) RETURNING *',
    [episodeId, clipId, key, big.width, big.height, JSON.stringify(analysis), requestId]);
  // a imagem que o editor vai pedir em seguida (WebP de 1600 e a miniatura) já fica pronta no disco, sem entrar na fila das conversões
  const web = require('./webImage');
  await Promise.all(FRAME_SIDES.map((side) => web.cached(key, { maxSide: side, load: async () => jpeg, urgent: true }).catch(() => null)));
  return { ...r, analysis: { ...analysis, rostos: normalizeBoxes(analysis.rostos, r), caixas_de_texto: normalizeBoxes(analysis.caixas_de_texto, r) } };
}
const FRAME_SIDES = [1600, 320]; // os dois tamanhos em que o painel mostra um quadro (o desenho e a miniatura da lista)

// Lê os rostos de uma imagem pequena (JPEG de até 768 px) com a IA. Resposta rápida: se a IA estiver ocupada, segue sem conferir.
async function facesOfImage(smallJpeg, { width, height }) {
  const dir = await media.tempDir('pulso-img-');
  try {
    const small = path.join(dir, 'small.jpg');
    fs.writeFileSync(small, smallJpeg);
    const [a] = await require('./finalization').analyzeFrames([{ small, at_ms: 0, width, height }], { attempts: 2, timeoutMs: 25_000 });
    return a || null;
  } catch (err) {
    console.error('Imagem enviada sem leitura da IA:', err.message);
    return null;
  } finally { await media.rmDir(dir); }
}

// A leitura dos rostos de uma imagem enviada que entrou sem conferir (analyze: 'later'). Guarda no quadro e devolve a análise
// (caixas de 0 a 1). Dois pedidos ao mesmo tempo para o mesmo quadro fazem uma leitura só. null = não deu para ler agora.
const reading = new Map();
async function readFaces(frameId) {
  const id = Number(frameId);
  if (reading.has(id)) return reading.get(id);
  const job = (async () => {
    const { rows: [f] } = await db.query('SELECT * FROM episode_frames WHERE id = $1', [id]);
    if (!f) return null;
    const cur = f.analysis || {};
    const out = (a) => ({ ...a, rostos: normalizeBoxes(a.rostos, f), caixas_de_texto: normalizeBoxes(a.caixas_de_texto, f) });
    if (!cur.custom || !cur.unchecked) return out(cur); // quadro do vídeo, ou já conferido
    if (!await ai.ready('quadros')) return null;
    const obj = await b2.getObject(f.storage_key);
    if (!obj) return null;
    const previews = require('./previews');
    const small = await previews.shrink(Buffer.from(await obj.arrayBuffer()), 768, 1, 80, 'jpeg');
    const a = await facesOfImage(small, f);
    if (!a) return null;
    const next = { ...a, custom: true, ...(cur.up ? { up: cur.up } : {}), ...(cur.from_file ? { from_file: cur.from_file } : {}), rostos: a.rostos || [], caixas_de_texto: a.caixas_de_texto || [] };
    await db.query('UPDATE episode_frames SET analysis = $2 WHERE id = $1', [id, JSON.stringify(next)]);
    return out(next);
  })().finally(() => reading.delete(id));
  reading.set(id, job);
  return job;
}

// Capa pronta, feita fora do sistema (Canva, Photoshop): a imagem vira um quadro enviado (sem a leitura da IA: não depende dela) e a
// capa é um desenho com uma camada de foto que ocupa tudo, no tamanho da peça (9:16 do corte, 16:9 do YouTube, 1:1 do Spotify). Fora
// da proporção, a imagem é recortada no centro (o editor completo reposiciona). Passa pelo mesmo motor e pelos limites de arquivo do
// YouTube (2 MB) e do Spotify (512 KB). Devolve { row, cropped } ou { error }.
const UPLOAD_MAX = { youtube_thumb: MAX_THUMB_BYTES, spotify_cover: 500 * 1024 };
async function uploadedCover(episodeId, { buffer, kind, clipId = null, userId = null, label = null, position = 0 }) {
  const F = covers.engine.FORMATS[kind];
  if (!F) return { error: 'Tipo de capa desconhecido.' };
  const frame = await addCustomImage(episodeId, { buffer, clipId, analyze: false });
  if (frame.error) return frame;
  const ref = `f${frame.id}`; const W = F.w; const H = F.h;
  const r = Math.max(W / frame.width, H / frame.height); const iw = frame.width * r; const ih = frame.height * r;
  const cropped = Math.abs(frame.width / frame.height - W / H) > 0.02;
  const spec = {
    format: kind, width: W, height: H, ...(kind === 'spotify_cover' ? { scale: 3 } : {}), uploaded: true,
    bg: { kind: 'solid', color: '#0A0A0A' }, scrims: [],
    layers: [{ id: 'foto', type: 'photo', ref, x: 0, y: 0, w: W, h: H, img: { x: Math.round((W - iw) / 2), y: Math.round((H - ih) / 2), w: Math.round(iw), h: Math.round(ih) } }],
  };
  const buffers = await imageBuffers([{ ...frame, ref }], [ref]);
  let quality = 0.93; const limit = UPLOAD_MAX[kind] || Infinity;
  let res = await covers.renderSpec(spec, buffers, {}, { type: 'image/jpeg', quality });
  while (res.buffer.length > limit && quality > 0.5) { quality -= 0.06; res = await covers.renderSpec(spec, buffers, {}, { type: 'image/jpeg', quality }); }
  const row = await insertCover(episodeId, { kind, spec, ctx: {}, lint: { ...res.lint, issues: [], warnings: cropped ? ['A imagem foi recortada no centro para caber no tamanho da capa.'] : [] }, label: label || 'Capa enviada', group: clipId ? `clip-${clipId}` : null, position, clipId }, res, userId);
  const { rows: [out] } = await db.query('UPDATE episode_covers SET auto = false WHERE id = $1 RETURNING *', [row.id]);
  return { row: out, cropped };
}

// Escolhe até n quadros bons e espaçados no tempo.
function pickFrames(frames, n, durationMs) {
  const sorted = frames.slice().sort((a, b) => (b.score || 0) - (a.score || 0));
  const gap = Math.max(1000, durationMs * 0.08);
  const picked = [];
  for (const f of sorted) if (picked.every((p) => Math.abs(p.at_ms - f.at_ms) >= gap)) { picked.push(f); if (picked.length === n) break; }
  for (const f of sorted) { if (picked.length >= n) break; if (!picked.includes(f)) picked.push(f); }
  return picked;
}

const nearest = (frames, at, durationMs) => {
  const window = Math.max(8000, durationMs * 0.1);
  const near = frames.filter((f) => Math.abs(f.at_ms - at) <= window);
  const pool = near.length ? near : frames;
  return pool.slice().sort((a, b) => (b.score || 0) - (a.score || 0))[0];
};

const shortRole = (g) => {
  const r = String(g?.positioning || g?.job_title || '').trim();
  return r.length <= 44 ? r : L.fitWords(r, 44);
};

// Gera tudo o que dá para gerar sozinho. kinds: ['youtube_thumb','reel_cover','post_quote','post_split','carousel'].
async function generateForEpisode(episodeId, { kinds = ['youtube_thumb', 'post_quote', 'post_split', 'carousel'], userId = null, onProgress } = {}) {
  const { rows: [episode] } = await db.query('SELECT e.*, g.name AS guest_name, g.positioning, g.job_title FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id WHERE e.id = $1', [episodeId]);
  const { rows: [meta] } = await db.query('SELECT * FROM episode_metadata WHERE episode_id = $1', [episodeId]);
  const { rows: [tr] } = await db.query('SELECT duration_ms FROM episode_transcripts WHERE episode_id = $1', [episodeId]);
  const frames = await loadFrames(episodeId, { clipId: null });
  if (!frames.length) throw new Error('Não há quadros analisados para montar as capas.');
  const sug = meta?.suggestions || {};
  const durationMs = tr?.duration_ms || Math.max(...frames.map((f) => f.at_ms)) * 1.05;
  const epLabel = episode.number ? `EP.${String(episode.number).padStart(3, '0')}` : '';
  const who = episode.guest_name || '';
  const role = shortRole(episode);
  const buffers = {}; // só os quadros que cada capa usa, baixados na hora (antes: todos os quadros, um por um, mesmo os que não entravam)
  const created = [];
  const group = `g${Date.now().toString(36)}`;

  // limpa o que o sistema gerou antes e ninguém aprovou nem editou
  const { rows: old } = await db.query('DELETE FROM episode_covers WHERE episode_id = $1 AND clip_id IS NULL AND auto AND NOT approved AND review_state IS NULL AND kind = ANY($2) RETURNING storage_key', [episodeId, kinds]);
  for (const o of old) await b2.deleteObject(o.storage_key).catch(() => {});

  const save = async (kind, built, extra = {}) => {
    const used = refsOf(built.spec);
    const missing = used.filter((r) => !(r in buffers));
    if (missing.length) Object.assign(buffers, Object.fromEntries(missing.map((r) => [r, undefined])), await imageBuffers(frames, missing));
    const res = await render(built.spec, Object.fromEntries(used.map((r) => [r, buffers[r]])), built.ctxData, { thumb: kind === 'youtube_thumb' });
    created.push(await insertCover(episodeId, { kind, spec: built.spec, ctx: built.ctxData, lint: res.lint, ...extra }, res, userId));
  };

  const texts = (sug.thumbnail_texts || []).map((t) => t.texto).filter(Boolean);
  const quotes = (sug.quotes || []).filter((q) => q.frase);
  if (kinds.includes('youtube_thumb')) {
    onProgress?.('Montando as thumbnails…');
    const picks = pickFrames(frames, 3, durationMs);
    const fallbackText = meta?.thumb_text || episode.title;
    for (let i = 0; i < Math.min(3, picks.length); i += 1) {
      const text = texts[i] || texts[0] || fallbackText;
      await save('youtube_thumb', designs.buildThumbnail({ frame: picks[i], text, label: who, epLabel }), { label: `Opção ${i + 1}: ${text}`, position: i });
    }
  }
  if (kinds.includes('reel_cover')) {
    const f = pickFrames(frames, 1, durationMs)[0];
    await save('reel_cover', designs.buildReelCover({ frame: f, text: texts[0] || episode.title, label: who, epLabel }), { label: `Capa: ${texts[0] || episode.title}` });
  }
  if (kinds.includes('post_quote') && quotes.length) {
    onProgress?.('Montando os posts de frase…');
    for (let i = 0; i < Math.min(2, quotes.length); i += 1) {
      const q = quotes[i];
      const frame = nearest(frames, q.at_ms ?? durationMs / 2, durationMs);
      await save('post_quote', designs.buildQuotePost({ frame, quote: q.frase, who: q.quem || who, role, epLabel }), { label: `Frase: ${L.fitWords(q.frase, 50)}`, position: i });
    }
  }
  if (kinds.includes('post_split') && quotes.length >= 2) {
    const [a, b] = quotes;
    const fa = nearest(frames, a.at_ms ?? 0, durationMs);
    let fb = nearest(frames, b.at_ms ?? durationMs / 2, durationMs);
    if (fb.id === fa.id) fb = pickFrames(frames.filter((f) => f.id !== fa.id), 1, durationMs)[0] || fb;
    await save('post_split', designs.buildSplitPost({ top: { frame: fa, quote: a.frase }, bottom: { frame: fb, quote: b.frase }, epLabel }), { label: 'Tela dividida: duas frases' });
  }
  if (kinds.includes('carousel') && quotes.length >= 2) {
    onProgress?.('Montando o carrossel…');
    const coverFrame = pickFrames(frames, 1, durationMs)[0];
    const title = texts[0] ? `${texts[0]}.` : L.fitWords(episode.title, 60);
    const slides = designs.buildCarousel({ coverFrame, title, quotes: quotes.slice(0, 4).map((q) => q.frase), who, role, epLabel });
    for (let i = 0; i < slides.length; i += 1) await save('carousel', slides[i], { group, position: i, label: `Carrossel ${i + 1}/${slides.length}` });
  }
  return created;
}

module.exports = { THUMB_SIDE, FRAME_SIDES, prewarm, ownerKey, framesOfCover, addCustomImage, readFaces, uploadedCover, loadFrames, imageBuffers, refsOf, render, insertCover, updateCover, generateForEpisode, pickFrames, nearest };
