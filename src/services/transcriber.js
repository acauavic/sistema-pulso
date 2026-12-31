// Transcrição do vídeo editado do episódio. O FFmpeg tira só o áudio e ele vai para a IA própria (o servidor de transcrição da
// casa: POST /v1/transcricoes responde na hora com um id, e o texto fica pronto depois, uns 30 s por minuto de áudio). Sem a conta dela, ou
// se ela falhar, a Groq é a reserva. Cortes, notas de voz e a legenda palavra a palavra são curtos e continuam direto na Groq (services/groq.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const media = require('./media');
const groq = require('./groq');
const keys = require('./aiKeys');

const TEST = process.env.NODE_ENV === 'test';
const wait = (ms) => new Promise((r) => { setTimeout(r, TEST ? 0 : ms); });
// O padrão do servidor (Parakeet) é 4 vezes mais rápido, mas não aceita idioma fixo: em conversa longa escapa para o inglês, traduz errado e
// pula fala (visto em 3 episódios, 23/12/2026). O Whisper com o português fixo acerta os mesmos trechos.
const ENGINE = 'whisper';
const MAX_WAIT = 4 * 3600_000; // uns 30 s por minuto de áudio, e o servidor pode ter outros na frente
const fail = (message, extra) => Object.assign(new Error(message), extra);

const own = () => require('./ai').accountOn('propria');
const ready = async () => config.groqConfigured || own();

// Um pedido ao servidor. Queda de rede, reinício e fila cheia passam: repete com espera crescente, respeitando o Retry-After.
async function call(method, url, { headers = {}, body = null, attempts = 6, apiKey = null, timeoutMs = 300_000 } = {}) {
  for (let n = 1; ; n += 1) {
    let res; let error;
    try {
      res = await fetch(`${config.ownAi.url}/v1/transcricoes${url}`, { method, body, headers: { Authorization: `Bearer ${apiKey || keys.get('propria')}`, ...headers }, signal: AbortSignal.timeout(timeoutMs) });
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      error = fail(`A IA própria recusou a transcrição (${res.status}): ${json.error?.message || 'sem detalhe'}`, { status: res.status, retryable: res.status === 429 || res.status >= 500 });
    } catch (err) { error = fail(`A IA própria não respondeu: ${err.message}`, { retryable: true }); }
    if (!error.retryable || n >= attempts) throw error;
    await wait(Math.min(60_000, Math.max(2000 * 2 ** (n - 1), Number(res?.headers.get('retry-after')) * 1000 || 0)));
  }
}

const seconds = (s) => Math.round((Number(s) || 0) * 1000);
function parse(t) {
  const segments = (t.resultado?.trechos || []).map((s) => ({ start_ms: seconds(s.inicio), end_ms: seconds(s.fim), text: String(s.texto || '').trim() })).filter((s) => s.text);
  return { text: String(t.resultado?.texto || '').replace(/\s+/g, ' ').trim(), segments, duration_ms: seconds(t.duracao_s), by: 'propria' };
}

// Espera o texto. Falha que vale repetir é apagada lá: a mesma identificação devolveria a mesma falha.
async function finish(t, onProgress) {
  const until = Date.now() + MAX_WAIT;
  while (!['pronta', 'falhou'].includes(t.estado)) {
    if (Date.now() > until) throw fail('A transcrição passou de 4 horas na fila da IA própria.', { retryable: true });
    await onProgress?.(t.estado === 'processando' ? `Transcrevendo o áudio (${Number(t.progresso) || 0}%)…` : 'Áudio na fila da transcrição…');
    t = await call('GET', `/${encodeURIComponent(t.id)}?esperar=50`);
    if (!['pronta', 'falhou'].includes(t.estado)) await wait(1000);
  }
  if (t.estado === 'pronta') return parse(t);
  const code = t.erro?.codigo;
  if (code === 'sem_fala' || code === 'sem_audio') throw fail('O vídeo não tem fala para transcrever.', { code: 'sem_fala', retryable: false });
  await call('DELETE', `/${encodeURIComponent(t.id)}`, { attempts: 1 }).catch(() => {});
  throw fail(`A IA própria não conseguiu transcrever: ${t.erro?.mensagem || code || 'sem detalhe'}`, { retryable: Boolean(t.erro?.pode_repetir) });
}

// `ref` identifica o vídeo: se este mesmo já foi enviado (o trabalho caiu no meio), pega o pedido de lá sem ler o vídeo inteiro de novo.
async function viaOwn(video, dir, { ref, onProgress }) {
  if (ref) {
    const old = (await call('GET', '')).transcricoes?.find((t) => t.referencia === ref && t.estado !== 'falhou');
    if (old) return finish(old.estado === 'pronta' ? await call('GET', `/${encodeURIComponent(old.id)}`) : old, onProgress);
  }
  const file = await media.extractAudio(video, path.join(dir, 'transcricao.ogg'));
  const buf = fs.readFileSync(file);
  const qs = new URLSearchParams({ idioma: 'pt', motor: ENGINE, ...(ref ? { referencia: ref } : {}) });
  const t = await call('POST', `?${qs}`, { body: buf, headers: { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': crypto.createHash('sha256').update(ref || '').update(buf).digest('hex') } });
  return finish(t, onProgress);
}

// Na Groq o áudio vai em pedaços de 20 min (limite de tamanho do envio) e os tempos são somados.
async function viaGroq(video, dir, { onProgress }) {
  const chunks = await media.extractAudioChunks(video, dir, 1200);
  if (!chunks.length) throw fail('O vídeo não tem áudio para transcrever.', { retryable: false });
  const segments = []; const texts = []; let durationMs = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const c = chunks[i];
    await onProgress?.(`Transcrevendo o áudio (${i + 1}/${chunks.length})…`);
    const t = await groq.transcribe(fs.readFileSync(c.file), { filename: path.basename(c.file), contentType: 'audio/ogg', verbose: true });
    for (const s of t.segments) segments.push({ start_ms: s.start_ms + c.offset_ms, end_ms: s.end_ms + c.offset_ms, text: s.text });
    texts.push(t.segments.map((s) => s.text).join(' ') || t.text);
    durationMs = Math.max(durationMs, c.offset_ms + t.duration_ms);
  }
  return { text: texts.join(' ').replace(/\s+/g, ' ').trim(), segments, duration_ms: durationMs, by: 'groq' };
}

// `video`: arquivo ou link assinado. -> { text, segments: [{ start_ms, end_ms, text }], duration_ms, by }
async function transcribeVideo(video, dir, { ref = null, onProgress = null } = {}) {
  let first = null;
  if (await own()) {
    try { return await viaOwn(video, dir, { ref, onProgress }); } catch (err) {
      if (err.code === 'sem_fala' || !config.groqConfigured) throw err;
      first = err; console.warn('[transcrição] IA própria falhou, passa para a Groq:', err.message);
    }
  }
  if (!config.groqConfigured) throw fail('A transcrição está sem conta ativa. A gestão confere em Gestão > Sistema > IA.', { retryable: false });
  try { return await viaGroq(video, dir, { onProgress }); } catch (err) {
    if (first) { err.message = `${first.message} Na reserva: ${err.message}`; if (first.retryable) err.retryable = true; }
    throw err;
  }
}

// Conferência da chave (Testar e Cadastrar chave): só lista os pedidos, não transcreve nada.
const ping = (apiKey = null) => call('GET', '', { apiKey, attempts: 1, timeoutMs: 30_000 });

module.exports = { ready, transcribeVideo, ping };
