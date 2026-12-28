// Publicação nas redes (Upload-Post, Zernio ou Outstand, ver socialApi): o episódio inteiro só no YouTube; cortes em TikTok, Shorts e Reels (ou o que estiver conectado).
// Envio imediato ou agendado (o agendamento é nosso: o link do vídeo é gerado na hora de enviar, porque links assinados expiram).
// Entrega garantida:
//  - antes de falar com as redes, o material é conferido do começo ao fim (prepareMedia): o vídeo de corte e as imagens vão para o
//    armazenamento da Outstand (e o reaproveitam nas novas tentativas); o episódio é conferido parte a parte no Backblaze. Arquivo
//    ilegível não sai pela metade: a publicação espera e tenta de novo;
//  - cada tentativa fica em publication_attempts (o que foi, por onde, o que cada rede respondeu);
//  - a rede que falha por motivo passageiro volta sozinha na hora certa (retry_at; a fila do YouTube, no horário que a Outstand informa),
//    e a que precisa de ação (reconectar conta, arquivo novo) avisa quem pediu e a gestão uma vez. Ver publishErrors.
const crypto = require('crypto');
const db = require('../db/pool');
const b2 = require('./b2');
const up = require('./uploadPost'); // limites e validação (iguais para os dois provedores)
const social = require('./socialApi');
const health = require('./socialHealth');
const L = require('./platformLimits');
const mediaCheck = require('./mediaCheck');
const ost = require('./outstand');
const E = require('./publishErrors');

// Linha do tempo do episódio (conteúdo avulso, como o trailer do canal, não tem episódio: não registra).
const addEvent = (episodeId, userId, message) => (!episodeId ? Promise.resolve() : db.query("INSERT INTO episode_events (episode_id, user_id, type, message) VALUES ($1,$2,'publicacao',$3)", [episodeId, userId || null, message]));
const SC = require('./socialCopy');
const labelOf = (p) => up.PLATFORMS[p]?.label || p;
const names = (list) => list.map(labelOf).join(', ');

// Erros do material com código (ver publishErrors): removido/recusado param e pedem ação; em_preparo (o vídeo do corte está sendo
// enviado ou lido de novo, o conserto mais comum de um arquivo ruim) espera e tenta de novo.
const targetError = (code, message) => Object.assign(new Error(message), { code });

// Publicação de corte cujo corte foi apagado: o banco zera clip_id (ON DELETE SET NULL) e ela pareceria do episódio inteiro. Nunca
// manda o episódio no lugar do corte: o episódio inteiro só vai ao YouTube, e a publicação de corte guarda o corte em options.clip.
const orphanClip = (pub) => pub.media === 'video' && !pub.clip_id && (Boolean(pub.options?.clip) || (pub.platforms || []).some((p) => p !== 'youtube'));
function targetOf(pub) {
  if (orphanClip(pub)) return Promise.reject(targetError('removido', 'O corte desta publicação foi apagado.'));
  return loadTarget({ episodeId: pub.episode_id, clipId: pub.clip_id, media: pub.media, coverIds: pub.cover_ids });
}

// Corte pesado (4K, taxa alta) vai para as redes pela versão em 1080p (services/socialRendition). Ainda não pronta: espera
// ("em preparo", nova tentativa em minutos). Só na hora de enviar: criar e reenviar continuam olhando o corte de sempre.
async function socialVersion(target) {
  if (target.kind !== 'clip') return target;
  const r = await require('./socialRendition').pick(target.clip);
  if (!r) return target;
  if (r.waiting) throw targetError('em_preparo', 'Preparando a versão do vídeo para as redes (1080p, até 10 Mbps): o original é pesado demais para o Instagram, o Threads e o X. Sai assim que ficar pronta.');
  return { ...target, videoKey: r.key, size: r.size, mime: 'video/mp4', partSize: null, rendition: true };
}

// De que projeto é o que está sendo publicado (o corte manda; senão o episódio): as contas das redes são as dele.
const projectOf = (target) => (target && ((target.clip && target.clip.project_id) || (target.covers && target.covers[0] && target.covers[0].project_id) || (target.episode && target.episode.project_id))) || null;

async function loadTarget({ episodeId, clipId, media = 'video', coverIds = [] }) {
  if (media !== 'video') { // imagens geradas no editor de capas (post, carrossel, story)
    const ids = [...new Set((coverIds || []).map(Number).filter(Number.isInteger))];
    if (!ids.length) throw new Error('Escolha a imagem.');
    const { rows } = await db.query(
      `SELECT c.*, coalesce(c.episode_id, cl.episode_id) AS ep_id, r.status AS request_status, r.project_id FROM episode_covers c LEFT JOIN episode_clips cl ON cl.id = c.clip_id
         LEFT JOIN content_requests r ON r.id = c.request_id
        WHERE c.id = ANY($1::int[]) ORDER BY array_position($1::int[], c.id)`, [ids]);
    if (rows.length !== ids.length) throw targetError('removido', 'Imagem não encontrada.');
    if (rows.some((c) => c.request_id && c.request_status !== 'aprovado')) throw targetError('recusado', 'A entrega deste pedido ainda não foi aprovada.');
    const epId = rows[0].ep_id;
    if (!epId && !rows[0].request_id) throw targetError('recusado', 'Atribua o corte a um episódio antes de publicar a imagem.');
    const { rows: [episode] } = epId ? await db.query('SELECT * FROM episodes WHERE id = $1', [epId]) : { rows: [null] };
    return { kind: 'photo', media, episode, clip: null, covers: rows };
  }
  if (clipId) {
    const { rows: [clip] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
    if (!clip) throw targetError('removido', 'Corte não encontrado.');
    if (clip.status !== 'pronto' || !clip.storage_key) throw targetError(clip.status === 'erro' ? 'recusado' : 'em_preparo', 'O corte ainda não está pronto.');
    if (clip.request_id) { // entrega de pedido (trailer, vídeo avulso): só depois de aprovada; pode não ter episódio
      const { rows: [r] } = await db.query('SELECT status, kind FROM content_requests WHERE id = $1', [clip.request_id]);
      if (r?.status !== 'aprovado' && r?.kind !== 'cortes') throw targetError('recusado', 'A entrega deste pedido ainda não foi aprovada.'); // cortes do episódio saem um a um
    } else if (!clip.episode_id) throw targetError('recusado', 'Atribua o corte a um episódio antes de publicar.');
    const { rows: [episode] } = clip.episode_id ? await db.query('SELECT * FROM episodes WHERE id = $1', [clip.episode_id]) : { rows: [null] };
    return { kind: 'clip', episode, clip, videoKey: clip.storage_key, coverId: clip.cover_id, coverAltId: clip.cover_alt_id, size: clip.size_bytes, durationMs: clip.duration_ms, mime: clip.content_type || 'video/mp4' };
  }
  const { rows: [episode] } = await db.query('SELECT * FROM episodes WHERE id = $1', [episodeId]);
  if (!episode) throw targetError('removido', 'Episódio não encontrado.');
  const { rows: [file] } = await db.query("SELECT * FROM episode_files WHERE episode_id = $1 AND kind = 'editado' AND status = 'pronto' ORDER BY version DESC LIMIT 1", [episodeId]);
  if (!file) throw targetError('em_preparo', 'Não há vídeo editado para publicar.');
  if (!['pronto_publicar', 'publicado'].includes(episode.status)) throw targetError('recusado', 'O episódio só pode ser enviado quando estiver em "Pronto para publicar".');
  const { rows: [meta] } = await db.query('SELECT thumb_cover_id FROM episode_metadata WHERE episode_id = $1', [episodeId]);
  return { kind: 'episode', episode, clip: null, videoKey: file.storage_key, coverId: meta?.thumb_cover_id || null, size: file.size_bytes, partSize: file.part_size, mime: file.content_type || 'video/mp4' };
}

// Cria a publicação (já conferida) e envia na hora, ou deixa agendada.
// review = true: quem pediu não publica direto (produtora); fica "em revisão" até a gestão aprovar ou recusar.
// As capas do corte por rede: a em pé (Reels, TikTok) e a 16:9 (miniatura do YouTube no corte horizontal). { reel, wide }
async function clipCovers(target) {
  const ids = [target.coverId, target.coverAltId].filter(Boolean);
  if (!ids.length) return { reel: null, wide: null };
  const { rows } = await db.query('SELECT id, kind FROM episode_covers WHERE id = ANY($1)', [ids]);
  const of = (kind) => ids.find((id) => rows.some((r) => r.id === id && r.kind === kind)) || null;
  return { reel: of('reel_cover'), wide: of('youtube_thumb') };
}
// Corte horizontal: no YouTube vai como vídeo normal (não Short, com miniatura) e no Facebook como vídeo (não Reel).
const isWide = (target) => target?.kind === 'clip' && require('./videoFormats').clipFormat(target.clip) === 'horizontal';

async function create({ episodeId, clipId = null, media = 'video', coverIds = [], platforms, title, description = '', scheduledAt = null, tags = [], userId = null, review = false, instagram = null, ctas = null }) {
  const target = await loadTarget({ episodeId, clipId, media, coverIds });
  const inReview = [target.clip, ...(target.covers || [])].filter(Boolean).some((x) => require('./contentReview').isPending(x));
  if (inReview) { const err = new Error('Este conteúdo está em revisão. Marque como revisado antes de publicar.'); err.issues = [err.message]; throw err; }
  const list = [...new Set(platforms || [])];
  const sw = require('./networkSwitch'); // rede desativada em Integrações > Contas das redes não recebe publicação nova
  const offNow = (await sw.offOf(projectOf(target))).filter((p) => list.includes(p));
  if (offNow.length) { const err = new Error(sw.refusal(offNow)); err.issues = [err.message]; throw err; }
  const check = target.kind === 'photo'
    ? up.validatePhotos({ media, platforms: list, title, description, scheduledAt, count: target.covers.length })
    : up.validate({ kind: target.kind, platforms: list, title, description, scheduledAt });
  if (target.kind === 'clip') { // fora da duração de uma rede, a Outstand recusa o post inteiro: melhor dizer agora
    const d = L.checkClipDuration(list, target.durationMs, (p) => (isWide(target) ? labelOf(p) : up.PLATFORMS[p]?.clipLabel || labelOf(p)), { wide: isWide(target) });
    check.issues.push(...d.issues); check.warnings.push(...d.warnings);
    if (d.issues.length) check.ok = false;
  }
  // chamada do fim do texto, por rede (só as redes desta publicação; story não leva texto)
  const chamadas = ctas && media !== 'story' ? Object.fromEntries(Object.entries(ctas).filter(([n, t]) => list.includes(n) && t)) : {};
  for (const net of ['x', 'threads']) { // texto curto nessas redes: vai a versão que cabe (L.fitText), e quem publica fica sabendo
    const caption = SC.compose(description || title, chamadas[net]);
    const n = caption && list.includes(net) && media !== 'story' ? L.textLength(net, caption) : 0;
    if (n > L.TEXT_MAX[net]) check.warnings.push(`${labelOf(net)}: a legenda tem ${n} caracteres e a rede aceita ${L.TEXT_MAX[net]}; lá vai a versão curta, até onde cabe sem cortar palavra.`);
  }
  if (target.kind === 'clip') { // formato fora da regra da categoria: publica, mas fica registrado (e a tela já avisou)
    const vf = require('./videoFormats'); await vf.ready();
    const why = vf.mismatch(target.clip); if (why) check.warnings.push(why);
  }
  if (!check.ok) { const err = new Error(check.issues[0]); err.issues = check.issues; throw err; }
  const clipCv = target.kind === 'clip' ? await clipCovers(target) : null;
  const groups = await social.plan(list); // cada rede sai pelo provedor dela (padrão ou rota); pode haver mais de um provedor
  const profile = social.profileFor(projectOf(target)); // as contas são as do projeto do corte/episódio
  if (!review) {
    for (const g of groups) {
      if (!g.provider.live()) continue;
      const conn = await g.provider.connected(profile);
      if (!conn.ok) throw new Error(`Não foi possível consultar as redes conectadas ${g.provider.at}: ${conn.error}`);
      const missing = g.platforms.filter((p) => !conn.platforms[p]);
      if (missing.length) throw new Error(`Sem conta conectada ${g.provider.at}: ${names(missing)}.`);
      const stale = [...new Set([...g.platforms.filter((p) => conn.platforms[p]?.reauth), ...await health.reauthOf(g.provider.id, g.platforms, profile.projectId)])];
      if (stale.length) throw new Error(`Reconecte ${names(stale)} ${g.provider.at}: o acesso da conta venceu e a publicação falharia.`);
    }
  }
  const provider = groups[0].provider;
  const routesMap = groups.length > 1 ? Object.fromEntries(groups.flatMap((g) => g.platforms.map((p) => [p, g.provider.id]))) : null;
  const row = {
    episodeId: target.episode?.id || null, clipId: target.kind === 'photo' ? null : clipId, title: L.tidy(title || (target.kind === 'photo' ? MEDIA_LABEL[media] : '')),
    coverIds: target.kind === 'photo' ? target.covers.map((c) => c.id) : [],
  };
  // Clique repetido em "Publicar" (o envio leva alguns segundos enquanto o vídeo sobe): o mesmo pedido da mesma pessoa nos últimos
  // 2 minutos devolve a publicação que já existe, em vez de publicar duas vezes. A trava da transação enfileira os pedidos simultâneos.
  const client = await db.getPool().connect();
  let pub; let repeated = false;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`publicar:${userId || ''}:${row.clipId || ''}:${row.episodeId || ''}:${row.coverIds.join(',')}`]);
    const { rows: [same] } = await client.query(
      `SELECT * FROM episode_publications WHERE created_by IS NOT DISTINCT FROM $1 AND clip_id IS NOT DISTINCT FROM $2 AND episode_id IS NOT DISTINCT FROM $3
          AND media = $4 AND cover_ids = $5::int[] AND platforms = $6::text[] AND title = $7 AND created_at > now() - interval '2 minutes' ORDER BY id DESC LIMIT 1`,
      [userId, row.clipId, row.episodeId, media, row.coverIds, list, row.title]);
    if (same) { pub = same; repeated = true; } else {
      ({ rows: [pub] } = await client.query(
        `INSERT INTO episode_publications (episode_id, clip_id, platforms, title, description, options, cover_id, scheduled_at, status, created_by, media, cover_ids, provider, project_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [row.episodeId, row.clipId, list, row.title, description ? L.tidy(description) : null, JSON.stringify({ tags, warnings: check.warnings, ...(row.clipId ? { clip: row.clipId } : {}), ...(routesMap ? { routes: routesMap } : {}), ...(instagram && list.includes('instagram') && media !== 'story' ? { instagram } : {}), ...(Object.keys(chamadas).length ? { ctas: chamadas } : {}), ...(clipCv ? { covers: clipCv } : {}) }),
          target.kind === 'photo' ? target.covers[0].id : target.coverId, scheduledAt || null, review ? 'revisao' : (scheduledAt ? 'agendado' : 'enviando'), userId, media, row.coverIds, provider.id,
          row.episodeId || row.clipId ? null : projectOf(target)])); // sem episódio nem corte (carrossel de notícia), o projeto fica na publicação
    }
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err; } finally { client.release(); }
  if (repeated) { console.warn(`[publicação ${pub.id}] pedido repetido em menos de 2 min: devolvi a que já existe`); return pub; }
  if (review) {
    await addEvent(target.episode?.id, userId, `Publicação enviada para revisão da gestão (${names(list)}): ${pub.title}`);
    await askReview(pub, userId);
    return pub;
  }
  await addEvent(target.episode?.id, userId, scheduledAt ? `Publicação agendada (${names(list)}): ${pub.title}` : `Publicação enviada (${names(list)}): ${pub.title}`);
  return scheduledAt ? pub : dispatchSoon(pub.id, { trigger: 'agora' });
}

// ---------------------------------------------------------------- tentativas (observabilidade)
const startAttempt = (pubId, trigger, platforms) => db.query(
  'INSERT INTO publication_attempts (publication_id, trigger, platforms) VALUES ($1,$2,$3) RETURNING *', [pubId, trigger, platforms]).then((r) => r.rows[0]);
const noteAttempt = (attempt, fields) => db.query('UPDATE publication_attempts SET media = coalesce($2, media), refs = coalesce($3, refs) WHERE id = $1',
  [attempt.id, fields.media ? JSON.stringify(fields.media) : null, fields.refs ? JSON.stringify(fields.refs) : null]);
const openAttempt = (pubId) => db.query('SELECT * FROM publication_attempts WHERE publication_id = $1 AND finished_at IS NULL ORDER BY id DESC LIMIT 1', [pubId]).then((r) => r.rows[0] || null);

// Chave de idempotência de um envio que ficou sem resposta (as mesmas redes, no mesmo provedor, nas últimas 23 h): repetir com ela
// devolve o post que talvez já tenha sido criado, em vez de publicar duas vezes.
function keyFor(pub, g) {
  const p = pub.options?.pending_keys?.[g.keyName || g.provider.id];
  const same = p && p.platforms.join() === [...g.platforms].sort().join() && Date.now() - Date.parse(p.at) < 23 * 3600_000;
  return same ? p.key : `pulso-${pub.id}-${crypto.randomBytes(6).toString('hex')}`;
}
function pendingKeys(pub, outcomes) {
  const keys = { ...(pub.options?.pending_keys || {}) };
  for (const o of outcomes) {
    if (o.error?.ambiguous) keys[o.g.keyName || o.g.provider.id] = { key: o.key, platforms: [...o.g.platforms].sort(), at: new Date().toISOString() };
    else delete keys[o.g.keyName || o.g.provider.id];
  }
  return keys;
}

// Envia uma publicação pendente (agora). Falhas nunca ficam silenciosas: cada rede termina publicada, com nova tentativa marcada ou
// com o motivo e o que fazer. Cada rede sai pelo provedor dela: se forem vários, cada um recebe só as suas redes (um envio por provedor)
// e o andamento é acompanhado em cada um (options.parts). Se um provedor falhar ao enviar e outro não, a publicação segue.
// `only`: reenvia só estas redes (as que falharam); `keep`: resultados das demais, que ficam como estão.
// trigger: agora | agendado | aprovado | manual | automatico | retomado (vai para o histórico de tentativas).
// Texto próprio de uma rede (reenvio editado: options.texts[rede] = { title, description }); sem ele, o texto da publicação.
// Sem texto próprio, a legenda leva no fim a chamada daquela rede (options.ctas), quando há.
const textOf = (pub, net) => {
  const own = pub.options?.texts?.[net];
  const cta = pub.options?.ctas?.[net];
  return { title: own?.title ?? pub.title, description: own?.description ?? (cta ? SC.compose(pub.description || '', cta) : pub.description) };
};
// Divide cada grupo de provedor pelas redes que levam o mesmo texto (cada variação é um envio, com a sua chave de repetição).
function byText(pub, groups) {
  const out = [];
  for (const g of groups) {
    const buckets = new Map();
    for (const net of g.platforms) {
      const t = textOf(pub, net); const k = JSON.stringify(t);
      if (!buckets.has(k)) buckets.set(k, { ...t, platforms: [] });
      buckets.get(k).platforms.push(net);
    }
    [...buckets.values()].forEach((b, i) => out.push({ provider: g.provider, platforms: b.platforms, title: b.title, description: b.description, keyName: i ? `${g.provider.id}:${b.platforms.slice().sort().join('+')}` : g.provider.id }));
  }
  return out;
}

// Envio pedido por uma pessoa (Publicar agora, aprovar, reenviar): espera até WAIT_MS pelo resultado; se o vídeo ainda estiver
// subindo para o provedor, a página volta na hora com "enviando" e o envio continua em segundo plano (a tela acompanha sozinha,
// e um aviso chega se falhar). Se o processo cair no meio, a rotina de 30 s retoma ("interrompido" → nova tentativa).
const WAIT_MS = Number(process.env.PUBLISH_WAIT_MS || 8000);
async function dispatchSoon(pubId, opts) {
  const run = dispatch(pubId, opts).catch((err) => { console.error(`[publicação ${pubId}] envio em segundo plano:`, err.message); return null; });
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve('demorou'), WAIT_MS); });
  const first = await Promise.race([run, late]);
  clearTimeout(timer);
  if (first !== 'demorou') return first;
  const { rows: [pub] } = await db.query('SELECT * FROM episode_publications WHERE id = $1', [pubId]);
  return pub ? { ...pub, background: true } : null;
}

// O projeto de uma publicação (para as contas, as redes ativas e quem publica direto): o do corte, senão o do episódio, senão o
// da imagem (a capa não tem projeto: vale o do corte ou do episódio dela).
async function pubProject(pub) {
  const { rows: [r] } = await db.query(
    `SELECT coalesce((SELECT project_id FROM episode_clips WHERE id = $1), (SELECT project_id FROM episodes WHERE id = $2),
            (SELECT coalesce(cl.project_id, e.project_id) FROM episode_covers c LEFT JOIN episode_clips cl ON cl.id = c.clip_id
               LEFT JOIN episodes e ON e.id = coalesce(c.episode_id, cl.episode_id) WHERE c.id = $3)) AS id`,
    [pub.clip_id || null, pub.episode_id || null, (pub.cover_ids || [])[0] || pub.cover_id || null])
    .catch((err) => { console.error('Projeto da publicação:', err.message); return { rows: [{}] }; });
  return r?.id ?? null;
}
// Post de notícia com imagem gerada por IA (image_assets): o TikTok Business pergunta isso em todo post, e a resposta tem que ser verdadeira.
async function aiPhoto(pub) {
  const { rows } = await db.query(
    `SELECT 1 FROM episode_covers c JOIN news_items n ON n.request_id = c.request_id JOIN image_assets a ON a.id = n.image_asset_id
      WHERE c.id = ANY($1::int[]) AND a.kind = 'ia' LIMIT 1`, [pub.cover_ids || []]);
  return rows.length > 0;
}
// Linha de uma rede desativada em Integrações > Contas das redes: fica de fora, sem falha e sem nova tentativa.
const OFF_HINT = 'Rede desativada em Integrações > Contas das redes: ficou de fora.';
const offRow = (p, provider = null) => ({ platform: p, ok: false, skipped: true, status: 'skipped', url: null, error: null, hint: OFF_HINT, code: 'desativada', retry_at: null, action: false, provider });

async function dispatch(pubId, { only = null, keep = [], trigger = 'agora' } = {}) {
  await social.syncLive();
  const { rows: [pub] } = await db.query(
    "UPDATE episode_publications SET status = 'enviando', retry_at = NULL, request_id = NULL, job_id = NULL, attempts = attempts + 1, updated_at = now() WHERE id = $1 AND status IN ('enviando','agendado') RETURNING *", [pubId]);
  if (!pub) return null;
  let platforms = only || pub.platforms;
  // agendado antes de a gestão desligar uma rede: ela fica de fora agora, na hora de sair
  const offNow = (await require('./networkSwitch').offOf(await pubProject(pub))).filter((p) => platforms.includes(p));
  if (offNow.length) {
    platforms = platforms.filter((p) => !offNow.includes(p));
    keep = [...keep.filter((r) => !offNow.includes(r.platform)), ...offNow.map((p) => offRow(p, pub.options?.routes?.[p] || null))];
    if (!platforms.length) return finalize(pub, keep, await startAttempt(pub.id, trigger, offNow));
  }
  const attempt = await startAttempt(pub.id, trigger, platforms);
  let outcomes = [];
  try {
    const target = await socialVersion(await targetOf(pub));
    const profile = social.profileFor(projectOf(target)); // as contas são as do projeto do corte/episódio
    // agendado/revisão: sai pelos provedores atuais na hora de enviar (a gestão pode ter trocado nesse meio-tempo)
    const groups = await social.plan(platforms);
    const planned = Object.fromEntries(groups.flatMap((g) => g.platforms.map((p) => [p, g.provider.id])));
    const routesMap = only ? { ...(pub.options?.routes || {}), ...planned } : (groups.length > 1 ? planned : null);
    const first = groups[0].provider.id;
    if (!only && first !== pub.provider) { await db.query('UPDATE episode_publications SET provider = $2 WHERE id = $1', [pub.id, first]); pub.provider = first; }
    const media = await prepareMedia(pub, target, groups); // arquivo ilegível para tudo aqui: nada vai às redes pela metade
    await noteAttempt(attempt, { media: media.info });
    for (const g of byText(pub, groups)) {
      const key = keyFor(pub, g);
      try {
        const conn = g.provider.live() ? await g.provider.connected(profile) : { platforms: {} };
        const sent = target.kind === 'photo'
          ? await g.provider.sendPhotos({ id: pub.id, media: pub.media, platforms: g.platforms, title: g.title, description: g.description, photoUrls: media.photosFor(g), accounts: conn.platforms, instagram: pub.options?.instagram || null, aiMade: await aiPhoto(pub), idempotencyKey: key, ...profile })
          : await g.provider.sendVideo({
            id: pub.id, kind: target.kind, platforms: g.platforms, title: g.title, description: g.description, videoUrl: media.videoFor(g),
            coverUrl: target.kind === 'clip' ? media.coverFor(g) : null, thumbnailUrl: target.kind === 'episode' ? media.coverFor(g) : (isWide(target) ? media.thumbFor(g) : null), wide: isWide(target), tags: pub.options?.tags || [], accounts: conn.platforms,
            instagram: pub.options?.instagram || null, durationSec: target.durationMs ? target.durationMs / 1000 : null, idempotencyKey: key,
            sizeBytes: target.size || null, ...profile,
          });
        outcomes.push({ g, sent, key });
      } catch (err) { outcomes.push({ g, error: err, key }); }
    }
    if (outcomes.every((o) => o.error)) throw outcomes[0].error; // nenhum provedor aceitou
    return await saveSent(pub, outcomes, routesMap, keep, attempt);
  } catch (err) {
    return failAttempt(pub, platforms, keep, err, attempt, outcomes);
  }
}

// ---------------------------------------------------------------- material (conferido antes de ir às redes)
const fileName = (key, fallback) => (String(key || '').split('/').pop() || fallback);

// Para cada arquivo: o link assinado do Backblaze e, para a Outstand, a cópia hospedada nela (conferida byte a byte ao subir ou
// reaproveitada). Quem não vai pela Outstand recebe o link do Backblaze depois de conferir que o arquivo inteiro está lá.
async function prepareMedia(pub, target, groups) {
  const liveGroups = groups.filter((g) => g.provider.live());
  const viaOutstand = liveGroups.some((g) => g.provider.id === 'outstand');
  const others = liveGroups.some((g) => g.provider.id !== 'outstand');
  const info = { files: [] };
  const sign = (key) => b2.presignGet(key, { expires: up.MAX_LINK_SECONDS });
  // host: sobe para a Outstand (arquivo pequeno); needB2: algum provedor vai buscar no Backblaze e o arquivo não foi lido agora
  async function one(key, { size = null, partSize = null, mime, label, host }) {
    const b2Url = await sign(key);
    const row = { arquivo: label, bytes: size ? Number(size) : null };
    let hostedUrl = null; let proven = false;
    if (host && viaOutstand) {
      const h = await ost.hosted(key, { sourceUrl: b2Url, filename: fileName(key, label), contentType: mime, size });
      hostedUrl = h.url; proven = !h.reused;
      Object.assign(row, { onde: 'outstand', reaproveitado: h.reused, ms: h.ms, bytes: h.bytes || row.bytes });
    }
    if (liveGroups.length && (others || !hostedUrl) && !proven) {
      const c = await mediaCheck.verify(key, { size: mime.startsWith('video/') ? size : null, partSize });
      Object.assign(row, { conferido: c.mode, ms_conferencia: c.ms, bytes: c.bytes || row.bytes });
    }
    if (liveGroups.length) info.files.push(row);
    return { b2Url, hostedUrl };
  }
  const pick = (f) => (g) => (g.provider.id === 'outstand' && f?.hostedUrl ? f.hostedUrl : f?.b2Url || null);
  if (target.kind === 'photo') {
    const files = [];
    for (const [i, c] of target.covers.entries()) files.push(await one(c.storage_key, { mime: c.mime || 'image/jpeg', label: `imagem ${i + 1}`, host: true }));
    return { info, photosFor: (g) => files.map((f) => pick(f)(g)) };
  }
  const video = await one(target.videoKey, { size: target.size, partSize: target.partSize, mime: target.mime || 'video/mp4', label: target.kind === 'episode' ? 'episódio' : 'vídeo', host: target.kind === 'clip' });
  // capa ilegível não segura o vídeo: sai sem ela (a rede usa um quadro do vídeo) e fica registrado
  async function coverFile(id, label) {
    if (!id) return null;
    const { rows: [cv] } = await db.query('SELECT storage_key, mime FROM episode_covers WHERE id = $1', [id]);
    if (!cv) return null;
    try { return await one(cv.storage_key, { mime: cv.mime || 'image/jpeg', label, host: true }); } catch (err) {
      if (err.code !== 'arquivo_indisponivel' && err.code !== 'arquivo_sumiu' && err.code !== 'arquivo_incompleto') throw err;
      info.files.push({ arquivo: label, erro: String(err.message).slice(0, 200) });
      console.warn(`[publicação ${pub.id}] ${label} ilegível, sai sem ela: ${err.message}`);
      return null;
    }
  }
  // corte: a em pé vai para Reels e TikTok e a 16:9 é a miniatura do YouTube (corte horizontal); publicação antiga: a capa de sempre
  const ids = target.kind === 'clip' && pub.options?.covers ? pub.options.covers : { reel: pub.cover_id, wide: null };
  const cover = await coverFile(ids.reel, 'capa');
  const wide = isWide(target) ? await coverFile(ids.wide, 'capa 16:9') : null;
  return { info, videoFor: pick(video), coverFor: pick(cover), thumbFor: pick(wide) };
}

// ---------------------------------------------------------------- resultado de cada tentativa
// Junta o que cada provedor respondeu: resultados (com o provedor de cada rede), onde acompanhar cada envio e o que falhou ao enviar.
async function saveSent(pub, outcomes, routesMap, keep, attempt) {
  const results = [...keep]; const parts = []; const sendErrors = []; const warnings = []; const fields = new Set();
  const failRow = (p, pid, msg, code) => ({ platform: p, ok: false, skipped: false, status: 'failed', url: null, error: msg, code: code || null, provider: pid });
  for (const o of outcomes) {
    const pid = o.g.provider.id;
    if (o.error) {
      const msg = String(o.error.message).slice(0, 300);
      for (const p of o.g.platforms) { sendErrors.push({ platform: p, provider: pid, error: msg, code: o.error.code || null }); results.push(failRow(p, pid, msg, o.error.code)); }
      continue;
    }
    const s = o.sent;
    results.push(...(s.results || []).map((r) => ({ ...r, provider: pid, ref: s.request_id || null })));
    for (const f of s.preFailed || []) sendErrors.push({ platform: f.platform, provider: pid, error: String(f.error).slice(0, 300), code: f.code || null });
    (s.fieldNames || []).forEach((f) => fields.add(f));
    warnings.push(...(s.warnings || []));
    if (!s.simulated) parts.push({ provider: pid, request_id: s.request_id || null, job_id: s.job_id || null, platforms: o.g.platforms, done: Boolean(s.done) });
  }
  const real = results.filter((r) => !r.simulated);
  let state;
  if (!parts.length) state = sendErrors.length ? (keep.some((r) => r.ok) ? 'parcial' : 'erro') : 'simulado'; // nada foi realmente enviado
  else if (outcomes.every((o) => o.error || o.sent.simulated || o.sent.done)) state = finalState(real);
  else state = 'enviando';
  const first = parts[0] || {};
  const options = {
    fields: [...fields], pending_keys: pendingKeys(pub, outcomes), ...(routesMap ? { routes: routesMap } : {}), ...(parts.length || keep.length ? { parts } : {}),
    ...(keep.length ? { kept_results: keep } : {}), ...(sendErrors.length ? { send_errors: sendErrors } : {}), ...(warnings.length ? { provider_warnings: warnings } : {}),
  };
  const { rows: [saved] } = await db.query(
    `UPDATE episode_publications SET status = $2, request_id = $3, job_id = $4, results = $5, options = (options - 'kept_results' - 'send_errors' - 'parts' - 'provider_warnings') || $6, error = NULL, updated_at = now() WHERE id = $1 RETURNING *`,
    [pub.id, state, first.request_id || null, first.job_id || null, JSON.stringify(results), JSON.stringify(options)]);
  await noteAttempt(attempt, { refs: parts.map((p) => ({ provider: p.provider, request_id: p.request_id })) });
  if (state === 'simulado') { await finishAttempt(attempt, results); return saved; }
  if (state !== 'enviando') return finalize(saved, results, attempt);
  return saved;
}

// A tentativa falhou antes de chegar às redes (arquivo ilegível, provedor fora) ou todos os provedores recusaram: cada rede desta
// tentativa fica com o erro do provedor dela (ou o erro geral), classificado; as demais ficam como estavam.
async function failAttempt(pub, platforms, keep, err, attempt, outcomes = []) {
  const byPlatform = {};
  for (const o of outcomes) for (const p of o.g.platforms) byPlatform[p] = { e: o.error || err, provider: o.g.provider.id };
  const routes = pub.options?.routes || {};
  const rows = platforms.map((p) => {
    const { e = err, provider = routes[p] || pub.provider } = byPlatform[p] || {};
    const pre = (e.preFailed || []).find((f) => f.platform === p);
    return { platform: p, ok: false, skipped: false, status: 'failed', url: null, error: String(pre?.error || e.message).slice(0, 300), code: pre?.code || e.code || null, provider };
  });
  const results = [...keep.filter((r) => !platforms.includes(r.platform)), ...rows];
  await db.query("UPDATE episode_publications SET options = (options - 'parts' - 'send_errors' - 'kept_results') || $2, updated_at = now() WHERE id = $1",
    [pub.id, JSON.stringify({ pending_keys: pendingKeys(pub, outcomes), ...(keep.length ? { kept_results: keep } : {}) })]);
  await db.query('UPDATE publication_attempts SET error = $2 WHERE id = $1', [attempt.id, String(err.message).slice(0, 500)]);
  console.warn(`[publicação ${pub.id}] tentativa ${attempt.id} (${attempt.trigger}) não chegou às redes: ${mediaCheck.cause(err)}`);
  const { rows: [fresh] } = await db.query('SELECT * FROM episode_publications WHERE id = $1', [pub.id]);
  return finalize(fresh, results, attempt);
}

const finishAttempt = (attempt, results) => (!attempt ? Promise.resolve() : db.query(
  'UPDATE publication_attempts SET finished_at = now(), outcome = $2 WHERE id = $1 AND finished_at IS NULL',
  [attempt.id, JSON.stringify(results.filter((r) => attempt.platforms.includes(r.platform)).map((r) => ({ platform: r.platform, ok: Boolean(r.ok), code: r.code || null, error: r.ok ? null : r.error || null, retry_at: r.retry_at || null, provider: r.provider || null })))]));

// O resultado desta tentativa é final: classifica o erro de cada rede que falhou (código, frase, nova tentativa ou ação), grava o
// estado, fecha a tentativa e avisa quem precisa saber (uma vez).
async function finalize(pub, results, attempt) {
  const inAttempt = attempt ? attempt.platforms : pub.platforms;
  const tries = { ...(pub.options?.tries || {}) };
  const off = await require('./networkSwitch').offOf(await pubProject(pub));
  const out = results.map((r) => {
    if (!inAttempt.includes(r.platform) || r.simulated || r.skipped) return r;
    if (!r.ok && off.includes(r.platform)) return { ...offRow(r.platform, r.provider || null), error: r.error || null }; // desligada: sem nova tentativa e sem aviso
    const n = (tries[r.platform] || 0) + 1; tries[r.platform] = n;
    if (r.ok) return { ...r, code: null, hint: null, retry_at: null, tries: n };
    const c = E.classify(r.error, { code: r.code, tries: n });
    return { ...r, code: c.code, hint: E.sentence(c, n), retry_at: c.retryAt ? c.retryAt.toISOString() : null, action: !c.retryAt, tries: n };
  });
  const real = out.filter((r) => !r.simulated);
  const state = finalState(real);
  const retryAt = E.nextRetry(out);
  const firstFail = out.find((r) => !r.ok && !r.skipped);
  const error = state === 'erro' ? ([firstFail?.hint, firstFail?.error && `(${firstFail.error})`].filter(Boolean).join(' ') || 'O envio falhou.').slice(0, 600) : null;
  const { rows: [saved] } = await db.query(
    "UPDATE episode_publications SET status = $2, results = $3, retry_at = $4, error = $5, options = options || $6, updated_at = now() WHERE id = $1 RETURNING *",
    [pub.id, state, JSON.stringify(out), retryAt, error, JSON.stringify({ tries })]);
  await finishAttempt(attempt, out);
  await settle(saved, ['atencao']); // a conferência de antes do horário deixou de valer: agora vale o que aconteceu no envio
  const failed = out.filter((r) => inAttempt.includes(r.platform) && !r.ok && !r.skipped);
  if (failed.length) console.warn(`[publicação ${pub.id}] ${failed.map((r) => `${r.platform}: ${r.code}${r.retry_at ? ` → nova tentativa ${r.retry_at}` : ' → precisa de ação'} (${String(r.error).slice(0, 160)})`).join(' | ')}`);
  // fila do YouTube: a vaga sai na hora exata e quem chega 30 s depois perde; além da rotina (a cada 30 s), um despertador neste processo
  const ytIn = failed.filter((r) => r.code === 'youtube_fila' && r.retry_at).map((r) => Date.parse(r.retry_at) - Date.now()).filter((ms) => ms > 0 && ms < 20 * 60_000);
  if (ytIn.length) setTimeout(() => retryDue().catch((err) => console.error('[fila do YouTube]', err.message)), Math.min(...ytIn)).unref();
  await tell(saved, out, failed, { inAttempt, auto: attempt?.trigger === 'automatico' });
  return saved;
}

const MEDIA_LABEL = { video: 'Vídeo', imagem: 'Post', carrossel: 'Carrossel', story: 'Story' };

function finalState(results) {
  const real = results.filter((r) => !r.skipped);
  if (!real.length) return 'erro';
  if (real.every((r) => r.ok)) return 'publicado';
  return real.some((r) => r.ok) ? 'parcial' : 'erro';
}

// ---------------------------------------------------------------- avisos
// A regra do sino: aviso só quando uma pessoa precisa agir, uma vez por publicação, e ele sai do sino sozinho quando deixa de valer.
// - "Precisa de ação" (falha que não se resolve sozinha): quem pediu e a gestão, um aviso por publicação que junta as redes com problema.
//   Some quando nenhuma rede precisa mais de ação (reenviou, postou por fora, saiu) e volta a avisar se o problema voltar.
// - Nova tentativa automática: sem aviso (é o sistema trabalhando); a publicação e o cartão do corte mostram "Nova tentativa em …".
// - Saiu: aviso na tela para quem pediu (se estiver com o painel aberto); a agenda e a publicação mostram "No ar".
// A linha do tempo do episódio continua ganhando o que mudou.
const settle = (pub, topics) => require('./notify').clearTopics({ entity: { type: 'publication', id: pub.id }, topics }).catch((err) => console.error('Aviso de publicação:', err.message));
async function tell(pub, results, failed, { inAttempt = pub.platforms, auto = false } = {}) {
  const ok = results.filter((r) => r.ok && !r.simulated);
  const newlyOk = ok.filter((r) => inAttempt.includes(r.platform));
  const waiting = results.filter((r) => !r.ok && r.retry_at);
  const action = failed.filter((r) => r.action);
  if (ok.length && !waiting.length) { if (newlyOk.length) await afterPublished(pub, results); } else if (newlyOk.length) await addEvent(pub.episode_id, pub.created_by, `Publicado em ${names(newlyOk.map((r) => r.platform))}: ${pub.title}`);
  if (waiting.length && failed.some((r) => r.retry_at) && !auto) {
    await addEvent(pub.episode_id, pub.created_by, `Falha passageira em ${names(waiting.map((r) => r.platform))}: nova tentativa automática às ${E.hhmm(new Date(pub.retry_at))}.`);
  }
  for (const r of action) await addEvent(pub.episode_id, pub.created_by, `Falha ao publicar em ${labelOf(r.platform)}: ${r.hint}`);
  const open = results.filter((r) => !r.ok && !r.skipped && r.action);
  if (action.length) {
    await alertTeam(pub, { title: `Precisa de ação: ${pub.title}`, body: open.map((r) => `${labelOf(r.platform)}: ${r.hint}`).join(' · '), dedupe: `pub-${pub.id}-acao`, topic: 'acao' });
  } else if (!open.length) await settle(pub, ['acao']);
}

// Saiu em todas as redes que restavam: guarda o link do YouTube no episódio (só se estiver vazio) e avisa quem pediu, na tela.
async function afterPublished(pub, results = pub.results || []) {
  const okList = results.filter((r) => r.ok).map((r) => r.platform);
  if (!pub.clip_id && pub.media === 'video') {
    const yt = results.find((r) => r.platform === 'youtube' && r.ok && /^https?:\/\//.test(r.url || ''));
    if (yt) await db.query("UPDATE episodes SET youtube_url = $2, updated_at = now() WHERE id = $1 AND coalesce(youtube_url, '') = ''", [pub.episode_id, yt.url]);
  }
  await addEvent(pub.episode_id, pub.created_by, `Publicado: ${pub.title}`);
  await require('./notify').toast([pub.created_by], {
    title: `Publicado: ${pub.title}`, body: `${names(okList)}${pub.attempts > 1 ? ` (depois de ${pub.attempts} tentativas)` : ''}`, url: `/social/publicacoes/${pub.id}`,
    group: 'publicados', groupTitle: '{n} posts publicados', groupUrl: '/conteudo?vista=agenda',
  });
}

// Precisa de ação / atenção antes de publicar: quem pediu e a gestão (que cuida das contas e do provedor). Um aviso por publicação e
// assunto (dedupe + merge 'reopen'): atualiza no lugar e só avisa de novo se a pessoa já tinha lido ou o problema tinha passado.
async function alertTeam(pub, { title, body, dedupe, topic }) {
  const { rows } = await db.query("SELECT id FROM users WHERE active AND role IN ('superadmin','gestao')");
  await require('./notify').notify({
    type: 'rotina', users: [pub.created_by, ...rows.map((r) => r.id)], title, body, url: `/social/publicacoes/${pub.id}`,
    entity: { type: 'publication', id: pub.id }, dedupe, topic, merge: 'reopen',
  }).catch((err) => console.error('Aviso de publicação:', err.message));
}

// ---------------------------------------------------------------- andamento
// Atualiza o andamento de um envio que está no provedor (o mesmo pelo qual saiu; cada provedor, se foram vários).
async function refresh(pubId) {
  const { rows: [pub] } = await db.query('SELECT * FROM episode_publications WHERE id = $1', [pubId]);
  if (!pub || pub.status !== 'enviando' || !(pub.request_id || pub.job_id)) return pub || null;
  const parts = pub.options?.parts?.length ? pub.options.parts : [{ provider: pub.provider, request_id: pub.request_id, job_id: pub.job_id, platforms: pub.platforms }];
  try {
    const sts = [];
    for (const part of parts) sts.push({ part, st: await social.get(part.provider).status({ request_id: part.request_id, job_id: part.job_id }) });
    await stallCheck(pub, sts);
    const sendErrors = pub.options?.send_errors || [];
    const kept = pub.options?.kept_results || []; // o que já tinha saído antes de um reenvio parcial
    const errNets = new Set(sendErrors.map((e) => e.platform));
    let results = [
      ...kept,
      ...sts.flatMap(({ part, st }) => (st.results || []).filter((r) => !errNets.has(r.platform)).map((r) => ({ ...r, provider: part.provider, ref: part.request_id || null }))),
      ...sendErrors.map((e) => ({ platform: e.platform, ok: false, skipped: false, status: 'failed', url: null, error: e.error, code: e.code || null, provider: e.provider })),
      ...(pub.results || []).filter((r) => r.simulated),
    ];
    if (!results.length) results = pub.results || [];
    let state;
    const states = sts.map(({ st }) => st.state);
    if (states.includes('enviando')) state = 'enviando';
    else state = finalState(results.filter((r) => !r.simulated));
    if (state === 'enviando') {
      const { rows: [saved] } = await db.query('UPDATE episode_publications SET results = $2, updated_at = now() WHERE id = $1 RETURNING *', [pub.id, JSON.stringify(results)]);
      return saved;
    }
    // provedor que não achou o post (404) e não trouxe resultado por rede: as redes dele ficam com o motivo
    for (const { part, st } of sts) {
      if (st.state !== 'erro' || (st.results || []).length) continue;
      for (const p of part.platforms) {
        const row = results.find((r) => r.platform === p);
        if (!row) results.push({ platform: p, ok: false, skipped: false, status: 'failed', url: null, error: st.error || 'O envio falhou.', provider: part.provider });
        else if (!row.ok && !row.error) Object.assign(row, { status: 'failed', error: st.error || 'O envio falhou.' });
      }
    }
    const attempt = await openAttempt(pub.id);
    const final = await finalize(pub, results, attempt);
    if (results.some((r) => !r.ok && /download|fetch|media|video/i.test(String(r.error || '')))) await forgetHostedOf(pub);
    return final;
  } catch (err) {
    console.error(`[publicação ${pub.id}] não consegui consultar o status:`, err.message);
    // vai para o fim da fila da rotina (ela consulta quem está há mais tempo sem consulta): uma que sempre falha não toma a vez das outras
    await db.query('UPDATE episode_publications SET updated_at = now() WHERE id = $1', [pub.id]).catch(() => {});
    return pub;
  }
}

// Envio parado na Outstand: o normal é sair em segundos (alguns minutos, se ela ajusta o vídeo). Passado STALL_MS da tentativa com
// alguma rede ainda "pendente", cancela o post lá (para não sair depois, duplicado) e essas redes viram falha passageira: a próxima
// tentativa cria um post novo, com o mesmo vídeo (ajustar o vídeo é cobrado e só vale se a gestão ligou). Se o cancelamento falhar,
// segue esperando.
const STALL_MS = Number(process.env.PUBLISH_STALL_MIN || 30) * 60_000;
async function stallCheck(pub, sts) {
  const stuck = sts.filter(({ part, st }) => part.provider === 'outstand' && part.request_id && st.state === 'enviando');
  if (!stuck.length) return [];
  const attempt = await openAttempt(pub.id);
  const since = Date.parse(attempt?.started_at || pub.created_at);
  if (!Number.isFinite(since) || Date.now() - since < STALL_MS) return [];
  const done = [];
  for (const x of stuck) {
    try { await social.get('outstand').cancel(x.part.request_id); } catch (err) { console.warn(`[publicação ${pub.id}] envio parado na Outstand, não consegui cancelar ${x.part.request_id}: ${err.message}`); continue; }
    const results = (x.st.results || []).map((r) => (r.status === 'processing' ? { ...r, ok: false, status: 'failed', error: 'A Outstand não andou com o envio por mais de 30 minutos: cancelamos lá.', code: 'travado' } : r));
    x.st = { state: finalState(results), results, error: null };
    done.push(x.part);
    console.warn(`[publicação ${pub.id}] envio parado na Outstand desde ${new Date(since).toISOString()}: cancelado (${x.part.request_id})`);
  }
  return done;
}

// Se a rede não conseguiu baixar a cópia hospedada na Outstand, a próxima tentativa sobe o arquivo de novo.
async function forgetHostedOf(pub) {
  const keys = [];
  if (pub.clip_id) { const { rows: [c] } = await db.query('SELECT storage_key FROM episode_clips WHERE id = $1', [pub.clip_id]); if (c) keys.push(c.storage_key); }
  if (keys.length) await ost.forgetHosted(keys).catch(() => {});
}

// ---------------------------------------------------------------- rotina (a cada 30 s, uma réplica por vez)
// Envia o que está agendado e vencido; faz as novas tentativas marcadas; atualiza o que está em andamento; retoma envio interrompido;
// encerra o que ficou sem resposta; e confere antes o material dos agendados das próximas horas (avisa cedo se o arquivo estiver ruim).
// A reserva é atômica (com SKIP LOCKED): o mesmo agendamento ou nova tentativa nunca sai duas vezes.
async function tick() {
  const { HOLD_SQL } = require('./contentReview'); // mandado para revisão depois de agendado: espera alguém marcar como revisado
  await social.syncLive(); // o worker também respeita a chave de Integrações
  const { rows: due } = await db.query(
    `UPDATE episode_publications SET status = 'enviando', updated_at = now()
      WHERE id IN (SELECT id FROM episode_publications p WHERE status = 'agendado' AND scheduled_at <= now() AND NOT ${HOLD_SQL} ORDER BY scheduled_at LIMIT 10 FOR UPDATE SKIP LOCKED)
      RETURNING id`);
  for (const p of due) await dispatch(p.id, { trigger: 'agendado' });
  await retryDue();
  // em rodízio: primeiro quem está há mais tempo sem consulta (cada consulta mexe em updated_at). Por id, com mais de 20 em andamento
  // (o X ficava 24 h esperando saldo na Zernio), os mais novos nunca eram consultados e, depois de 2 dias, viravam "sem resposta".
  const { rows: running } = await db.query("SELECT id FROM episode_publications WHERE status = 'enviando' AND (request_id IS NOT NULL OR job_id IS NOT NULL) AND updated_at < now() - interval '10 seconds' ORDER BY updated_at, id LIMIT 20");
  for (const p of running) await refresh(p.id);
  await recoverInterrupted();
  await giveUpSilent();
  await precheckScheduled();
  await fillLinks();
  await resumeAfterOutage();
}

// O link de algumas redes (o TikTok, por exemplo) chega depois que o post já saiu: nas 6 h seguintes, confere de novo a cada 10 min
// as redes no ar sem link (rascunho do TikTok não tem link até alguém publicar no app).
async function fillLinks() {
  const { rows } = await db.query(
    `SELECT * FROM episode_publications WHERE status IN ('publicado','parcial') AND updated_at > now() - interval '6 hours'
        AND jsonb_path_exists(results, '$[*] ? (@.ok == true && @.url == null && @.ref != null && !(@.draft == true))')
        AND coalesce((options->>'links_at')::timestamptz, 'epoch') < now() - interval '10 minutes'
      ORDER BY id LIMIT 3`);
  for (const pub of rows) {
    const results = pub.results.map((r) => ({ ...r }));
    for (const ref of [...new Set(results.filter((r) => r.ok && !r.url && r.ref && !r.draft).map((r) => `${r.provider}|${r.ref}`))]) {
      const [provider, id] = ref.split('|');
      try {
        const st = await social.get(provider).status({ request_id: id });
        for (const r of results) if (r.ok && !r.url && r.ref === id) r.url = (st.results || []).find((x) => x.platform === r.platform && x.url)?.url || null;
      } catch (err) { console.warn(`[publicação ${pub.id}] link ainda não veio: ${err.message}`); }
    }
    await db.query('UPDATE episode_publications SET results = $2, options = options || $3 WHERE id = $1', [pub.id, JSON.stringify(results), JSON.stringify({ links_at: new Date().toISOString() })]);
  }
  return rows.length;
}

// ---------------------------------------------------------------- o provedor voltou
// Assinatura vencida, chave trocada ou a lista de contas que não veio (402/401/403, e "sem conta" no mesmo período) param o envio e
// pedem ação, porque reenviar igual não resolve. Quando o provedor da rede volta a responder com a conta dela, o que falhou só por
// isso nos últimos 3 dias volta para a fila sozinho, de 20 em 20 minutos (sem cair em cima do que já está agendado), e a gestão é
// avisada uma vez. Cada publicação volta no máximo 2 vezes: se cair de novo, fica para a equipe.
const RESUME_CODES = ['provedor_chave', 'sem_conta'];
const RESUME_GAP = 20 * 60_000;
let resumeCheckedAt = 0;
async function resumeAfterOutage({ now = Date.now(), force = false } = {}) {
  if (!force && now - resumeCheckedAt < 2 * 60_000) return [];
  resumeCheckedAt = now;
  const { rows } = await db.query(
    `SELECT p.*, coalesce(c.project_id, e.project_id, p.project_id) AS project_id FROM episode_publications p
       LEFT JOIN episode_clips c ON c.id = p.clip_id LEFT JOIN episodes e ON e.id = p.episode_id
      WHERE p.status IN ('erro','parcial') AND p.updated_at > now() - interval '3 days'
        AND coalesce((p.options->>'resumed')::int, 0) < 2
        AND jsonb_path_exists(p.results, '$[*] ? (@.ok == false && (@.code == "provedor_chave" || @.code == "sem_conta") && !exists(@.retry_at ? (@ != null)))')
      ORDER BY coalesce(p.scheduled_at, p.created_at), p.id LIMIT 40`);
  if (!rows.length) return [];
  const map = await social.routeMap();
  const health = new Map(); // "provedor|projeto" -> contas por rede, ou null se o provedor ainda não responde
  const accountsOf = async (providerId, projectId) => {
    const k = `${providerId}|${projectId}`;
    if (!health.has(k)) {
      let nets = null;
      try {
        const pv = social.get(providerId);
        if (pv.live()) { const r = await pv.connected({ ...social.profileFor(projectId), fresh: true }); nets = r && r.ok ? r.platforms || {} : null; }
      } catch { nets = null; }
      health.set(k, nets);
    }
    return health.get(k);
  };
  const { rows: busy } = await db.query("SELECT coalesce(CASE WHEN status = 'agendado' THEN scheduled_at END, retry_at) AS at FROM episode_publications WHERE (status = 'agendado' AND scheduled_at > now()) OR (status IN ('erro','parcial') AND retry_at > now())");
  const taken = busy.map((b) => new Date(b.at).getTime());
  let slot = now + 2 * 60_000;
  const nextSlot = () => { while (taken.some((t) => Math.abs(t - slot) < RESUME_GAP)) slot += 5 * 60_000; const at = slot; taken.push(at); slot += RESUME_GAP; return at; };
  const when = (iso) => require('../utils/format').formatSoon(iso);
  const back = [];
  for (const pub of rows) {
    // rede por rede: outra rede do mesmo post com nova tentativa marcada (ex.: TikTok na cota) não segura esta
    const nets = (pub.results || []).filter((r) => !r.ok && !r.skipped && RESUME_CODES.includes(r.code) && !r.retry_at).map((r) => r.platform);
    let ready = nets.length > 0;
    for (const net of nets) {
      const acc = (await accountsOf(map[net], pub.project_id))?.[net];
      if (!acc || acc.reauth) { ready = false; break; }
    }
    if (!ready) continue;
    const at = new Date(nextSlot()).toISOString();
    const tries = { ...(pub.options?.tries || {}) }; for (const n of nets) tries[n] = 0;
    const results = pub.results.map((r) => (nets.includes(r.platform) && !r.ok ? { ...r, retry_at: at, action: false, hint: `O provedor voltou: sai de novo ${when(at)}.` } : r));
    const first = pub.retry_at && Date.parse(pub.retry_at) < Date.parse(at) ? new Date(pub.retry_at).toISOString() : at; // a vez do post é a mais cedo
    const { rowCount } = await db.query("UPDATE episode_publications SET results = $2, retry_at = $3, error = NULL, options = options || $4, updated_at = now() WHERE id = $1 AND status IN ('erro','parcial') AND retry_at IS NOT DISTINCT FROM $5",
      [pub.id, JSON.stringify(results), first, JSON.stringify({ tries, resumed: (Number(pub.options?.resumed) || 0) + 1 }), pub.retry_at]);
    if (!rowCount) continue;
    await addEvent(pub.episode_id, null, `O provedor voltou: ${pub.title} sai de novo ${when(at)}.`);
    back.push({ id: pub.id, at, nets });
  }
  if (back.length) {
    console.warn(`[publicações] o provedor voltou: ${back.length} de volta à fila (${back.map((b) => `#${b.id} ${b.nets.join('/')}`).join(', ')})`);
    const { rows: who } = await db.query("SELECT id FROM users WHERE active AND role IN ('superadmin','gestao')");
    await require('./notify').notify({
      type: 'rotina', users: who.map((r) => r.id), title: 'O provedor voltou: posts de volta à fila',
      body: `${back.length === 1 ? '1 post que tinha falhado volta' : `${back.length} posts que tinham falhado voltam`} sozinho${back.length === 1 ? '' : 's'}, de 20 em 20 minutos a partir de ${when(back[0].at)}. Em Conteúdo, o filtro "Falha ao publicar" mostra cada um.`,
      url: `/social/publicacoes/${back[0].id}`, entity: { type: 'publication', id: back[0].id }, dedupe: `retomada-${new Date(now).toISOString().slice(0, 13)}`,
    }).catch((err) => console.error('Aviso de retomada:', err.message));
  }
  return back;
}

// Novas tentativas marcadas que venceram: reenvia só as redes cuja hora chegou (as outras seguem esperando a delas).
async function retryDue({ limit = 3 } = {}) {
  const { rows } = await db.query(
    `WITH picked AS (SELECT id, status FROM episode_publications p WHERE status IN ('erro','parcial') AND retry_at <= now() AND NOT ${require('./contentReview').HOLD_SQL} ORDER BY retry_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     UPDATE episode_publications p SET status = 'enviando', retry_at = NULL, updated_at = now() FROM picked WHERE p.id = picked.id RETURNING p.*, picked.status AS prev_status`, [limit]);
  const out = [];
  for (const pub of rows) {
    const results = pub.results || [];
    const now = Date.now();
    const dueNets = results.filter((r) => !r.ok && r.retry_at && Date.parse(r.retry_at) <= now).map((r) => r.platform);
    if (!dueNets.length) { // nada venceu de fato (horário mudou): devolve como estava
      await db.query('UPDATE episode_publications SET status = $2, retry_at = $3 WHERE id = $1', [pub.id, pub.prev_status, E.nextRetry(results)]);
      continue;
    }
    const keep = results.filter((r) => !dueNets.includes(r.platform));
    out.push(await dispatch(pub.id, { only: dueNets, keep, trigger: 'automatico' }));
  }
  return out;
}

// Envio interrompido (o processo reiniciou no meio da preparação): a tentativa aberta há mais de 20 min sem post no provedor vira
// falha passageira e volta em 1 minuto.
async function recoverInterrupted() {
  const { rows } = await db.query(
    `SELECT p.*, a.id AS a_id FROM episode_publications p
       LEFT JOIN LATERAL (SELECT * FROM publication_attempts WHERE publication_id = p.id ORDER BY id DESC LIMIT 1) a ON true
      WHERE p.status = 'enviando' AND p.request_id IS NULL AND p.job_id IS NULL
        AND (a.id IS NULL OR a.finished_at IS NULL) AND coalesce(a.started_at, p.updated_at) < now() - interval '20 minutes'
      ORDER BY p.id LIMIT 5`);
  for (const pub of rows) {
    const attempt = pub.a_id ? (await db.query('SELECT * FROM publication_attempts WHERE id = $1', [pub.a_id])).rows[0] : null;
    const nets = attempt ? attempt.platforms : pub.platforms;
    const kept = (pub.options?.kept_results || []).filter((r) => !nets.includes(r.platform));
    const results = [...kept, ...nets.map((p) => ({ platform: p, ok: false, skipped: false, status: 'failed', url: null, error: 'O envio foi interrompido antes de chegar às redes.', code: 'interrompido', provider: pub.options?.routes?.[p] || pub.provider }))];
    console.warn(`[publicação ${pub.id}] envio interrompido: volta para nova tentativa`);
    await finalize(pub, results, attempt);
  }
}

// Envio que não fechou em 2 dias: antes de desistir, pergunta ao provedor mais uma vez (o post pode ter saído sem que a rotina tenha
// consultado). As redes que ele ainda não fechou ficam com o motivo e pedem ação (não reenvia às cegas: pode estar no ar).
const NOT_CONFIRMED = 'Depois de 2 dias, o provedor ainda não confirmou este post.';
async function giveUpSilent() {
  const { rows } = await db.query(
    `SELECT p.id FROM episode_publications p
      WHERE p.status = 'enviando' AND (p.request_id IS NOT NULL OR p.job_id IS NOT NULL)
        AND (SELECT max(started_at) FROM publication_attempts a WHERE a.publication_id = p.id) < now() - interval '48 hours'
      LIMIT 5`);
  for (const { id } of rows) {
    const pub = await refresh(id);
    if (!pub || pub.status !== 'enviando') continue; // o provedor respondeu: refresh já gravou o que saiu e o que falhou
    const results = (pub.results || []).map((r) => (r.ok || r.status === 'failed' ? r : { ...r, ok: false, status: 'failed', error: NOT_CONFIRMED, code: 'sem_resposta' }));
    await finalize(pub, results, await openAttempt(pub.id));
  }
}

// Agendados das próximas 3 h: confere (e hospeda, na Outstand) o material uma vez por hora, um por volta. Se o arquivo estiver ruim,
// avisa já, e não só na hora de publicar.
async function precheckScheduled() {
  const { rows: [pub] } = await db.query(
    `SELECT * FROM episode_publications WHERE status = 'agendado' AND scheduled_at <= now() + interval '3 hours'
        AND coalesce((options->'precheck'->>'at')::timestamptz, 'epoch') < now() - interval '1 hour'
      ORDER BY scheduled_at LIMIT 1`);
  if (!pub) return null;
  const precheck = { at: new Date().toISOString(), ok: true };
  try {
    const target = await socialVersion(await targetOf(pub)); // corte pesado: pede a versão para as redes já aqui, horas antes
    const groups = await social.plan(pub.platforms);
    if (groups.some((g) => g.provider.live())) await prepareMedia(pub, target, groups);
  } catch (err) {
    if (err.code === 'em_preparo') { // a versão para as redes está sendo feita: não é problema, só confere de novo na próxima hora
      await db.query("UPDATE episode_publications SET options = options || $2 WHERE id = $1", [pub.id, JSON.stringify({ precheck: { ...precheck, waiting: true } })]);
      return precheck;
    }
    Object.assign(precheck, { ok: false, error: String(err.message).slice(0, 300), code: err.code || null });
    const c = E.classify(err.message, { code: err.code });
    console.warn(`[publicação ${pub.id}] conferência antes do horário: ${err.message}`);
    await alertTeam(pub, { title: `Atenção antes de publicar: ${pub.title}`, body: `Agendado para ${E.hhmm(new Date(pub.scheduled_at))}. ${c.hint}. Conferimos de novo a cada hora${c.terminal ? '' : '; se continuar, envie o arquivo de novo'}.`, dedupe: `pub-${pub.id}-confere`, topic: 'atencao' });
  }
  await db.query("UPDATE episode_publications SET options = options || $2 WHERE id = $1", [pub.id, JSON.stringify({ precheck })]);
  if (precheck.ok) await settle(pub, ['atencao']); // conferiu de novo e está tudo certo: o aviso de antes sai do sino
  return precheck;
}

// "Mandar de novo" (pedido por alguém): reenvia as redes que falharam (numa publicação parcial, as que saíram ficam como estão), já,
// e zera a contagem de tentativas delas.
async function retry(pubId) {
  const { rows: [cur] } = await db.query("SELECT * FROM episode_publications WHERE id = $1 AND status IN ('parcial','erro')", [pubId]);
  if (!cur) return null;
  const results = cur.results || [];
  const failed = results.filter((r) => !r.ok && !r.skipped).map((r) => r.platform);
  const targets = [...new Set([...failed, ...cur.platforms.filter((p) => !results.some((r) => r.platform === p))])];
  if (!targets.length) return null;
  return sendAgain(cur, targets, {}, ['parcial', 'erro']);
}

// Reenvia só as redes escolhidas (as que falharam ou que ainda não receberam o post), com o texto e o collab editados.
// O texto novo vale só para essas redes (options.texts): o que já saiu continua como saiu. Rede que já está no ar não entra (duplicaria).
// changes: { platforms, title, description, instagram } (instagram: undefined = manter). Devolve { error } ou a publicação.
const RESEND_FROM = ['parcial', 'erro', 'publicado', 'simulado'];
async function resend(pubId, { platforms = [], title, description, instagram } = {}) {
  const { rows: [cur] } = await db.query('SELECT * FROM episode_publications WHERE id = $1', [pubId]);
  if (!cur) return { error: 'Publicação não encontrada.' };
  if (!RESEND_FROM.includes(cur.status)) return { error: cur.status === 'enviando' ? 'Esta publicação ainda está sendo enviada: espere terminar.' : 'Esta publicação ainda não saiu: edite o texto e o horário no próprio agendamento.' };
  const live = new Set((cur.results || []).filter((r) => r.ok && !r.simulated).map((r) => r.platform));
  const targets = [...new Set(platforms)].filter((p) => !live.has(p));
  if (!targets.length) return { error: 'Escolha pelo menos uma rede que ainda não está no ar.' };
  // a mesma conferência de quando se publica, só para as redes que vão agora
  const nt = String(title ?? cur.title); const nd = String(description ?? cur.description ?? '');
  let target;
  try { target = await targetOf(cur); } catch (err) { return { error: err.message }; }
  const check = target.kind === 'photo'
    ? up.validatePhotos({ media: cur.media, platforms: targets, title: nt, description: nd, scheduledAt: null, count: target.covers.length })
    : up.validate({ kind: target.kind, platforms: targets, title: nt, description: nd, scheduledAt: null });
  if (target.kind === 'clip') check.issues.push(...L.checkClipDuration(targets, target.durationMs, (p) => (isWide(target) ? labelOf(p) : up.PLATFORMS[p]?.clipLabel || labelOf(p)), { wide: isWide(target) }).issues);
  if (check.issues.length) return { error: check.issues[0] };
  const sw = require('./networkSwitch');
  const offNow = (await sw.offOf(projectOf(target))).filter((p) => targets.includes(p));
  if (offNow.length) return { error: sw.refusal(offNow) };
  const texts = { ...(cur.options?.texts || {}) };
  const t = String(title ?? '').trim(); const d = String(description ?? '').replace(/\r/g, '').trim();
  for (const p of targets) {
    if (title === undefined && description === undefined) continue;
    if (t === cur.title && d === (cur.description || '')) delete texts[p]; else texts[p] = { title: t || cur.title, description: d };
  }
  const extra = { texts };
  if (instagram !== undefined && targets.includes('instagram')) extra.instagram = instagram;
  return sendAgain(cur, targets, extra, RESEND_FROM);
}

async function sendAgain(cur, targets, extra, from) {
  const tries = { ...(cur.options?.tries || {}) }; for (const p of targets) tries[p] = 0;
  const platforms = [...cur.platforms, ...targets.filter((p) => !cur.platforms.includes(p))];
  const { rows: [claimed] } = await db.query(
    `UPDATE episode_publications SET status = 'enviando', error = NULL, retry_at = NULL, platforms = $4,
            options = (options - 'parts' - 'send_errors' - 'provider_warnings' - 'kept_results') || $2, updated_at = now()
      WHERE id = $1 AND status = ANY($3) RETURNING *`,
    [cur.id, JSON.stringify({ tries, ...extra }), from, platforms]);
  if (!claimed) return null;
  await settle(claimed, ['acao']); // alguém agiu (reenviou): o "Precisa de ação" sai do sino; se falhar de novo, volta a avisar
  const keep = (cur.results || []).filter((r) => !targets.includes(r.platform));
  return dispatchSoon(claimed.id, { only: keep.length ? targets : null, keep, trigger: 'manual' });
}

// Parar as novas tentativas automáticas (a equipe resolve por fora ou desiste): a publicação fica como está, com o motivo.
// ---------------------------------------------------------------- postado por fora
// Quando o sistema falhou (ou nem foi usado), alguém posta pelo app da rede e registra aqui o link: a rede passa a contar como
// no ar (results com manual: true), e o resto do sistema (Conteúdo, portal do convidado, collab) enxerga como qualquer post.
const NET_BY_HOST = [[/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)tiktok\.com$/, 'tiktok'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(facebook\.com|fb\.watch)$/, 'facebook'], [/(^|\.)linkedin\.com$/, 'linkedin'], [/(^|\.)threads\.(net|com)$/, 'threads'], [/(^|\.)(x\.com|twitter\.com)$/, 'x']];
function networkOf(url) {
  try {
    const u = new URL(String(url || '').trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    return (NET_BY_HOST.find(([re]) => re.test(u.hostname.toLowerCase())) || [])[1] || null;
  } catch { return null; }
}
// Links colados (um por linha ou separados por espaço) -> { links: [{ platform, url }] } ou { error }.
function parseLinks(raw) {
  const parts = String(raw || '').split(/\s+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { error: 'Cole o link do post (um por rede).' };
  const links = [];
  for (const url of parts) {
    const platform = networkOf(url);
    if (!platform) return { error: `Não reconheci a rede deste link: ${url.slice(0, 80)}. Use o link do post no Instagram, TikTok, YouTube, Facebook, LinkedIn, Threads ou X.` };
    if (links.some((l) => l.platform === platform)) return { error: `Mais de um link do ${labelOf(platform)}. Registre um post por rede.` };
    links.push({ platform, url: url.slice(0, 500) });
  }
  return { links };
}
const manualResult = (platform, url, user, at = new Date()) => ({ platform, ok: true, url, manual: true, provider: 'manual', manual_by: user?.name || null, manual_at: at.toISOString() });

// Uma rede de uma publicação que falhou (ou que não foi incluída) foi postada por fora.
async function markManual(pubId, { platform, url, user }) {
  const { rows: [pub] } = await db.query('SELECT * FROM episode_publications WHERE id = $1', [pubId]);
  if (!pub) return { error: 'Publicação não encontrada.' };
  if (!['erro', 'parcial', 'publicado', 'simulado'].includes(pub.status)) return { error: 'Espere o envio terminar (ou cancele o agendamento) antes de registrar um post feito por fora.' };
  if (!up.PLATFORMS[platform]) return { error: 'Escolha a rede.' };
  if (networkOf(url) !== platform) return { error: `Cole o link do post no ${labelOf(platform)}.` };
  const results = [...(pub.results || []).filter((r) => r.platform !== platform), manualResult(platform, String(url).trim().slice(0, 500), user)];
  const platforms = pub.platforms.includes(platform) ? pub.platforms : [...pub.platforms, platform];
  const state = pub.status === 'simulado' ? 'simulado' : finalState(results);
  const { rows: [saved] } = await db.query(
    'UPDATE episode_publications SET status = $2, results = $3, platforms = $4, retry_at = $5, error = CASE WHEN $2 = \'erro\' THEN error ELSE NULL END, updated_at = now() WHERE id = $1 RETURNING *',
    [pub.id, state, JSON.stringify(results), platforms, E.nextRetry(results)]);
  await addEvent(pub.episode_id, user?.id, `Postado por fora no ${labelOf(platform)}: ${pub.title}`);
  if (state === 'publicado' && pub.status !== 'publicado') await afterPublished(saved, results);
  if (!results.some((r) => !r.ok && !r.skipped && r.action)) await settle(saved, ['acao']);
  return { pub: saved };
}

// Corte postado por fora (sem passar pelo sistema): vira uma publicação "no ar" com os links, o texto do corte e o collab informado.
async function createManual({ clipId, links, collaborators = [], at = null, user }) {
  const { rows: [c] } = await db.query('SELECT * FROM episode_clips WHERE id = $1', [clipId]);
  if (!c) return { error: 'Corte não encontrado.' };
  const when = at || new Date();
  const options = { manual: true, ...(collaborators.length ? { instagram: { collaborators, tags: [] } } : {}) };
  const { rows: [pub] } = await db.query(
    `INSERT INTO episode_publications (episode_id, clip_id, platforms, title, description, status, media, results, options, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'publicado', 'video', $6, $7, $8, $9, $9) RETURNING *`,
    [c.episode_id, c.id, links.map((l) => l.platform), c.post_title || c.title, c.caption || null,
      JSON.stringify(links.map((l) => manualResult(l.platform, l.url, user, when))), JSON.stringify(options), user?.id || null, when]);
  await addEvent(c.episode_id, user?.id, `Corte postado por fora (${names(links.map((l) => l.platform))}): ${pub.title}`);
  return { pub };
}

async function stopRetries(pubId) {
  const { rows: [pub] } = await db.query('SELECT * FROM episode_publications WHERE id = $1 AND retry_at IS NOT NULL', [pubId]);
  if (!pub) return null;
  const results = (pub.results || []).map((r) => (r.retry_at ? { ...r, retry_at: null, action: true, hint: `${E.classify(r.error, { code: r.code }).hint}. Novas tentativas automáticas paradas: reenvie quando quiser.` } : r));
  const { rows: [saved] } = await db.query('UPDATE episode_publications SET retry_at = NULL, results = $2, updated_at = now() WHERE id = $1 RETURNING *', [pub.id, JSON.stringify(results)]);
  return saved;
}

async function cancel(pubId) {
  const { rows: [pub] } = await db.query("DELETE FROM episode_publications WHERE id = $1 AND status IN ('agendado','revisao','recusado') RETURNING *", [pubId]);
  if (pub) await addEvent(pub.episode_id, null, pub.status === 'agendado' ? `Agendamento cancelado: ${pub.title}` : `Pedido de publicação retirado: ${pub.title}`);
  if (pub) await settle(pub, ['acao', 'atencao']);
  return pub || null;
}

// Histórico de tentativas de uma publicação (mais recente primeiro).
const attemptsOf = (pubId, limit = 20) => db.query('SELECT * FROM publication_attempts WHERE publication_id = $1 ORDER BY id DESC LIMIT $2', [pubId, limit]).then((r) => r.rows);

// ---------------------------------------------------------------- revisão da gestão (post pedido pela produtora)
const notify = (args) => require('./notify').notify(args).catch((err) => console.error('Aviso de publicação:', err.message));
async function askReview(pub, userId) {
  const { rows: who } = await db.query("SELECT id FROM users WHERE active AND role IN ('superadmin','gestao')");
  const { rows: [u] } = userId ? await db.query('SELECT name FROM users WHERE id = $1', [userId]) : { rows: [] };
  await notify({
    type: 'tarefa', users: who.map((r) => r.id), actorId: userId, title: `Post para aprovar: ${pub.title}`,
    body: `${u ? u.name : 'Alguém da equipe'} pediu para publicar (${names(pub.platforms)})${pub.scheduled_at ? ' em ' + new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(pub.scheduled_at) : ''}.`,
    url: `/social/publicacoes/${pub.id}`, entity: { type: 'publication', id: pub.id }, dedupe: `revisao-${pub.id}-${Date.now()}`,
  });
}

// Aprovar: se o horário pedido ainda está no futuro, vira agendado; senão sai agora. A reserva é atômica (dois cliques não publicam duas vezes).
async function approve(pubId, reviewer) {
  const { HOLD_SQL } = require('./contentReview'); // o conteúdo ainda está em revisão: fica agendado e sai quando for revisado
  const { rows: [pub] } = await db.query(
    `UPDATE episode_publications p SET status = CASE WHEN scheduled_at > now() + interval '1 minute' OR ${HOLD_SQL} THEN 'agendado' ELSE 'enviando' END, scheduled_at = CASE WHEN ${HOLD_SQL} THEN coalesce(scheduled_at, now()) ELSE scheduled_at END,
            reviewed_by = $2, reviewed_at = now(), review_note = NULL, updated_at = now()
      WHERE id = $1 AND status = 'revisao' RETURNING *`, [pubId, reviewer.id]);
  if (!pub) return null;
  await addEvent(pub.episode_id, reviewer.id, `Publicação aprovada por ${reviewer.name}: ${pub.title}`);
  const final = pub.status === 'enviando' ? await dispatchSoon(pub.id, { trigger: 'aprovado' }) : pub;
  await notify({
    type: 'tarefa', users: [pub.created_by], actorId: reviewer.id, title: `Post aprovado: ${pub.title}`,
    body: final.status === 'agendado' ? 'Aprovado e agendado.' : final.status === 'simulado' ? 'Aprovado (modo de teste: nada foi enviado às redes).' : final.status === 'erro' ? `Aprovado, mas ainda não saiu: ${final.error}` : 'Aprovado e enviado às redes.',
    url: `/social/publicacoes/${pub.id}`, entity: { type: 'publication', id: pub.id }, dedupe: `aprovado-${pub.id}`,
  });
  return final;
}

async function reject(pubId, reviewer, note) {
  const { rows: [pub] } = await db.query(
    "UPDATE episode_publications SET status = 'recusado', reviewed_by = $2, reviewed_at = now(), review_note = $3, updated_at = now() WHERE id = $1 AND status = 'revisao' RETURNING *",
    [pubId, reviewer.id, note]);
  if (!pub) return null;
  await addEvent(pub.episode_id, reviewer.id, `Publicação devolvida por ${reviewer.name}: ${note}`);
  await notify({
    type: 'tarefa', users: [pub.created_by], actorId: reviewer.id, title: `Post devolvido: ${pub.title}`, body: note,
    url: `/social/publicacoes/${pub.id}`, entity: { type: 'publication', id: pub.id }, dedupe: `recusado-${pub.id}-${Date.now()}`,
  });
  return pub;
}

// Quem pediu ajusta o post devolvido e manda de novo para a revisão.
async function resubmit(pubId, user) {
  const { rows: [pub] } = await db.query("UPDATE episode_publications SET status = 'revisao', updated_at = now() WHERE id = $1 AND status = 'recusado' RETURNING *", [pubId]);
  if (pub) { await addEvent(pub.episode_id, user.id, `Publicação reenviada para revisão: ${pub.title}`); await askReview(pub, user.id); }
  return pub || null;
}

module.exports = { clipCovers, isWide, pubProject, resumeAfterOutage, stallCheck, giveUpSilent, orphanClip, networkOf, parseLinks, markManual, createManual, loadTarget, create, dispatch, refresh, tick, retry, resend, textOf, retryDue, stopRetries, recoverInterrupted, precheckScheduled, fillLinks, attemptsOf, cancel, approve, reject, resubmit, finalState, MEDIA_LABEL };
