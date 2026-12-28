// Cortes: o editor SOBE os vídeos (vários de uma vez, em partes, direto para o Backblaze); o sistema lê cada um (duração, formato, fala,
// quadros e rostos), dá um nome interno ("Corte 7"), sugere título, legenda e 3 capas, e só depois o corte é atribuído a um episódio já gravado.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db/pool');
const config = require('../config');
const b2 = require('./b2');
const media = require('./media');
const fin = require('./finalization');
const ai = require('./ai');
const groq = require('./groq');
const jobs = require('./jobs');
const L = require('./platformLimits');
const designs = require('./designs');
const store = require('./coverStore');
const prod = require('./production');

const MAX_BYTES = 8 * 1024 * 1024 * 1024; // um corte tem poucos minutos; 8 GB é folga de sobra
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv'];
// Só episódio que já foi gravado pode receber cortes (antes disso não existe o que cortar).
const ELIGIBLE_STATUSES = ['gravado', 'disponivel_edicao', 'em_edicao', 'em_revisao', 'em_finalizacao', 'pronto_publicar', 'publicado'];
const NOT_CUSTOM = "NOT (coalesce(analysis, '{}'::jsonb) ? 'custom')";

// ---------------------------------------------------------------- envio em partes (mesmo esquema dos arquivos do episódio)
// requestId/episodeId: entrega de um pedido de conteúdo (o vídeo já nasce ligado ao pedido e, se houver, ao episódio).
// projectId: só vale para o corte solto; com episódio ou pedido, o corte é do projeto dele.
// videoType/videoTypeBy/videoTypeReason: a categoria escolhida na janela de envio ('pessoa' trocou, 'sugestao' aceitou a sugestão).
// Sem categoria: a do pedido ('pedido') ou "Cortes do episódio" sem dono (o servidor ainda aplica a regra depois de ler o vídeo).
async function startUpload({ filename, size, contentType, userId, requestId = null, episodeId = null, projectId = null, videoType = null, videoTypeBy = null, videoTypeReason = null }) {
  const type = String(contentType || 'video/mp4').split(';')[0].trim().toLowerCase().slice(0, 100) || 'video/mp4';
  const name = prod.safeName(filename);
  const ext = (name.match(/\.([A-Za-z0-9]{1,6})$/)?.[1] || 'mp4').toLowerCase();
  const partSize = prod.partSizeFor(size);
  const { rows: [clip] } = await db.query(
    // a categoria nasce do tipo do pedido (quando é um tipo de vídeo); sem pedido, "Cortes do episódio"
    `INSERT INTO episode_clips (title, source, status, filename, content_type, part_size, size_bytes, created_by, request_id, episode_id, video_type, project_id,
                                video_type_by, video_type_reason)
     VALUES ('Corte', 'upload', 'enviando', $1, $2, $3, $4, $5, $6, $7,
             coalesce($9::text, (SELECT r.kind FROM content_requests r JOIN video_types t ON t.key = r.kind WHERE r.id = $6), 'cortes'),
             coalesce((SELECT project_id FROM episodes WHERE id = $7), (SELECT project_id FROM content_requests WHERE id = $6), $8),
             CASE WHEN $9::text IS NOT NULL THEN $10::text WHEN $6::int IS NOT NULL THEN 'pedido' ELSE NULL END, $11::text) RETURNING id`,
    [name, type, partSize, size, userId, requestId, episodeId, projectId || require('./projects').defaultId(), videoType, videoType ? (videoTypeBy === 'sugestao' ? 'sugestao' : 'pessoa') : null, videoType ? videoTypeReason : null]);
  const key = await b2.keyFor('cortes', clip.id, `video-${crypto.randomBytes(6).toString('hex')}.${ext}`);
  let uploadId;
  try { uploadId = await b2.createMultipart(key, type); } catch (err) { await db.query('DELETE FROM episode_clips WHERE id = $1', [clip.id]); throw err; }
  const { rows: [row] } = await db.query("UPDATE episode_clips SET title = 'Corte ' || id, storage_key = $2, upload_id = $3 WHERE id = $1 RETURNING *", [clip.id, key, uploadId]);
  return { clip: row, partSize, totalParts: Math.max(1, Math.ceil(size / partSize)) };
}

// Parte enviada direto pelo navegador ao bucket: só registra.
async function registerPart(clip, number, etag, size) {
  await db.query(
    `INSERT INTO clip_upload_parts (clip_id, part_number, etag, size_bytes) VALUES ($1,$2,$3,$4)
     ON CONFLICT (clip_id, part_number) DO UPDATE SET etag = EXCLUDED.etag, size_bytes = EXCLUDED.size_bytes`, [clip.id, number, etag, size]);
}

async function receivePart(clip, number, body) {
  const etag = await b2.uploadPart(clip.storage_key, clip.upload_id, number, body);
  await db.query(
    `INSERT INTO clip_upload_parts (clip_id, part_number, etag, size_bytes) VALUES ($1,$2,$3,$4)
     ON CONFLICT (clip_id, part_number) DO UPDATE SET etag = EXCLUDED.etag, size_bytes = EXCLUDED.size_bytes`, [clip.id, number, etag, body.length]);
}

// Confere as partes, fecha o objeto no bucket e põe o corte na fila para ser lido.
async function finishUpload(clip) {
  const { rows: parts } = await db.query('SELECT part_number, etag, size_bytes FROM clip_upload_parts WHERE clip_id = $1 ORDER BY part_number', [clip.id]);
  const total = Math.max(1, Math.ceil(Number(clip.size_bytes) / clip.part_size));
  if (parts.length !== total) return { error: `Faltam partes: recebi ${parts.length} de ${total}.` };
  for (let i = 0; i < parts.length; i += 1) if (parts[i].part_number !== i + 1) return { error: `A parte ${i + 1} não chegou.` };
  if (parts.reduce((n, p) => n + p.size_bytes, 0) !== Number(clip.size_bytes)) return { error: 'O tamanho recebido não bate com o do arquivo.' };
  await b2.completeMultipart(clip.storage_key, clip.upload_id, parts.map((p) => ({ number: p.part_number, etag: p.etag })));
  const { rows: [done] } = await db.query("UPDATE episode_clips SET status = 'processando', upload_id = NULL, error = NULL, updated_at = now() WHERE id = $1 RETURNING *", [clip.id]);
  await db.query('DELETE FROM clip_upload_parts WHERE clip_id = $1', [clip.id]);
  await jobs.enqueue('corte', { refId: clip.id });
  return { clip: done };
}

async function cancelUpload(clip) {
  if (clip.upload_id) await b2.abortMultipart(clip.storage_key, clip.upload_id).catch((err) => console.error('Falha ao cancelar envio do corte:', err.message));
  await db.query('DELETE FROM episode_clips WHERE id = $1', [clip.id]);
}

// ---------------------------------------------------------------- trocar o vídeo de um corte que ainda não foi publicado
// O novo arquivo sobe à parte: o vídeo atual continua valendo até o envio terminar. No fim, o atual vira uma versão guardada
// (clip_versions) e o corte passa a apontar para o novo, com os mesmos título, legenda, comentários e episódio.
const LOCKED_PUBLICATIONS = ['publicado', 'parcial', 'enviando'];
async function replaceState(clip) {
  const { rows } = await db.query('SELECT status FROM episode_publications WHERE clip_id = $1', [clip.id]);
  const locked = rows.some((p) => LOCKED_PUBLICATIONS.includes(p.status));
  const waiting = rows.filter((p) => ['agendado', 'revisao'].includes(p.status)).length; // saem com o vídeo novo
  let error = null;
  if (locked) error = 'Este corte já foi publicado (ou está sendo enviado às redes): o vídeo não pode mais ser trocado.';
  else if (!['pronto', 'erro'].includes(clip.status) || !clip.storage_key) error = 'Espere o corte terminar de ser lido para trocar o vídeo.';
  return { allowed: !error, error, waiting };
}
const pendingReplacement = (clipId) => db.query('SELECT * FROM clip_replacements WHERE clip_id = $1', [clipId]).then((r) => r.rows[0] || null);
async function cancelReplacement(clipId) {
  const rep = await pendingReplacement(clipId);
  if (!rep) return;
  await b2.abortMultipart(rep.storage_key, rep.upload_id).catch((err) => console.error('Falha ao cancelar a troca do corte:', err.message));
  await db.query('DELETE FROM clip_upload_parts WHERE clip_id = $1', [clipId]);
  await db.query('DELETE FROM clip_replacements WHERE id = $1', [rep.id]);
}
async function startReplacement(clip, { filename, size, contentType, userId }) {
  await cancelReplacement(clip.id); // envio anterior que ficou pela metade
  const type = String(contentType || 'video/mp4').split(';')[0].trim().toLowerCase().slice(0, 100) || 'video/mp4';
  const name = prod.safeName(filename);
  const ext = (name.match(/\.([A-Za-z0-9]{1,6})$/)?.[1] || 'mp4').toLowerCase();
  const partSize = prod.partSizeFor(size);
  const key = await b2.keyFor('cortes', clip.id, `video-${crypto.randomBytes(6).toString('hex')}.${ext}`);
  const uploadId = await b2.createMultipart(key, type);
  const { rows: [rep] } = await db.query(
    'INSERT INTO clip_replacements (clip_id, storage_key, upload_id, filename, content_type, part_size, size_bytes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
    [clip.id, key, uploadId, name, type, partSize, size, userId]);
  return { rep, partSize, totalParts: Math.max(1, Math.ceil(size / partSize)) };
}
async function finishReplacement(clip, rep) {
  const { rows: parts } = await db.query('SELECT part_number, etag, size_bytes FROM clip_upload_parts WHERE clip_id = $1 ORDER BY part_number', [clip.id]);
  const total = Math.max(1, Math.ceil(Number(rep.size_bytes) / rep.part_size));
  if (parts.length !== total) return { error: `Faltam partes: recebi ${parts.length} de ${total}.` };
  for (let i = 0; i < parts.length; i += 1) if (parts[i].part_number !== i + 1) return { error: `A parte ${i + 1} não chegou.` };
  if (parts.reduce((n, p) => n + p.size_bytes, 0) !== Number(rep.size_bytes)) return { error: 'O tamanho recebido não bate com o do arquivo.' };
  await b2.completeMultipart(rep.storage_key, rep.upload_id, parts.map((p) => ({ number: p.part_number, etag: p.etag })));
  const client = await db.getPool().connect();
  let done;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO clip_versions (clip_id, version, storage_key, filename, content_type, size_bytes, duration_ms, width, height, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [clip.id, clip.version, clip.storage_key, clip.filename, clip.content_type, clip.size_bytes, clip.duration_ms, clip.width, clip.height, clip.video_by || clip.created_by]);
    ({ rows: [done] } = await client.query(
      `UPDATE episode_clips SET storage_key = $2, filename = $3, content_type = $4, size_bytes = $5, part_size = $6, version = version + 1, video_by = $7,
         status = 'processando', error = NULL, note = NULL, updated_at = now(),
         review_state = CASE WHEN review_state IS NULL THEN NULL ELSE 'conferir' END, review_at = CASE WHEN review_state IS NULL THEN review_at ELSE now() END
       WHERE id = $1 RETURNING *`, // em revisão ou já revisado: vídeo novo volta para conferir
      [clip.id, rep.storage_key, rep.filename, rep.content_type, rep.size_bytes, rep.part_size, rep.created_by]));
    await client.query('DELETE FROM clip_upload_parts WHERE clip_id = $1', [clip.id]);
    await client.query('DELETE FROM clip_replacements WHERE id = $1', [rep.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await require('./notify').clearTopics({ entity: { type: 'clip', id: clip.id }, topics: ['revisao'] }).catch((err) => console.error('[corte] aviso da revisão:', err.message));
  await jobs.enqueue('corte', { refId: clip.id, payload: { replaced: true } });
  return { clip: done };
}
const versionsOf = (clipId) => db.query(
  'SELECT v.*, u.name AS uploader FROM clip_versions v LEFT JOIN users u ON u.id = v.uploaded_by WHERE v.clip_id = $1 ORDER BY v.version DESC', [clipId]).then((r) => r.rows);

// Nova versão pronta: avisa quem revisa e quem comentou neste corte.
async function announceNewVersion(clip) {
  const { can, ROLES } = require('../permissions');
  const roles = Object.keys(ROLES).filter((r) => can(r, 'production.review'));
  const { rows: users } = await db.query(
    `SELECT id FROM users WHERE active AND role = ANY($1)
     UNION SELECT author_id FROM comments WHERE entity_type = 'clip' AND entity_id = $2 AND author_id IS NOT NULL`, [roles, clip.id]);
  const { rows: [info] } = await db.query('SELECT name FROM users WHERE id = $1', [clip.video_by]);
  const { waiting } = await replaceState({ ...clip, status: 'pronto' });
  await require('./notify').notify({
    type: 'episodio', users: users.map((u) => u.id), actorId: clip.video_by,
    title: `Nova versão do corte: ${clip.title}`,
    body: `${info?.name ? `${info.name} subiu` : 'Subiu'} a versão ${clip.version}.${waiting ? ' A publicação já marcada sai com este vídeo.' : ' Confira antes de publicar.'}`,
    url: `/cortes/${clip.id}`, entity: { type: 'clip', id: clip.id }, topic: 'revisao-voltou', dedupe: `corte-versao-${clip.id}-${clip.version}`,
  });
}

// ---------------------------------------------------------------- textos (IA)
const SC = require('./socialCopy');
const gate = require('./copyGate');
const dossier = require('./guestDossier');
const TEXTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    titulo: { type: 'STRING' }, legenda: { type: 'STRING' }, textos_capa: { type: 'ARRAY', items: { type: 'STRING' } },
    // ficha da capa do corte (guia de peças): gancho com a palavra de destaque, apoio e uma frase literal
    gancho_capa: { type: 'STRING' }, destaque_capa: { type: 'STRING' }, apoio_capa: { type: 'STRING' }, frase_literal: { type: 'STRING' },
    hashtags: { type: 'ARRAY', items: { type: 'STRING' } }, motivo_direct: { type: 'STRING' },
    chamadas: { type: 'OBJECT', properties: Object.fromEntries(SC.NETWORKS.map((n) => [n, { type: 'STRING' }])), required: SC.NETWORKS },
  },
  required: ['titulo', 'legenda', 'textos_capa', 'chamadas'],
};

const cleanCoverText = (t) => {
  const s = L.tidy(fin.stripEmoji(String(t || ''))).replace(/^["“'\s]+|["”'\s]+$/g, '').replace(/[.!?,;:\-–—\s]+$/g, '');
  return L.fitWords(s, L.LIMITS.thumbnailText.maxChars);
};
const goodCover = (t) => t && t.split(/\s+/).length >= 2;
const hashtagLine = (tags, n = SC.HASHTAGS_MAX) => SC.cleanTags(tags, n).map((h) => `#${h}`).join(' ');

// O formato e o limite de cada campo: vale para quem escreve e para o revisor, que reescreve dentro das mesmas regras.
function fieldRules() {
  return [
    `- titulo: de 4 a 9 palavras, até 60 caracteres, sem ponto final. ${SC.COPY.titulo}`,
    `- textos_capa: EXATAMENTE 3 textos para a capa do vídeo, de 2 a 5 palavras e no máximo ${L.LIMITS.thumbnailText.maxChars - 4} caracteres, cada um por um caminho diferente. ${SC.COPY.capa}`,
    '- gancho_capa: o gancho deste trecho para a capa, de 4 a 9 palavras, para quem não conhece o convidado nem o Pulso. Fale com quem assiste; nunca "Q&A", "Corte" ou só o nome do convidado.',
    '- destaque_capa: UMA palavra do gancho_capa (a que carrega o desejo ou o medo), escrita igual à do gancho.',
    '- apoio_capa: uma frase de apoio de até 12 palavras que completa o gancho, ou vazio.',
    '- frase_literal: uma frase LITERAL da fala, de 4 a 10 palavras, copiada sem mudar nenhuma palavra; vazio se não houver uma frase forte.',
    `- legenda: de 2 a 4 frases curtas (até 320 caracteres), sem hashtags e sem exclamações. ${SC.COPY.legenda}`,
    `- hashtags: ${SC.COPY.hashtags}`,
    `- chamadas: uma chamada por rede, em 1 frase de até ${SC.CTA_MAX} caracteres. Cada rede premia uma coisa diferente, então cada chamada pede uma coisa diferente, sempre com um motivo que só vale para este corte ou para este episódio (use o dossiê; "para mais conversas sobre saúde" está reprovado). ${SC.NETWORKS.map((n) => SC.CTA_RULE[n]).join('; ')}. Sem "link na bio", sem exclamações em sequência.`,
    `- motivo_direct: ${SC.COPY.direct}`,
  ].join('\n');
}

// O pedido de textos do corte (exportado para o teste conferir as regras de copy). `brief`: o dossiê do convidado.
function textsPrompt({ episode = null, guest = null, transcript, avoid = [], examples = '', brief = null }) {
  const context = episode ? fin.buildContext({ episode, guest, sponsors: [] }) : 'Podcast: Pulso (corte ainda sem episódio definido).';
  return [
    fin.MARCA, '', context, dossier.forPrompt(brief), '',
    'Abaixo está a fala de UM corte vertical de até 2 minutos para Reels, TikTok e Shorts. Escreva como um bom copywriter de redes sociais: o objetivo é a pessoa parar de rolar, assistir até o fim, mandar para alguém e querer mais do Pulso, sem prometer o que o trecho não diz.',
    'Antes de escrever, ache na fala a ÂNCORA deste corte: o objeto, a cena, o número, o nome ou a frase que só existe aqui. Todo texto parte dela. Se o texto servir para outro vídeo sem mudar uma palavra, está errado.',
    '', gate.RUBRIC, '', 'ENTREGUE (JSON):', fieldRules(),
    examples ? `\n${examples}` : '',
    avoid.length ? `\nA versão anterior foi reprovada na conferência. Reescreva corrigindo:\n${avoid.map((a) => `- ${a}`).join('\n')}` : '',
    '', `Fala: ${L.fitWords(transcript, 6000)}`,
  ].filter((x) => x !== '').join('\n');
}

// O que a conferência olha num pacote de textos do corte.
const lintOf = (d, ctx) => gate.lint({ titulo: d.titulo, capas: d.textos_capa, gancho_capa: d.gancho_capa, apoio_capa: d.apoio_capa, legenda: d.legenda,
  chamadas: Object.fromEntries(SC.NETWORKS.filter((n) => d.chamadas?.[n]).map((n) => [n, d.chamadas[n]])) }, ctx);
const sayIssue = (i) => `${gate.fieldLabel(i.campo, SC.LABEL)}: ${i.motivo}`;

// Título, legenda, 3 textos de capa, hashtags e a chamada de cada rede a partir do que a pessoa fala no corte, com o dossiê do
// convidado. Sem IA ou sem fala, devolve vazio (a equipe escreve). O texto passa pelo portão de copy: a conferência fixa e, com o
// revisor ligado, uma segunda leitura que reescreve o que ficou genérico; sem o revisor, texto reprovado volta ao redator uma vez.
// `copy_review` conta o que aconteceu: { nota, problemas[], mudou[], pendencias[], modelo, at }.
// Por que as capas não saíram, quando foi a IA (completa "As capas ainda não foram geradas: …").
const WHY_AI = { credito: 'os créditos da IA acabaram', chave: 'a conta da IA recusou o acesso', cota: 'o limite de uso da IA foi atingido', tempo: 'a IA demorou demais', fora: 'a IA está fora do ar', desligada: 'a leitura dos quadros está desligada em Gestão > Sistema > IA' };

async function writeTexts({ episode = null, guest = null, transcript, hashtags = [], brief = undefined }) {
  const empty = { post_title: null, caption: null, cover_texts: [], ctas: null, cover_sheet: null, copy_review: null };
  if (!transcript || transcript.length < 20 || !await ai.ready('corte_textos')) return empty;
  try {
    if (brief === undefined) brief = episode?.id ? await dossier.ensure(episode.id) : null;
    const ctx = { transcript, brief, guestName: guest?.name || '' };
    const examples = await require('./postMetrics').examples(); // os cortes que mais foram vistos e enviados viram referência
    const ask = async (avoid = []) => (await ai.generateJson({ feature: 'corte_textos', parts: [{ text: textsPrompt({ episode, guest, transcript, avoid, examples, brief }) }], schema: TEXTS_SCHEMA, temperature: 0.7 })).data;
    let data = await ask(); let issues = lintOf(data, ctx);
    let review = null;
    const reviewed = await gate.reviewClip({ data, rules: fieldRules(), transcript, context: episode ? fin.buildContext({ episode, guest, sponsors: [] }) : '', brief: dossier.forPrompt(brief), issues, networks: SC.NETWORKS });
    if (reviewed) {
      const next = { ...data, ...reviewed.data, frase_literal: data.frase_literal, hashtags: data.hashtags, motivo_direct: data.motivo_direct };
      review = { ...reviewed.review, mudou: gate.changed(data, next) };
      data = next; issues = lintOf(data, ctx);
    } else if (issues.length) { // sem revisor: o redator tenta de novo, sabendo o que reprovou
      const again = await ask(issues.map(sayIssue)); const left = lintOf(again, ctx);
      if (left.length <= issues.length) { data = again; issues = left; }
    }
    const title = L.fitWords(L.balanceQuotes(fin.stripEmoji(data.titulo || '')).replace(/[.]+$/, ''), 60);
    const cover = [...new Set((data.textos_capa || []).map(cleanCoverText).filter(goodCover))].slice(0, 3);
    const body = L.fitWords(L.balanceQuotes(L.stripAngles(fin.stripEmoji(data.legenda || ''))), 360);
    const ctas = Object.fromEntries(SC.NETWORKS.map((n) => [n, SC.tidyCta(fin.stripEmoji(data.chamadas?.[n] || ''))]).filter(([, t]) => t));
    const direct = SC.tidyCta(fin.stripEmoji(data.motivo_direct || '')).replace(/[.!]+$/, '');
    if (direct && !gate.lint({ titulo: direct }, ctx).some((i) => i.codigo !== 'curto')) ctas.direct = direct;
    const tags = SC.cleanTags(data.hashtags).length >= 2 ? data.hashtags : hashtags; // as do corte; sem elas, as do episódio
    const copy = { nota: review?.nota ?? null, problemas: review?.problemas || [], mudou: review?.mudou || [], pendencias: issues.map(sayIssue).slice(0, 8), modelo: review?.modelo || null, revisor: Boolean(review), dossie: Boolean(brief && !dossier.empty(brief)), at: new Date().toISOString() };
    return { post_title: title || null, caption: L.tidy([body, hashtagLine(tags)].filter(Boolean).join('\n\n')) || null, cover_texts: cover, ctas: Object.keys(ctas).length ? ctas : null, cover_sheet: coverSheetOf(data, transcript), copy_review: copy };
  } catch (err) {
    console.error('Falha ao escrever textos do corte:', err.message);
    return empty;
  }
}

// Ficha da capa do corte a partir do que a IA devolveu: só o que cabe nos limites do guia; a frase só vale se foi dita.
function coverSheetOf(data, transcript) {
  const M = require('../public/design/models'); const sheets = require('./coverSheet');
  const norm = (s) => String(s || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const out = {};
  const hook = sheets.clean(fin.stripEmoji(data.gancho_capa || ''));
  if (hook && !M.fieldError('hook', hook, 'reel_cover') && M.countWords(hook) >= 2) {
    out.hook = hook;
    const hl = sheets.clean(data.destaque_capa || '');
    if (hl && M.hookMarks(hook, hl).words.length && !M.fieldError('hl', hl, 'reel_cover')) out.hl = hl;
  }
  const sub = sheets.clean(fin.stripEmoji(data.apoio_capa || ''));
  if (sub && !M.fieldError('sub', sub, 'reel_cover')) out.sub = sub;
  const quote = sheets.clean(data.frase_literal || '');
  if (quote && M.countWords(quote) >= 3 && !M.fieldError('quote', quote, 'reel_cover') && norm(transcript).includes(norm(quote))) out.quote = quote;
  return Object.keys(out).length ? { ...out, by: 'ia' } : null;
}

// ---------------------------------------------------------------- capas e atribuição
async function episodeContext(episodeId) {
  if (!episodeId) return { episode: null, guest: null };
  const { rows: [episode] } = await db.query('SELECT * FROM episodes WHERE id = $1', [episodeId]);
  const { rows: [guest] } = episode?.guest_id ? await db.query('SELECT * FROM guests WHERE id = $1', [episode.guest_id]) : { rows: [] };
  return { episode: episode || null, guest: guest || null };
}

// Monta as capas do corte a partir dos quadros já lidos (não chama a IA). Troca só o que o sistema gerou e ninguém aprovou.
// Os tamanhos vêm da categoria (services/videoFormats): em pé 9:16 (até 3 opções: gancho, tarja central e frase literal) e/ou
// deitada 16:9 (corte horizontal: tarja, painel lateral e frase, nos modelos do YouTube). Sem regra, o tamanho do próprio vídeo.
async function buildCovers(clipId, userId = null) {
  const vf = require('./videoFormats'); await vf.ready();
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  const frames = await store.loadFrames(null, { clipId });
  if (!frames.length) return [];
  const { episode, guest } = await episodeContext(clip.episode_id);
  const duration = clip.duration_ms || Math.max(1, ...frames.map((f) => f.at_ms)) * 1.05;
  const picks = store.pickFrames(frames, 3, duration);
  const buffers = await store.imageBuffers(frames, picks.map((f) => f.ref));
  const texts = (clip.cover_texts || []).filter(Boolean);
  const epLabel = episode?.number ? `EP.${String(episode.number).padStart(3, '0')}` : '';
  const sizes = vf.sizesFor(clip);
  const made = [];
  const pieces = require('./coverPieces');
  const { rows: [epMeta] } = clip.episode_id ? await db.query('SELECT cover_sheet FROM episode_metadata WHERE episode_id = $1', [clip.episode_id]) : { rows: [] };
  const base = pieces.clipBase({ episode, guest, epSheet: epMeta?.cover_sheet });
  for (const size of sizes) {
    const kind = vf.SIZE_KIND[size]; const before = made.length;
    const options = !picks.length ? [] : size === 'horizontal' ? pieces.wideOptions(clip, base) : pieces.clipOptions(clip, base);
    for (const [i, o] of options.entries()) {
      const frame = picks[i % picks.length];
      const pick = await pieces.best(o.model, o.data, frame, { [frame.ref]: buffers[frame.ref] }, size === 'horizontal' ? {} : { flip: false });
      if (!pick.error) made.push({ pick, kind, text: pieces.clipText(pick.built.spec), i: made.length - before });
    }
    // textos que não cabem em nenhum modelo (corte antigo, sem IA): a capa em pé de antes, com o texto onde há espaço
    for (let i = 0; size === 'vertical' && made.length === before && i < picks.length; i += 1) {
      const text = texts[i] || texts[0] || L.fitWords(clip.post_title || clip.title, L.LIMITS.thumbnailText.maxChars);
      const built = designs.buildReelCover({ frame: picks[i], text, label: guest?.name || '', epLabel });
      const res = await store.render(built.spec, { [picks[i].ref]: buffers[picks[i].ref] }, built.ctxData);
      made.push({ built, res, kind, text, i });
    }
  }
  // capa que uma publicação já usa fica: apagar deixaria o post agendado sem capa
  const { rows: old } = await db.query(
    `DELETE FROM episode_covers WHERE clip_id = $1 AND auto AND NOT approved AND kind IN ('reel_cover', 'youtube_thumb')
        AND id NOT IN (SELECT cover_id FROM episode_publications WHERE clip_id = $1 AND cover_id IS NOT NULL)
        AND id NOT IN (SELECT (options->'covers'->>'wide')::int FROM episode_publications WHERE clip_id = $1 AND options->'covers'->>'wide' IS NOT NULL) RETURNING storage_key`, [clipId]);
  for (const o of old) await b2.deleteObject(o.storage_key).catch(() => {});
  const rows = [];
  for (const m of made) {
    const label = `${m.kind === 'youtube_thumb' ? 'Capa 16:9' : 'Capa'} ${m.i + 1}: ${m.text}`.slice(0, 160);
    if (m.pick) { rows.push(await pieces.insert(clip.episode_id, m.pick, { kind: m.kind, position: m.i, userId, clipId, group: `clip-${clipId}`, label })); continue; }
    rows.push(await store.insertCover(clip.episode_id, { kind: m.kind, spec: m.built.spec, ctx: m.built.ctxData, lint: m.res.lint, label, group: `clip-${clipId}`, position: m.i, clipId }, m.res, userId));
  }
  await chooseSlots(clipId);
  return rows;
}

// Liga a capa principal (cover_id, a que aparece em toda parte) e a do outro tamanho (cover_alt_id) pelos tamanhos da categoria. Mantém
// a escolhida de cada tamanho; sem escolhida, a aprovada ou a primeira. Sem capa do tamanho principal, a do outro faz as vezes.
async function chooseSlots(clipId) {
  const vf = require('./videoFormats'); await vf.ready();
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!clip) return null;
  const { rows: all } = await db.query("SELECT id, kind, approved FROM episode_covers WHERE clip_id = $1 AND kind IN ('reel_cover', 'youtube_thumb') ORDER BY position, id", [clipId]);
  const cur = [clip.cover_id, clip.cover_alt_id].map((id) => all.find((c) => c.id === id)).filter(Boolean);
  const pickFor = (kind) => (kind ? cur.find((c) => c.kind === kind) || all.find((c) => c.kind === kind && c.approved) || all.find((c) => c.kind === kind) || null : null);
  const [k1, k2] = vf.sizesFor(clip).map((s) => vf.SIZE_KIND[s]);
  let main = pickFor(k1); let alt = pickFor(k2);
  if (!main) { main = alt || cur[0] || all[0] || null; alt = null; }
  const ids = [main?.id || null, alt && alt.id !== main?.id ? alt.id : null];
  // duas refações ao mesmo tempo (atribuir em massa): grava só se mudou
  await db.query('UPDATE episode_clips SET cover_id = $2, cover_alt_id = $3, updated_at = now() WHERE id = $1 AND (cover_id IS DISTINCT FROM $2 OR cover_alt_id IS DISTINCT FROM $3)', [clipId, ...ids]);
  return { cover_id: ids[0], cover_alt_id: ids[1] };
}

// Escolhe uma capa do corte (página do corte, capas em lote, capa enviada): vai para a coluna do tamanho dela e fica aprovada no tamanho.
async function chooseCover(clipId, coverId) {
  const vf = require('./videoFormats'); await vf.ready();
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  const { rows: [cv] } = await db.query("SELECT id, kind FROM episode_covers WHERE id = $1 AND clip_id = $2 AND kind IN ('reel_cover', 'youtube_thumb')", [coverId, clipId]);
  if (!clip || !cv) return null;
  let slot = vf.slotFor(clip, cv.kind);
  if (slot === 'cover_alt_id' && !vf.sizesFor(clip).includes(vf.KIND_SIZE[cv.kind]) && !clip.cover_id) slot = 'cover_id';
  await db.query(`UPDATE episode_clips SET ${slot === 'cover_id' ? 'cover_id' : 'cover_alt_id'} = $2, updated_at = now() WHERE id = $1`, [clipId, cv.id]);
  await db.query('UPDATE episode_covers SET approved = (id = $2) WHERE clip_id = $1 AND kind = $3', [clipId, cv.id, cv.kind]);
  return slot;
}

// Texto principal de uma capa de corte (capa gerada pelo sistema ou editada). Capa do Drive é imagem pronta: sem texto editável.
function coverTextOf(cover) {
  if (cover?.spec?.model && cover.spec.sheet) return require('./coverPieces').clipText(cover.spec); // capa de um modelo do guia: o texto vem da ficha
  const layer = (cover?.spec?.layers || []).find((l) => l.type === 'text' && (l.role === 'main' || l.id === 'texto'));
  return layer?.text ? String(layer.text) : '';
}

// Capa nova com outro texto (capas em lote): mesmo quadro da capa de base quando ela é do sistema; se a base é uma imagem pronta
// (Drive, enviada), usa o melhor quadro do vídeo, para não escrever por cima de um texto que já está na imagem.
// A capa nova fica escolhida e aprovada. Devolve a capa ou { error }.
async function coverWithText(clipId, { baseCoverId = null, text, userId = null }) {
  const M = require('../public/design/models'); const pieces = require('./coverPieces'); const sheets = require('./coverSheet');
  const t = sheets.clean(fin.stripEmoji(String(text || '')));
  if (M.countWords(t) < 2) return { error: 'Texto curto demais para a capa (use pelo menos 2 palavras).' };
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!clip) return { error: 'Corte não encontrado.' };
  const frames = await store.loadFrames(null, { clipId });
  if (!frames.length) return { error: 'Este corte ainda não tem quadros lidos: use "Ler de novo" no corte.' };
  const { rows: [base] } = baseCoverId ? await db.query('SELECT spec, model FROM episode_covers WHERE id = $1 AND clip_id = $2', [baseCoverId, clipId]) : { rows: [] };
  // o mesmo modelo da capa de base, se o texto couber nele; senão o gancho (que aceita até 9 palavras)
  const { episode, guest } = await episodeContext(clip.episode_id);
  const { rows: [epMeta] } = clip.episode_id ? await db.query('SELECT cover_sheet FROM episode_metadata WHERE episode_id = $1', [clip.episode_id]) : { rows: [] };
  const bd = pieces.clipBase({ episode, guest, epSheet: epMeta?.cover_sheet });
  let model = base?.model && M.MODELS[base.model]?.kind === 'reel_cover' ? base.model : 'RL-A';
  let data = pieces.clipDataFor(model, t, bd, base?.spec?.sheet || {});
  if (M.problems(model, data).length && model !== 'RL-A') { model = 'RL-A'; data = pieces.clipDataFor(model, t, bd); }
  const out = await pieces.adjustClip({ id: null, clip_id: clipId, episode_id: clip.episode_id, kind: 'reel_cover', model, spec: base?.spec ? { photo: base.spec.photo, bg: base.spec.bg } : null },
    { model, fields: { hook: data.hook, hl: data.hl, sub: data.sub, quote: data.quote, pre: data.pre, post: data.post }, frame: base?.spec?.photo?.ref || base?.spec?.bg?.ref || null }, userId);
  if (out.error) return { error: out.error[0] };
  const row = out.row;
  await chooseCover(clipId, row.id);
  await db.query("UPDATE episode_clips SET cover_texts = jsonb_build_array($2::text) || coalesce(cover_texts, '[]'::jsonb), updated_at = now() WHERE id = $1", [clipId, t]);
  return { ...row, approved: true };
}

// Categoria (tipo de vídeo de Gestão > Categorias) de um ou mais vídeos. Só tipos ativos; devolve { n, label } ou { error }.
// A categoria mudou: as capas seguem a regra nova. Liga as colunas de novo e, se falta algum tamanho que a regra pede, monta as capas
// (trabalho em segundo plano; só troca o que o sistema gerou e ninguém aprovou).
async function coversForRules(clipId, userId = null) {
  const vf = require('./videoFormats');
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!clip || clip.status !== 'pronto') return;
  await chooseSlots(clipId);
  const { rows: kinds } = await db.query("SELECT DISTINCT kind FROM episode_covers WHERE clip_id = $1 AND kind IN ('reel_cover', 'youtube_thumb')", [clipId]);
  const missing = vf.sizesFor(clip).some((s) => !kinds.some((k) => k.kind === vf.SIZE_KIND[s]));
  const { rows: [fr] } = await db.query('SELECT 1 FROM episode_frames WHERE clip_id = $1 LIMIT 1', [clipId]);
  if (missing && fr) { await jobs.enqueue('capas_corte', { refId: Number(clipId), payload: { userId } }); return true; }
  return false;
}

async function setCategory(ids, type, user = null) {
  const catalog = require('./catalog');
  await catalog.refresh();
  const key = String(type || '');
  if (!catalog.isVideoType(key)) return { error: 'Escolha uma categoria da lista.' };
  const recordChanges = require('./recordChanges');
  let n = 0; let covers = 0;
  for (const id of ids) {
    const before = await recordChanges.snapshot('clip', id);
    // a pessoa decidiu: sai o "conferir" da categoria escolhida pelo sistema (mesmo quando confirma a mesma)
    await db.query("UPDATE episode_clips SET video_type_by = 'pessoa', video_type_reason = NULL WHERE id = $1 AND video_type = $2 AND video_type_by = 'sistema'", [id, key]);
    const { rowCount } = await db.query("UPDATE episode_clips SET video_type = $2, video_type_by = 'pessoa', video_type_reason = NULL, updated_at = now() WHERE id = $1 AND video_type <> $2", [id, key]);
    if (rowCount) { n += 1; if (before && user) await recordChanges.updated({ type: 'clip', before, actor: user }); if (await coversForRules(id, user?.id || null)) covers += 1; }
  }
  return { n, covers, label: require('./contentRequests').KINDS[key]?.label || key };
}

// Atribui o corte a um episódio (só se ele já foi gravado). Refaz as capas para levar o nome do convidado e o número do episódio.
async function assign(clipId, episodeId, userId = null) {
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!clip) return { error: 'Corte não encontrado.' };
  if (!episodeId) return { error: 'Escolha um episódio.' };
  const { rows: [episode] } = await db.query('SELECT id, number, title, status FROM episodes WHERE id = $1', [episodeId]);
  if (!episode) return { error: 'Episódio não encontrado.' };
  if (!ELIGIBLE_STATUSES.includes(episode.status)) return { error: 'O episódio ainda não foi gravado: só dá para atribuir cortes a episódios gravados.' };
  if (clip.status === 'enviando') return { error: 'O corte ainda está sendo enviado.' };
  // o corte passa a ser do projeto do episódio (sem episódio, fica onde estava)
  await db.query('UPDATE episode_clips SET episode_id = $2, project_id = coalesce((SELECT project_id FROM episodes WHERE id = $2), project_id), updated_at = now() WHERE id = $1', [clipId, episodeId]);
  await db.query('UPDATE episode_frames SET episode_id = $2 WHERE clip_id = $1', [clipId, episodeId]);
  await db.query('UPDATE episode_covers SET episode_id = $2 WHERE clip_id = $1', [clipId, episodeId]);
  await prod.addEvent(episodeId, userId, 'corte', `Corte atribuído: ${clip.title}`);
  // as capas são refeitas em segundo plano (pista dos cortes): a tela volta na hora, em vez de esperar ~5 s por corte
  if (clip.status === 'pronto') await jobs.enqueue('capas_corte', { refId: Number(clipId), payload: { userId } });
  return { ok: true, episode, coversQueued: clip.status === 'pronto' };
}

// ---------------------------------------------------------------- leitura do corte (job "corte")
async function runProcess(job, { update }) {
  if (!config.storageConfigured) throw new Error('Backblaze não configurado.');
  if (!(await media.available())) throw new Error('FFmpeg não está instalado neste servidor.');
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [job.ref_id]);
  if (!clip || !clip.storage_key) throw new Error('Corte não encontrado.');
  await db.query("UPDATE episode_clips SET status = 'processando', error = NULL, updated_at = now() WHERE id = $1", [clip.id]);
  const dir = await media.tempDir('pulso-corte-');
  const notes = [];
  try {
    const src = await b2.presignGet(clip.storage_key, { expires: 3600 });
    await update('Lendo o vídeo…', 5);
    let info;
    try { info = await media.probe(src); } catch { throw new Error('Não consegui ler este vídeo. Confira se o arquivo abre normalmente e envie de novo.'); }
    if (!info.width || !info.height || !info.duration_ms) throw new Error('O arquivo não tem vídeo legível.');
    await db.query('UPDATE episode_clips SET width = $2, height = $3, duration_ms = $4, updated_at = now() WHERE id = $1', [clip.id, info.width, info.height, info.duration_ms]);
    // Ninguém escolheu a categoria (ficou a de sempre): a regra "Entra sozinho quando" vale agora, com o formato e a duração de verdade,
    // e o cartão pede para conferir. Quem escolheu na janela de envio, trocou depois ou veio de um pedido não é mexido.
    if (!clip.video_type_by && !clip.request_id) {
      await require('./catalog').refresh();
      const s = require('./autoCategory').suggest({ filename: clip.filename, width: info.width, height: info.height, durationMs: info.duration_ms });
      if (s && s.key !== clip.video_type) {
        await db.query("UPDATE episode_clips SET video_type = $2, video_type_by = 'sistema', video_type_reason = $3, updated_at = now() WHERE id = $1", [clip.id, s.key, s.reason.slice(0, 120)]);
        clip.video_type = s.key; clip.video_type_by = 'sistema';
      }
    }
    // O formato só vira aviso quando a categoria não aceita (a regra da categoria); sem regra, horizontal é escolha, não erro.
    const fmtNote = require('./videoFormats').mismatch({ ...clip, width: info.width, height: info.height });
    if (fmtNote) notes.push(fmtNote);
    if (info.duration_ms > 3 * 60_000 && require('./videoFormats').clipFormat({ width: info.width, height: info.height }) !== 'horizontal') notes.push('Mais de 3 minutos: Reels e Shorts podem não aceitar.');

    // lote (cortes importados): a fala já foi transcrita na importação e ninguém precisa de aviso por corte
    const batch = Boolean(job.payload?.lote);
    let transcript = clip.transcript || null;
    if (config.groqConfigured && info.hasAudio && !(batch && transcript)) {
      try {
        await update('Transcrevendo a fala…', 15);
        const chunks = await media.extractAudioChunks(src, dir, 1200);
        const texts = [];
        for (const c of chunks) texts.push(await groq.transcribe(fs.readFileSync(c.file), { filename: path.basename(c.file), contentType: 'audio/ogg' }));
        transcript = texts.join(' ').replace(/\s+/g, ' ').trim() || null;
      } catch (err) { notes.push(`Transcrição indisponível: ${String(err.message).slice(0, 120)}.`); }
    }

    let analyzed = false;
    try {
      await update('Escolhendo quadros…', 30);
      const frames = await fin.pickFrames(src, info.duration_ms, dir, { count: 6 });
      await update('Lendo os quadros (rostos, legendas)…', 45);
      const analyses = await fin.analyzeFrames(frames);
      const olds = (await db.query(`SELECT storage_key FROM episode_frames WHERE clip_id = $1 AND ${NOT_CUSTOM}`, [clip.id])).rows;
      await db.query(`DELETE FROM episode_frames WHERE clip_id = $1 AND ${NOT_CUSTOM}`, [clip.id]);
      for (const o of olds) await b2.deleteObject(o.storage_key).catch(() => {});
      const stamp = Date.now().toString(36);
      for (let i = 0; i < frames.length; i += 1) {
        const key = await b2.keyFor('cortes', clip.id, 'quadros', `${stamp}-${i}.jpg`);
        await b2.putObject(key, fs.readFileSync(frames[i].file), 'image/jpeg');
        await db.query(
          'INSERT INTO episode_frames (episode_id, clip_id, at_ms, storage_key, width, height, analysis, score) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [clip.episode_id, clip.id, frames[i].at_ms, key, frames[i].width, frames[i].height, analyses[i] ? JSON.stringify(analyses[i]) : null, fin.scoreFrame(analyses[i])]);
      }
      analyzed = true;
    } catch (err) {
      const why = WHY_AI[ai.kindOf(err)] || String(err.message).slice(0, 140).replace(/[.]+$/, '');
      notes.push(`As capas ainda não foram geradas: ${why}. Use "Ler de novo" mais tarde.`);
    }

    // Troca de vídeo: título e legenda já passaram pela revisão, então ficam como estão; só a transcrição acompanha o vídeo novo.
    const replaced = Boolean(job.payload?.replaced);
    if (replaced) {
      await db.query('UPDATE episode_clips SET transcript = $2, updated_at = now() WHERE id = $1', [clip.id, transcript]);
    } else {
      await update('Escrevendo título e legenda…', 70);
      await db.query('UPDATE episode_clips SET transcript = $2 WHERE id = $1', [clip.id, transcript]); // a fala deste corte já conta para o dossiê do convidado
      const { episode, guest } = await episodeContext(clip.episode_id);
      const { rows: [meta] } = clip.episode_id ? await db.query('SELECT suggestions FROM episode_metadata WHERE episode_id = $1', [clip.episode_id]) : { rows: [] };
      const texts = await writeTexts({ episode, guest, transcript, hashtags: meta?.suggestions?.hashtags || [] });
      await db.query(
        `UPDATE episode_clips SET transcript = $2, post_title = coalesce($3, post_title), caption = coalesce(nullif(caption, ''), $4),
           cover_texts = CASE WHEN $5::jsonb = '[]'::jsonb THEN cover_texts ELSE $5::jsonb END, ctas = coalesce($6::jsonb, ctas),
           cover_sheet = coalesce($7::jsonb, cover_sheet), copy_review = coalesce($8::jsonb, copy_review), updated_at = now() WHERE id = $1`,
        [clip.id, transcript, texts.post_title, texts.caption, JSON.stringify(texts.cover_texts), texts.ctas ? JSON.stringify(texts.ctas) : null, texts.cover_sheet ? JSON.stringify(texts.cover_sheet) : null, texts.copy_review ? JSON.stringify(texts.copy_review) : null]);
    }

    let covers = 0;
    if (analyzed) {
      await update('Montando as capas…', 85);
      try { covers = (await buildCovers(clip.id, clip.created_by)).length; } catch (err) { notes.push(`Capas não montadas: ${String(err.message).slice(0, 120)}.`); }
    }
    // no lote, a nota de origem (ex.: "Veio do Drive: …") fica; o que deu errado agora vai depois dela
    const note = batch ? [clip.note, ...notes].filter(Boolean).join(' ') : notes.join(' ');
    await db.query("UPDATE episode_clips SET status = 'pronto', note = $2, error = NULL, updated_at = now() WHERE id = $1", [clip.id, note || null]);
    await require('./videoViews').ensure(clip.storage_key).catch((err) => console.error('[corte] versão leve:', err.message)); // assistir sem travar
    const sr = require('./socialRendition'); const { rows: [fresh] } = await db.query('SELECT storage_key, width, height, size_bytes, duration_ms FROM episode_clips WHERE id = $1', [clip.id]);
    if (sr.heavy(fresh)) await sr.ensure(fresh.storage_key).catch((err) => console.error('[corte] versão para as redes:', err.message)); // 4K pesado: a cópia em 1080p já fica pronta para postar
    if (replaced) {
      await announceNewVersion(clip).catch((err) => console.error('[corte] aviso de nova versão:', err.message));
      return { clip_id: clip.id, version: clip.version, duration_ms: info.duration_ms, covers };
    }
    if (batch) return { clip_id: clip.id, duration_ms: info.duration_ms, covers, lote: true };
    await announceReady(clip, covers, notes).catch((err) => console.error('[corte] aviso de pronto:', err.message));
    // a gestão fica sabendo só da primeira vez que o corte fica pronto ("Ler de novo" não avisa de novo)
    if (clip.status !== 'pronto') await announceToReview(clip, covers).catch((err) => console.error('[corte] aviso à gestão:', err.message));
    return { clip_id: clip.id, duration_ms: info.duration_ms, width: info.width, height: info.height, covers, transcript: Boolean(transcript) };
  } catch (err) {
    if (job.payload?.lote) { // lote: o corte já estava pronto; continua pronto, com a nota de origem, e quem rodou o lote vê o erro
      await db.query("UPDATE episode_clips SET status = 'pronto', note = $2, updated_at = now() WHERE id = $1", [clip.id, clip.note]);
      throw err;
    }
    await db.query("UPDATE episode_clips SET status = 'erro', error = $2, updated_at = now() WHERE id = $1", [clip.id, String(err.message).slice(0, 500)]);
    await require('./notify').notify({ type: 'rotina', users: [clip.video_by || clip.created_by], title: `Não foi possível ler ${clip.title}`, body: String(err.message).slice(0, 300), url: `/cortes/${clip.id}`, entity: { type: 'clip', id: clip.id } }).catch(() => {});
    throw err;
  } finally {
    await media.rmDir(dir);
  }
}

// Apaga o corte e tudo o que é dele no bucket (vídeo, capas, quadros).
async function removeClip(clipId) {
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!clip) return false;
  if (clip.upload_id) await b2.abortMultipart(clip.storage_key, clip.upload_id).catch(() => {});
  const keys = [clip.storage_key];
  await cancelReplacement(clipId);
  for (const t of ['episode_covers', 'episode_frames', 'clip_versions']) keys.push(...(await db.query(`SELECT storage_key FROM ${t} WHERE clip_id = $1`, [clipId])).rows.map((r) => r.storage_key));
  await db.query('DELETE FROM episode_clips WHERE id = $1', [clipId]);
  for (const k of keys.filter(Boolean)) await b2.deleteObject(k).catch((err) => console.error('Falha ao apagar do bucket:', err.message));
  return true;
}

// Momentos que a IA achou no episódio: só uma dica para o editor decidir o que cortar (não corta nada sozinha).
async function momentsFor(episodeId) {
  const { rows: [m] } = await db.query('SELECT suggestions FROM episode_metadata WHERE episode_id = $1', [episodeId]);
  return (m?.suggestions?.moments || []).filter((x) => Number.isFinite(x.start_ms) && Number.isFinite(x.end_ms));
}

// O corte ficou pronto: quem subiu fica sabendo por um aviso na tela (não no sino: foi ele mesmo que subiu). Vários prontos em
// seguida viram um aviso só ("3 cortes prontos"). O que falta continua à vista em Conteúdo > Cortes ("sem episódio" no cartão).
async function announceReady(clip, covers, notes = []) {
  const { rows: [now] } = await db.query('SELECT episode_id, filename FROM episode_clips WHERE id = $1', [clip.id]);
  const name = String(now?.filename || '').replace(/\.[a-z0-9]{2,4}$/i, '').trim().slice(0, 80) || clip.title;
  const noEpisode = !now?.episode_id;
  await require('./notify').toast([clip.created_by], {
    title: `Pronto: ${name}`,
    body: notes.length ? notes.join(' ') : `${covers ? `${covers} capas sugeridas.` : 'Sem capas ainda.'}${noEpisode ? ' Falta escolher o episódio.' : ''}`,
    url: `/cortes/${clip.id}`,
    group: 'cortes-prontos', groupTitle: '{n} cortes prontos', groupUrl: '/conteudo?vista=cortes',
    groupBody: noEpisode ? 'Os que estão sem episódio ficam em Conteúdo > Cortes, em "Sem episódio".' : 'Estão em Conteúdo > Cortes.',
  });
}

// Corte disponível: quem aprova e publica fica sabendo num aviso só por pessoa e por dia ("8 cortes novos de Adriel"), que se
// atualiza a cada corte novo em vez de virar um aviso por corte (eram mais de mil por mês). Quem subiu não entra aqui.
async function announceToReview(clip, covers) {
  const { can, ROLES } = require('../permissions');
  const roles = Object.keys(ROLES).filter((r) => can(r, 'production.review'));
  const { rows: users } = await db.query('SELECT id FROM users WHERE active AND role = ANY($1)', [roles]);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const { rows: [info] } = await db.query(
    `SELECT u.name AS who, e.number, e.title AS ep_title, c.post_title, c.episode_id, c.project_id,
            (SELECT count(*)::int FROM episode_clips o WHERE o.created_by IS NOT DISTINCT FROM c.created_by AND o.status = 'pronto' AND o.version = 1
                AND (o.created_at AT TIME ZONE 'America/Sao_Paulo')::date = $2::date) AS today,
            (SELECT count(*)::int FROM episode_clips o WHERE o.created_by IS NOT DISTINCT FROM c.created_by AND o.status = 'pronto' AND o.episode_id IS NULL
                AND (o.created_at AT TIME ZONE 'America/Sao_Paulo')::date = $2::date) AS loose
       FROM episode_clips c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN episodes e ON e.id = c.episode_id WHERE c.id = $1`, [clip.id, day]);
  const n = Math.max(1, info?.today || 0);
  const who = info?.who ? info.who.split(' ')[0] : null;
  const ep = info?.ep_title ? ` · ${info.number ? `EP.${String(info.number).padStart(3, '0')} ` : ''}${info.ep_title}` : '';
  const last = `${info?.post_title || clip.title}${ep}`;
  await require('./notify').notify({
    type: 'episodio', users: users.map((u) => u.id), actorId: clip.created_by,
    title: n === 1 ? `Corte novo${who ? ` de ${who}` : ''}: ${info?.post_title || clip.title}` : `${n} cortes novos${who ? ` de ${who}` : ''} hoje`,
    body: n === 1
      ? `${covers ? `${covers} capas sugeridas. ` : ''}${info?.episode_id ? `${ep.slice(3)}. Falta escolher a capa e publicar.` : 'Falta atribuir ao episódio, escolher a capa e publicar.'}`
      : `O último: ${last}.${info?.loose ? ` ${info.loose} sem episódio ainda.` : ''}`,
    url: n === 1 ? `/cortes/${clip.id}` : '/conteudo?vista=cortes&ordem=recentes',
    entity: { type: 'clip', id: clip.id }, projectId: info?.project_id || null,
    dedupe: `cortes-novos-${clip.created_by || 'x'}-${day}`, merge: 'quiet',
  });
}

// Reescreve só os textos (título, legenda, capas, hashtags e chamadas) com a fala já transcrita: não baixa nem lê o vídeo de novo.
// É o que a pessoa pede em "Reescrever os textos"; o que estava escrito é trocado, e as capas são refeitas com os textos novos.
async function rewriteCopy(job) {
  const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [job.ref_id]);
  if (!clip) throw new Error('Corte não encontrado.');
  if (!clip.transcript || clip.transcript.length < 20) throw new Error('Este corte não tem fala transcrita. Use Refazer a leitura.');
  const { episode, guest } = await episodeContext(clip.episode_id);
  const { rows: [meta] } = clip.episode_id ? await db.query('SELECT suggestions FROM episode_metadata WHERE episode_id = $1', [clip.episode_id]) : { rows: [] };
  const t = await writeTexts({ episode, guest, transcript: clip.transcript, hashtags: meta?.suggestions?.hashtags || [] });
  const user = job.payload?.userId || clip.created_by;
  if (!t.post_title) {
    await require('./notify').toast([user], { title: 'Os textos não foram reescritos', body: (await ai.whyOff('corte_textos')) || 'A IA não respondeu agora. Tente de novo em alguns minutos.', url: `/cortes/${clip.id}`, tone: 'bad' });
    return { clip_id: clip.id, rewritten: false };
  }
  await db.query(
    `UPDATE episode_clips SET post_title = $2, caption = coalesce($3, caption), cover_texts = CASE WHEN $4::jsonb = '[]'::jsonb THEN cover_texts ELSE $4::jsonb END,
       ctas = coalesce($5::jsonb, ctas), cover_sheet = coalesce($6::jsonb, cover_sheet), copy_review = $7::jsonb, updated_at = now() WHERE id = $1`,
    [clip.id, t.post_title, t.caption, JSON.stringify(t.cover_texts), t.ctas ? JSON.stringify(t.ctas) : null, t.cover_sheet ? JSON.stringify(t.cover_sheet) : null, JSON.stringify(t.copy_review)]);
  if (clip.status === 'pronto') await jobs.enqueue('capas_corte', { refId: clip.id, payload: { userId: user } });
  await require('./notify').toast([user], { title: `Textos novos: ${t.post_title}`, body: t.copy_review?.pendencias?.length ? `Ainda precisa de você: ${t.copy_review.pendencias[0]}` : 'Título, legenda, capas e chamadas reescritos.', url: `/cortes/${clip.id}`, group: 'textos-novos', groupTitle: '{n} cortes com textos novos', groupUrl: '/conteudo?vista=cortes' });
  return { clip_id: clip.id, rewritten: true, nota: t.copy_review?.nota ?? null };
}

jobs.register('corte', runProcess);
jobs.register('corte_textos', rewriteCopy);
jobs.register('capas_corte', async (job) => ({ covers: (await buildCovers(job.ref_id, job.payload?.userId || null)).length }));
module.exports = { VIDEO_EXT, MAX_BYTES, ELIGIBLE_STATUSES, setCategory, startUpload, receivePart, registerPart, finishUpload, cancelUpload, replaceState, pendingReplacement, cancelReplacement, startReplacement, finishReplacement, versionsOf, writeTexts, textsPrompt, buildCovers, chooseSlots, chooseCover, coverTextOf, coverWithText, assign, runProcess, removeClip, momentsFor, cleanCoverText };
