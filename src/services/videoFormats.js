// Formato do vídeo e as regras da categoria (Gestão > Sistema > Categorias > Tipos de vídeo > Regras).
// O formato sai do que o envio já grava (largura × altura): vertical (9:16), quadrado ou 4:5, horizontal (16:9). A categoria diz em
// que formatos o vídeo pode vir (fora deles, o painel avisa), que capas nascem (em pé 9:16 e/ou deitada 16:9; sem regra, a do formato
// do vídeo) e que redes já vêm marcadas ao publicar (sem regra, as de sempre). Sem regra nenhuma, tudo segue como antes.
const catalog = require('./catalog');

const FORMATS = ['vertical', 'quadrado', 'horizontal'];
const LABELS = { vertical: 'Vertical 9:16', quadrado: 'Quadrado ou 4:5', horizontal: 'Horizontal 16:9' };
const SIZES = ['vertical', 'horizontal'];
const SIZE_LABELS = { vertical: 'Em pé 9:16', horizontal: 'Deitada 16:9' };
const SIZE_HINT = { vertical: 'Reels, TikTok e Shorts', horizontal: 'Miniatura do YouTube' };
const SIZE_KIND = { vertical: 'reel_cover', horizontal: 'youtube_thumb' };
const KIND_SIZE = { reel_cover: 'vertical', youtube_thumb: 'horizontal' };
const SIZE_PX = { vertical: { w: 1080, h: 1920 }, horizontal: { w: 1280, h: 720 } };
const DEFAULT_NETWORKS = () => require('./uploadPost').DEFAULTS.clip.slice();

// < 0,7 vertical (9:16 = 0,56); até 1,2 quadrado ou 4:5 (1 e 0,8); acima, horizontal (16:9 = 1,78). Sem medidas: null.
function formatOf(width, height) {
  const w = Number(width) || 0; const h = Number(height) || 0;
  if (!w || !h) return null;
  const r = w / h;
  return r < 0.7 ? 'vertical' : r <= 1.2 ? 'quadrado' : 'horizontal';
}
const clipFormat = (clip) => formatOf(clip?.width, clip?.height);
const rulesOf = (type) => catalog.rulesOf(type || 'cortes');
const ready = () => catalog.refresh(); // o worker e as réplicas leem as regras de 30 em 30 s

// O tamanho de capa que o próprio vídeo pede.
const naturalSize = (clip) => (clipFormat(clip) === 'horizontal' ? 'horizontal' : 'vertical');

// Capas que nascem para o corte: a regra da categoria, ou a do formato do vídeo. A do formato do vídeo vem primeiro (vira a principal).
function sizesFor(clip) {
  const r = rulesOf(clip?.video_type).sizes.filter((s) => SIZES.includes(s));
  const list = r.length ? r : [naturalSize(clip)];
  return list.slice().sort((a, b) => (b === naturalSize(clip)) - (a === naturalSize(clip)));
}
// O tipo da capa principal (a que aparece em toda parte e fica em episode_clips.cover_id).
const primaryKind = (clip) => SIZE_KIND[sizesFor(clip)[0]];
// Em que coluna fica uma capa deste tipo: a principal ou a do outro tamanho.
const slotFor = (clip, kind) => (kind === primaryKind(clip) ? 'cover_id' : 'cover_alt_id');

// O formato do vídeo é aceito pela categoria? Sem regra ou sem medidas, sim.
function accepts(clip) {
  const f = clipFormat(clip); const r = rulesOf(clip?.video_type).formats;
  return !f || !r.length || r.includes(f);
}
// Linha do aviso quando não é aceito ("Esta categoria aceita Vertical 9:16; o vídeo é Horizontal 16:9.").
function mismatch(clip) {
  if (accepts(clip)) return null;
  const label = require('./contentRequests').KINDS[clip.video_type]?.label || 'Esta categoria';
  const ok = rulesOf(clip.video_type).formats.map((f) => LABELS[f]);
  return `${label} aceita ${ok.join(' ou ')}; este vídeo é ${LABELS[clipFormat(clip)]}.`;
}
// Redes já marcadas ao publicar este corte.
function networksFor(clip) {
  const r = rulesOf(clip?.video_type).networks;
  return r.length ? r.slice() : DEFAULT_NETWORKS();
}
// Publicar em massa: das redes escolhidas, as que a categoria marca (sem regra de redes, todas as escolhidas).
function allowedOf(clip, chosen) {
  const r = rulesOf(clip?.video_type).networks;
  return r.length ? chosen.filter((p) => r.includes(p)) : chosen.slice();
}
// Resumo legível da regra (linha mono da lista de categorias). null = sem regra.
function summary(type) {
  const r = rulesOf(type);
  const auto = autoSummary(r.auto);
  if (!r.formats.length && !r.sizes.length && !r.networks.length && !auto && !r.igTrial) return null;
  const UP = require('./uploadPost').PLATFORMS;
  return [
    auto,
    r.formats.length ? r.formats.map((f) => LABELS[f]).join(', ') : 'Todos os formatos',
    r.sizes.length ? `capa ${r.sizes.map((s) => SIZE_LABELS[s].toLowerCase()).join(' e ')}` : 'capa do formato do vídeo',
    r.networks.length ? r.networks.map((p) => UP[p]?.label || p).join(', ') : 'redes de sempre',
    r.igTrial ? 'Reel de teste no Instagram' : null,
  ].filter(Boolean).join(' · ');
}
// A categoria do corte sai como Reel de teste no Instagram? (a caixa já vem marcada onde se publica; dá para desmarcar)
const igTrial = (clip) => Boolean(clip && rulesOf(clip.video_type).igTrial);
// "Entra sozinho: nome com teste" / "entra sozinho: horizontal com mais de 60 s". null = sem entrada automática.
function autoSummary(auto) {
  if (!auto || (!auto.words?.length && !auto.formats?.length && !auto.minSeconds)) return null;
  const parts = [];
  if (auto.words?.length) parts.push(`nome com ${auto.words.map((w) => `"${w}"`).join(' ou ')}`);
  if (auto.formats?.length) parts.push(auto.formats.map((f) => LABELS[f].split(' ')[0].toLowerCase()).join(' ou '));
  if (auto.minSeconds) parts.push(`mais de ${auto.minSeconds} s`);
  return `entra sozinho: ${parts.join(', ')}`;
}

module.exports = { FORMATS, LABELS, SIZES, SIZE_LABELS, SIZE_HINT, SIZE_KIND, KIND_SIZE, SIZE_PX, formatOf, clipFormat, rulesOf, ready, naturalSize, sizesFor, primaryKind, slotFor, accepts, mismatch, networksFor, allowedOf, summary, igTrial };
