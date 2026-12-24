// A trilha de som que chega antes do vídeo (public/trilha.js): o navegador de quem envia tira o áudio do vídeo editado e manda na
// frente, em pedaços. Ficam em disco só até a transcrição terminar. O texto espera em episode_files.early_transcript e só vira a
// transcrição do episódio quando o vídeo inteiro chega (services/transcriptionJob.js). Envio cancelado leva tudo junto.
const fs = require('fs');
const path = require('path');
const config = require('../config');

const MAX_PARTS = 200;
const PART_LIMIT = '16mb';
const root = () => path.join(config.previewDir, '_trilhas'); // o volume que o painel e o worker dividem
const dirOf = (fileId) => path.join(root(), String(Number(fileId)));
const partOf = (fileId, n) => path.join(dirOf(fileId), `${String(n).padStart(4, '0')}.aac`);
const validPart = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_PARTS;

async function savePart(fileId, n, body) {
  await fs.promises.mkdir(dirOf(fileId), { recursive: true });
  const tmp = `${partOf(fileId, n)}.${process.pid}.${Date.now()}`;
  await fs.promises.writeFile(tmp, body);
  await fs.promises.rename(tmp, partOf(fileId, n));
}
// Os pedaços 1..total como uma entrada só do FFmpeg, ou null se algum faltar.
function input(fileId, total) {
  if (!validPart(total)) return null;
  const files = Array.from({ length: total }, (_, i) => partOf(fileId, i + 1));
  return files.every((f) => fs.existsSync(f)) ? `concat:${files.join('|')}` : null;
}
const remove = (fileId) => fs.promises.rm(dirOf(fileId), { recursive: true, force: true }).catch(() => {});

// Limpeza: o que sobrou de envio abandonado há mais de 2 dias.
async function purge(maxAgeMs = 2 * 24 * 3600_000) {
  for (const name of await fs.promises.readdir(root()).catch(() => [])) {
    const st = await fs.promises.stat(path.join(root(), name)).catch(() => null);
    if (st && Date.now() - st.mtimeMs > maxAgeMs) await fs.promises.rm(path.join(root(), name), { recursive: true, force: true }).catch(() => {});
  }
}
module.exports = { PART_LIMIT, validPart, savePart, input, remove, purge };
