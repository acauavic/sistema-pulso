// Prévia do que vai sair, na moldura do próprio conteúdo: vídeo em pé, quadrado ou deitado, imagem, story e carrossel com os slides para
// passar. Usada onde se confere antes de postar: pedido de conteúdo, página do corte, Novo post e publicação (partials/post-preview.ejs).
const db = require('../db/pool');

// Moldura pela proporção de verdade: em-pe (9:16), retrato (4:5), quadrado (1:1), deitado (16:9). Sem medidas: null.
function shapeOf(width, height) {
  const w = Number(width) || 0; const h = Number(height) || 0;
  if (!w || !h) return null;
  const r = w / h;
  return r < 0.7 ? 'em-pe' : r < 0.9 ? 'retrato' : r <= 1.2 ? 'quadrado' : 'deitado';
}
const src = (c, w = 640) => `/capas/${c.id}/imagem?v=${new Date(c.updated_at || 0).getTime()}${w ? `&w=${w}` : ''}`;

async function coversById(ids) {
  const list = [...new Set(ids.filter(Boolean).map(Number))];
  if (!list.length) return new Map();
  const { rows } = await db.query('SELECT id, kind, label, width, height, updated_at FROM episode_covers WHERE id = ANY($1::int[])', [list]);
  return new Map(rows.map((r) => [r.id, r]));
}
// Vídeo: a moldura é a do vídeo; a capa do mesmo formato, se houver (a do outro formato aparece inteira, com faixas).
function video(clip, covers, { watch = true } = {}) {
  const mine = [clip.cover_id, clip.cover_alt_id].map((id) => covers.get(Number(id))).filter(Boolean);
  const shape = shapeOf(clip.width, clip.height) || shapeOf(mine[0]?.width, mine[0]?.height) || 'em-pe';
  const cover = mine.find((c) => shapeOf(c.width, c.height) === shape) || mine[0] || null;
  const playable = watch && clip.status === 'pronto' && Boolean(clip.storage_key);
  return { media: 'video', shape, id: clip.id, src: playable ? `/cortes/${clip.id}/video${clip.version > 1 ? `?v=${clip.version}` : ''}` : null, poster: cover ? src(cover) : null, duration: clip.duration_ms || null, label: clip.post_title || clip.title };
}
async function ofClips(clips, opts) {
  const covers = await coversById(clips.flatMap((c) => [c.cover_id, c.cover_alt_id]));
  return new Map(clips.map((c) => [c.id, video(c, covers, opts)]));
}
// Imagens na ordem. O Instagram corta todos os slides na proporção do primeiro: `uneven` avisa quando algum é diferente.
function images(list, { story = false } = {}) {
  if (!list.length) return null;
  const slides = list.map((c, i) => ({ id: c.id, src: src(c, 1080), full: src(c, 0), thumb: src(c, 160), width: c.width, height: c.height, alt: list.length > 1 ? `Slide ${i + 1} de ${list.length}` : c.label || 'Imagem', shape: shapeOf(c.width, c.height) }));
  const shape = slides[0].shape || (story ? 'em-pe' : 'retrato'); const r0 = list[0].width / list[0].height;
  return { media: list.length > 1 ? 'carrossel' : 'imagem', shape, slides, uneven: slides.flatMap((s, i) => (s.width && r0 && Math.abs(s.width / s.height - r0) > 0.02 ? [i + 1] : [])) };
}
async function ofCovers(ids, opts) {
  const map = await coversById(ids);
  return images(ids.map((id) => map.get(Number(id))).filter(Boolean), opts);
}
// De uma publicação: o vídeo com a capa que vai com ele, ou as imagens. Vídeo que já foi apagado mostra só a capa.
async function ofPublication(pub, { watch = true } = {}) {
  const ids = pub.cover_ids?.length ? pub.cover_ids : [pub.cover_id].filter(Boolean);
  if (pub.media !== 'video') return ofCovers(ids, { story: pub.media === 'story' });
  const { rows: [clip] } = pub.clip_id ? await db.query('SELECT id, title, post_title, status, storage_key, version, width, height, duration_ms, cover_id, cover_alt_id FROM episode_clips WHERE id = $1', [pub.clip_id]) : { rows: [] };
  if (!clip) return ofCovers(ids);
  return (await ofClips([{ ...clip, cover_id: ids[0] || clip.cover_id }], { watch })).get(clip.id);
}

module.exports = { shapeOf, ofClips, ofCovers, ofPublication, images };
