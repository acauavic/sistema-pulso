// Trabalho "transcricao". No caminho normal, o navegador manda a trilha de som na frente (public/trilha.js, earlyAudio.js) e o texto fica
// pronto enquanto o vídeo sobe. Sem ela, assim que o editor termina de subir o vídeo editado, o FFmpeg lê o vídeo pelo link do Backblaze e
// grava só o áudio (o vídeo passa pela rede, mas não ocupa o disco do servidor) e services/transcriber.js transcreve, em segundo plano. A transcrição fica guardada com o arquivo de
// origem; quando o episódio vai para a finalização, a análise por IA reaproveita esse texto em vez de transcrever de novo.
const db = require('../db/pool');
const config = require('../config');
const b2 = require('./b2');
const media = require('./media');
const transcriber = require('./transcriber');
const jobs = require('./jobs');
const earlyAudio = require('./earlyAudio');

const latestEdited = (episodeId) => db.query(
  "SELECT * FROM episode_files WHERE episode_id = $1 AND kind = 'editado' AND status = 'pronto' ORDER BY version DESC, id DESC LIMIT 1", [episodeId]).then((r) => r.rows[0] || null);

// A transcrição guardada vale para este arquivo?
async function readyFor(episodeId, fileId) {
  const { rows: [t] } = await db.query('SELECT * FROM episode_transcripts WHERE episode_id = $1 AND source_file_id = $2', [episodeId, fileId]);
  return t || null;
}

const refOf = (episodeId, fileId) => `episodio-${episodeId}-arquivo-${fileId}`; // o nome do pedido no servidor de transcrição

async function save(episodeId, fileId, transcript, durationMs) {
  await db.query(
    `INSERT INTO episode_transcripts (episode_id, text, segments, language, duration_ms, source_file_id) VALUES ($1,$2,$3,'pt',$4,$5)
     ON CONFLICT (episode_id) DO UPDATE SET text = EXCLUDED.text, segments = EXCLUDED.segments, duration_ms = EXCLUDED.duration_ms, source_file_id = EXCLUDED.source_file_id, created_at = now()`,
    [episodeId, transcript.text, JSON.stringify(transcript.segments), durationMs, fileId]);
}

const logReady = (file, transcript, note) => db.query("INSERT INTO episode_events (episode_id, user_id, type, message) VALUES ($1, NULL, 'ia', $2)",
  [file.episode_id, `Transcrição do vídeo editado (versão ${file.version}) pronta: ${Math.round(transcript.duration_ms / 60000)} min, ${note}${transcript.by === 'groq' ? ' (Groq)' : ''}`]);

// O texto feito durante o envio vira a transcrição do episódio, agora que o vídeo chegou. Quem chega por último (o fim do envio ou o
// fim da transcrição) faz a troca, e só um dos dois consegue.
async function promote(fileId) {
  const { rows: [f] } = await db.query(
    `UPDATE episode_files f SET early_transcript = NULL FROM (SELECT id, early_transcript t FROM episode_files WHERE id = $1 FOR UPDATE) o
      WHERE f.id = o.id AND f.status = 'pronto' AND o.t IS NOT NULL RETURNING f.id, f.episode_id, f.version, o.t AS transcript`, [fileId]);
  if (!f) return false;
  const latest = await latestEdited(f.episode_id);
  if (latest?.id !== f.id) return true; // já há versão mais nova: ela tem a própria transcrição
  await save(f.episode_id, f.id, f.transcript, f.transcript.duration_ms);
  await logReady(f, f.transcript, 'feita durante o envio');
  return true;
}

// Chamado quando um vídeo editado termina de subir. Se o áudio veio na frente, o texto já está pronto ou a caminho (a fila não duplica);
// senão, lê o vídeo no Backblaze. Sem chaves ou sem FFmpeg, não faz nada: a finalização transcreve depois.
async function enqueueFor(file, userId = null) {
  if (file.kind !== 'editado') return null;
  if (await promote(file.id)) return null;
  if (!config.storageConfigured || !await transcriber.ready()) return null;
  return jobs.enqueue('transcricao', { episodeId: file.episode_id, refId: file.id, createdBy: userId });
}
// Chamado quando a trilha de som chega inteira, com o vídeo ainda subindo.
const enqueueEarly = (file, { parts, durationMs }, userId = null) => jobs.enqueue('transcricao', {
  episodeId: file.episode_id, refId: file.id, createdBy: userId, payload: { parts, duration_ms: durationMs },
});

const fileOf = (id) => db.query('SELECT id, episode_id, version, status FROM episode_files WHERE id = $1', [id]).then((r) => r.rows[0] || null);

// O áudio veio na frente. -> o resultado, ou null quando é preciso ler o vídeo no Backblaze.
async function runEarly(job, dir, { update }) {
  const audio = earlyAudio.input(job.ref_id, Number(job.payload?.parts));
  if (!audio) return null;
  const t0 = Date.now();
  try {
    await update('Preparando o áudio…', 10);
    const transcript = await transcriber.transcribeVideo(audio, dir, { ref: refOf(job.episode_id, job.ref_id), onProgress: (m) => update(m, 50) });
    const expected = Number(job.payload.duration_ms) || 0;
    if (Math.abs(transcript.duration_ms - expected) > Math.max(3000, expected * 0.02)) throw Object.assign(new Error('O áudio enviado antes do vídeo está incompleto.'), { retryable: false });
    await db.query('UPDATE episode_files SET early_transcript = $2 WHERE id = $1', [job.ref_id, JSON.stringify(transcript)]);
    await promote(job.ref_id);
    await earlyAudio.remove(job.ref_id);
    return { segments: transcript.segments.length, duration_ms: transcript.duration_ms, by: transcript.by, early: true, seconds: Math.round((Date.now() - t0) / 1000) };
  } catch (err) {
    if ((await fileOf(job.ref_id))?.status !== 'pronto') throw err; // o vídeo ainda está subindo: tenta de novo, ou onError decide
    console.warn('[transcrição] o áudio que veio antes não serviu, lê o vídeo:', err.message);
    return null;
  }
}

async function run(job, { update }) {
  if (!config.storageConfigured || !await transcriber.ready()) throw new Error('Falta uma conta de transcrição (Gestão > Sistema > IA) ou o Backblaze.');
  if (!(await media.available())) throw new Error('FFmpeg não está instalado neste servidor.');
  if (!await fileOf(job.ref_id)) return { skipped: 'o envio foi cancelado' };
  if (await readyFor(job.episode_id, job.ref_id)) return { skipped: 'já transcrito' };
  const dir = await media.tempDir('pulso-tr-');
  const t0 = Date.now();
  try {
    const early = await runEarly(job, dir, { update });
    if (early) return early;
    const latest = await latestEdited(job.episode_id);
    if (!latest || latest.id !== job.ref_id) return { skipped: 'há uma versão mais nova do vídeo (ela tem a própria transcrição), ou ele ainda está subindo' };
    await update('Tirando o áudio do vídeo…', 10);
    // o FFmpeg lê o link assinado e grava só o áudio: o vídeo não é salvo no disco do servidor
    const url = await b2.presignGet(latest.storage_key, { expires: 6 * 3600 });
    const transcript = await transcriber.transcribeVideo(url, dir, { ref: refOf(job.episode_id, latest.id), onProgress: (m) => update(m, 50) });
    // o arquivo pode ter sido trocado enquanto transcrevia: só guarda se ainda é o mais novo
    const still = await latestEdited(job.episode_id);
    if (!still || still.id !== latest.id) return { skipped: 'o vídeo mudou durante a transcrição' };
    await save(job.episode_id, latest.id, transcript, transcript.duration_ms);
    await earlyAudio.remove(latest.id);
    await logReady(latest, transcript, `em ${Math.round((Date.now() - t0) / 1000)} s`);
    return { segments: transcript.segments.length, duration_ms: transcript.duration_ms, by: transcript.by };
  } finally {
    await media.rmDir(dir).catch(() => {});
  }
}

// Falhou de vez com o áudio que veio antes: joga fora e, se o vídeo já chegou, lê o vídeo. Se ainda está subindo, o fim do envio enfileira.
async function onError(job) {
  if (!job.payload?.parts) return;
  await earlyAudio.remove(job.ref_id);
  const file = await latestEdited(job.episode_id);
  if (file?.id === job.ref_id && !await readyFor(job.episode_id, file.id)) await enqueueFor(file, job.created_by);
}

jobs.register('transcricao', run, { onError });
module.exports = { run, enqueueFor, enqueueEarly, readyFor, save, refOf, latestEdited };
