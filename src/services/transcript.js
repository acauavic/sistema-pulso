// A transcrição do episódio para gente ler, procurar e levar embora (página /episodios/:id/transcricao). Quem escreve o texto é
// services/transcriptionJob.js; aqui só se lê o que ele guardou (episode_transcripts: um trecho curto por fala, com o tempo).
const db = require('../db/pool');
const fmt = require('../utils/format');

const FORMATS = {
  texto: { label: 'Texto corrido', hint: 'Para ler, citar ou colar em outro lugar (.txt)' },
  minutagem: { label: 'Texto com a minutagem', hint: 'Cada parágrafo com o ponto do vídeo (.txt)' },
  srt: { label: 'Legenda', hint: 'Para subir no YouTube ou abrir no programa de edição (.srt)' },
};

// Trechos -> parágrafos: fecha numa pausa longa ou no fim de uma frase depois de um tamanho bom de ler.
const PAUSE = 2500; const GOOD = 380; const MAX = 800;
function paragraphs(segments) {
  const out = []; let cur = null;
  for (const s of segments || []) {
    const text = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (cur && (s.start_ms - cur.end_ms > PAUSE || (cur.text.length >= GOOD && /[.!?…]["”)]?$/.test(cur.text)) || cur.text.length >= MAX)) cur = null;
    if (cur) { cur.text += ` ${text}`; cur.end_ms = s.end_ms; } else { cur = { start_ms: s.start_ms, end_ms: s.end_ms, text }; out.push(cur); }
  }
  return out;
}

// Legenda: até duas linhas de 42 letras por vez. Trecho comprido vira várias, com o tempo dividido pelo tamanho de cada uma.
const LINE = 42;
function wrap(text) {
  const lines = [];
  for (const w of text.split(' ')) {
    const last = lines.length - 1;
    if (last >= 0 && `${lines[last]} ${w}`.length <= LINE) lines[last] += ` ${w}`; else lines.push(w);
  }
  return lines;
}
const stamp = (ms) => {
  const t = Math.max(0, Math.round(ms)); const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(t / 3600000))}:${p(Math.floor(t / 60000) % 60)}:${p(Math.floor(t / 1000) % 60)},${p(t % 1000, 3)}`;
};
function srt(segments) {
  const cues = [];
  for (const s of segments || []) {
    const text = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const lines = wrap(text); const blocks = [];
    for (let i = 0; i < lines.length; i += 2) blocks.push(lines.slice(i, i + 2));
    const size = (b) => b.join(' ').length; const total = blocks.reduce((n, b) => n + size(b), 0);
    const span = Math.max(s.end_ms - s.start_ms, 1); let at = s.start_ms;
    for (const b of blocks) { const end = at + (span * size(b)) / total; cues.push({ at, end, text: b.join('\n') }); at = end; }
  }
  // uma legenda nunca entra por cima da seguinte
  return cues.map((c, i) => `${i + 1}\n${stamp(c.at)} --> ${stamp(cues[i + 1] ? Math.min(c.end, Math.max(cues[i + 1].at, c.at + 1)) : c.end)}\n${c.text}\n`).join('\n');
}

const get = (episodeId) => db.query(
  `SELECT t.text, t.segments, t.duration_ms, t.created_at, t.source_file_id, f.version
     FROM episode_transcripts t LEFT JOIN episode_files f ON f.id = t.source_file_id WHERE t.episode_id = $1`, [episodeId]).then((r) => r.rows[0] || null);

// -> { filename, contentType, body } no formato pedido. `no` é o número como a equipe vê (EP.012).
function file({ ep, no, transcript, format }) {
  const name = [fmt.slugify(no) || `episodio-${ep.id}`, fmt.slugify(ep.guest_name || ep.title)].filter(Boolean).join('-');
  if (format === 'srt') return { filename: `${name}-legenda.srt`, contentType: 'application/x-subrip; charset=utf-8', body: srt(transcript.segments) };
  const timed = format === 'minutagem';
  const head = [[no, ep.title].filter(Boolean).join(' · '), 'Transcrição automática: confira antes de citar.', ''];
  const body = paragraphs(transcript.segments).map((p) => (timed ? `[${fmt.formatClock(p.start_ms)}] ${p.text}` : p.text));
  return { filename: `${name}-transcricao${timed ? '-com-minutagem' : ''}.txt`, contentType: 'text/plain; charset=utf-8', body: `\uFEFF${[...head, body.join('\r\n\r\n')].join('\r\n')}\r\n` }; // BOM: o Bloco de Notas abre com os acentos
}

module.exports = { FORMATS, paragraphs, srt, get, file };
