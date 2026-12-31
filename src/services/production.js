// Linha de produção do episódio: etapas e travas, sincronia com o convidado, checklists padronizados, tarefas,
// arquivos pesados (Backblaze, envio em partes) e comentários de revisão na minutagem.
const crypto = require('crypto');
const db = require('../db/pool');
const config = require('../config');
const b2 = require('./b2');
const { can, PERMISSIONS, ROLES } = require('../permissions');
const C = require('../constants');

const MB = 1024 * 1024;

async function addEvent(episodeId, userId, type, message, client = db) {
  await client.query('INSERT INTO episode_events (episode_id, user_id, type, message) VALUES ($1,$2,$3,$4)',
    [episodeId, userId || null, type, String(message).slice(0, 1000)]);
}

// Fotografias e bastidores chegam às dezenas: o histórico ganha uma linha só ("Fotografias enviadas: 23"), somada enquanto
// a mesma pessoa continua enviando (até 30 min entre um arquivo e outro). Os demais tipos têm uma linha por arquivo.
const BATCH_EVENT = { foto: 'Fotografias enviadas', bastidor: 'Bastidores enviados' };
async function addFileEvent(f, userId) {
  const head = BATCH_EVENT[f.kind];
  if (!head) {
    await addEvent(f.episode_id, userId, 'arquivo', `Arquivo enviado: ${C.EPISODE_FILE_KINDS[f.kind]}${f.label ? ` — ${f.label}` : ''}${f.kind === 'editado' ? ` (versão ${f.version})` : ''} · ${f.filename}`);
    return;
  }
  // Vários arquivos terminam ao mesmo tempo: o lock por episódio/pessoa/tipo faz um esperar o outro, e a soma nunca se perde.
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`evento-arquivo:${f.episode_id}:${userId || ''}:${f.kind}`]);
    const { rowCount } = await client.query(
      `UPDATE episode_events SET message = $4 || ': ' || ((substring(message from '[0-9]+$'))::int + 1)::text, created_at = now()
        WHERE id = (SELECT id FROM episode_events WHERE episode_id = $1 AND user_id IS NOT DISTINCT FROM $2 AND type = 'arquivo' AND message LIKE $3
                      AND created_at > now() - interval '30 minutes' ORDER BY id DESC LIMIT 1)`,
      [f.episode_id, userId || null, `${head}: %`, head]);
    if (!rowCount) await addEvent(f.episode_id, userId, 'arquivo', `${head}: 1`, client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}

// ---------------------------------------------------------------- checklists
// Copia os modelos ativos para o episódio (uma vez). Itens avulsos têm template_id nulo.
async function ensureChecklists(episodeId) {
  const { rowCount } = await db.query('SELECT 1 FROM episode_checklist_items WHERE episode_id = $1 LIMIT 1', [episodeId]);
  if (rowCount) return false;
  await db.query(
    `INSERT INTO episode_checklist_items (episode_id, template_id, group_name, gate, required, position, text)
     SELECT $1, t.id, t.name, t.gate, t.required, t.position * 1000 + i.position, i.text
       FROM checklist_templates t JOIN checklist_template_items i ON i.template_id = t.id
      WHERE t.active ORDER BY t.position, i.position`, [episodeId]);
  return true;
}

// Itens obrigatórios ainda abertos antes de passar pela porta `gate` ('revisao' | 'finalizado').
async function openRequired(episodeId, gate) {
  const { rows } = await db.query(
    'SELECT text FROM episode_checklist_items WHERE episode_id = $1 AND gate = $2 AND required AND NOT done ORDER BY position', [episodeId, gate]);
  return rows.map((r) => r.text);
}

// ---------------------------------------------------------------- etapas
const summarize = (items, max = 3) => (items.length > max ? `${items.slice(0, max).join('; ')} e mais ${items.length - max}` : items.join('; '));

const gates = {
  async rawVideo(ep) {
    const { rowCount } = await db.query("SELECT 1 FROM episode_files WHERE episode_id = $1 AND kind = 'bruto_video' AND status = 'pronto' LIMIT 1", [ep.id]);
    return rowCount ? [] : ['ao menos um vídeo bruto enviado (aba Material)'];
  },
  async editedAndChecklist(ep) {
    const missing = [];
    const { rowCount } = await db.query("SELECT 1 FROM episode_files WHERE episode_id = $1 AND kind = 'editado' AND status = 'pronto' LIMIT 1", [ep.id]);
    if (!rowCount) missing.push('o vídeo editado enviado');
    const open = await openRequired(ep.id, 'revisao');
    if (open.length) missing.push(`checklist antes da revisão: ${summarize(open)}`);
    return missing;
  },
  async hasOpenComment(ep) {
    const { rowCount } = await db.query('SELECT 1 FROM episode_comments WHERE episode_id = $1 AND NOT resolved LIMIT 1', [ep.id]);
    return rowCount ? [] : ['ao menos um comentário em aberto explicando o ajuste'];
  },
  async finishChecklist(ep) {
    const open = await openRequired(ep.id, 'finalizado');
    return open.length ? [`checklist antes de finalizar: ${summarize(open)}`] : [];
  },
  async metadata(ep) {
    const { rows: [m] } = await db.query('SELECT * FROM episode_metadata WHERE episode_id = $1', [ep.id]);
    const L = require('./platformLimits');
    const missing = [];
    const t = L.checkYoutubeTitle(m?.yt_title); if (!t.ok) missing.push('título do YouTube válido');
    const d = L.checkYoutubeDescription(m?.yt_description); if (!d.ok) missing.push('descrição do YouTube válida');
    if (ep.format !== 'video') { // vídeo não vai ao Spotify (a tela nem mostra esses campos)
      const st = L.checkSpotifyTitle(m?.sp_title); if (!st.ok) missing.push('título do Spotify válido');
      const sd = L.checkSpotifyDescription(m?.sp_description); if (!sd.ok) missing.push('descrição do Spotify válida');
    }
    if (!String(m?.thumb_text || '').trim()) missing.push('texto da thumbnail');
    const { rows: [th] } = await db.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE approved)::int AS ok FROM episode_covers WHERE episode_id = $1 AND clip_id IS NULL AND kind = 'youtube_thumb'", [ep.id]);
    if (th.n > 0 && th.ok === 0) missing.push('thumbnail aprovada (aba Finalização)');
    return missing;
  },
  async finishAll(ep) { return [...await gates.finishChecklist(ep), ...await gates.metadata(ep)]; },
  async links(ep) {
    return [!ep.youtube_url && 'link do vídeo no YouTube', ep.format !== 'video' && !ep.spotify_url && 'link do episódio no Spotify'].filter(Boolean);
  },
};

// from -> opções. `perm` quem pode; `gate` o que precisa estar pronto; `tone` estilo do botão.
const TRANSITIONS = [
  { from: 'pre_producao', to: 'gravado', perm: 'production.manage', label: 'Marcar como gravado', tone: 'primary' },
  { from: 'gravado', to: 'disponivel_edicao', perm: 'production.manage', label: 'Liberar para edição', gate: gates.rawVideo, tone: 'primary' },
  { from: 'disponivel_edicao', to: 'em_edicao', perm: 'production.edit', label: 'Assumir a edição', tone: 'primary' },
  { from: 'em_edicao', to: 'em_revisao', perm: 'production.edit', label: 'Enviar para revisão', gate: gates.editedAndChecklist, tone: 'primary' },
  { from: 'em_edicao', to: 'disponivel_edicao', perm: 'production.edit', label: 'Devolver à fila' },
  { from: 'em_revisao', to: 'em_finalizacao', perm: 'production.review', label: 'Aprovar o vídeo', tone: 'primary' },
  { from: 'em_revisao', to: 'em_edicao', perm: 'production.review', label: 'Pedir ajustes', gate: gates.hasOpenComment },
  { from: 'em_finalizacao', to: 'pronto_publicar', perm: 'production.review', label: 'Marcar como pronto para publicar', gate: gates.finishAll, tone: 'primary' },
  { from: 'em_finalizacao', to: 'em_revisao', perm: 'production.review', label: 'Voltar para revisão' },
  { from: 'pronto_publicar', to: 'publicado', perm: 'production.review', label: 'Marcar como publicado', gate: gates.links, tone: 'primary' },
  { from: 'pronto_publicar', to: 'em_finalizacao', perm: 'production.review', label: 'Voltar para finalização' },
];

// "Já foi ao ar por fora": textos e capa feitos fora do sistema e o episódio já publicado. Pula textos, capa e checklist; só os links
// valem como prova. Fica fora de TRANSITIONS de propósito: não vira botão comum, nem arrasto do quadro, nem ação do assistente.
const OUTSIDE = { from: 'em_finalizacao', to: 'publicado', perm: 'production.review', label: 'Marcar como publicado por fora', gate: gates.links };

// Quem faz o passo, para dizer a quem não pode ("Produtora ou Gestão"). O superadmin faz tudo e não entra na frase.
const whoDoes = (perm) => (PERMISSIONS[perm] || []).filter((r) => r !== 'superadmin').map((r) => ROLES[r].label).join(' ou ');

// Botões da etapa atual para este perfil, já com as pendências de cada um.
async function availableMoves(ep, role) {
  const out = [];
  for (const t of TRANSITIONS.filter((x) => x.from === ep.status)) {
    const allowed = can(role, t.perm, typeof role === 'object' ? ep.project_id : null);
    out.push({ to: t.to, label: t.label, tone: t.tone || '', allowed, missing: allowed && t.gate ? await t.gate(ep) : [], who: allowed ? '' : whoDoes(t.perm) });
  }
  return out;
}

// Efeitos de entrar em cada etapa (dentro da transação).
const EFFECTS = {
  async disponivel_edicao(ep, user, client) { await ensureChecklists(ep.id); await addEvent(ep.id, user.id, 'checklist', 'Checklists padronizados aplicados ao episódio', client); },
  async em_edicao(ep, user, client) {
    if (ep.status === 'disponivel_edicao') {
      await client.query('UPDATE episodes SET editor_id = $2 WHERE id = $1', [ep.id, user.id]);
      // tarefas de rotina "do editor" sem ninguém passam para quem assumiu a edição
      await client.query(`UPDATE tasks t SET assignee_id = $2, updated_at = now() FROM task_routines r
                           WHERE t.routine_id = r.id AND r.assignee_mode = 'editor' AND t.episode_id = $1 AND t.assignee_id IS NULL AND t.status <> 'feito'`, [ep.id, user.id]);
      await client.query(`UPDATE content_requests q SET assignee_id = $2, updated_at = now() FROM task_routines r
                           WHERE q.routine_id = r.id AND r.assignee_mode = 'editor' AND q.episode_id = $1 AND q.assignee_id IS NULL AND q.status IN ('pedido','producao')`, [ep.id, user.id]);
    }
    await ensureChecklists(ep.id);
  },
  async em_revisao(ep, user, client) { if (ep.status === 'em_edicao') await client.query('UPDATE episodes SET review_round = review_round + 1 WHERE id = $1', [ep.id]); },
  async em_finalizacao(ep, user) {
    if (config.storageConfigured && await require('./transcriber').ready() && await require('./finalizationJob').aiReady()) {
      const { rows: [done] } = await db.query(
        `SELECT 1 FROM episode_metadata m WHERE m.episode_id = $1
            AND m.ai_file_id = (SELECT id FROM episode_files WHERE episode_id = $1 AND kind = 'editado' AND status = 'pronto' ORDER BY version DESC LIMIT 1)`, [ep.id]);
      if (done) return; // a versão aprovada já foi analisada (ex.: voltou da revisão sem mudar o vídeo); a transcrição feita no envio não conta
      await require('./jobs').enqueue('finalizacao', { episodeId: ep.id });
      await addEvent(ep.id, user.id, 'ia', 'Análise por IA na fila: transcrição, quadros, títulos e descrições');
    }
  },
  async publicado(ep, user, client) { await client.query('UPDATE episodes SET published_at = coalesce(published_at, now()) WHERE id = $1', [ep.id]); },
};

// ---------------------------------------------------------------- avisos de etapa
// Cada mudança importante avisa quem precisa agir agora (quem fez a mudança nunca é avisado). Por exemplo: liberou para edição, os
// editores recebem; enviou para revisão, quem revisa recebe; pediu ajustes, o editor do episódio recebe.
async function usersWithPerm(perm) {
  const roles = PERMISSIONS[perm] || [];
  const { rows } = await db.query('SELECT id FROM users WHERE active AND role = ANY($1)', [roles]);
  return rows.map((r) => r.id);
}
const epLabel = (ep) => (ep.number ? `EP.${String(ep.number).padStart(3, '0')}` : 'Episódio');

async function notifyStage(ep, to, user) {
  const from = ep.status; const name = user.name; const label = `${epLabel(ep)} · ${ep.title}`;
  const url = `/episodios/${ep.id}`; let users = []; let title; let body = null; let hash = '';
  if (to === 'disponivel_edicao' && from === 'gravado') {
    const pos = await require('./editOrder').positionOf(ep.id).catch(() => null); // o editor já sabe onde ele entra na ordem
    title = `Liberado para edição: ${label}`; body = `${name} liberou o material.${pos ? ` É o ${pos.rank}º na ordem de edição (${pos.air.line}).` : ''} Abra o episódio para assumir a edição.`;
    users = (await db.query("SELECT id FROM users WHERE active AND role = 'editor_video'")).rows.map((r) => r.id); // a fila é dos editores
  } else if (to === 'disponivel_edicao') { users = await usersWithPerm('production.manage'); title = `Devolvido à fila: ${label}`; body = `${name} devolveu o episódio à fila de edição.`; }
  else if (to === 'em_edicao' && from === 'disponivel_edicao') { users = await usersWithPerm('production.manage'); title = `${name} assumiu a edição: ${label}`; }
  else if (to === 'em_edicao' && from === 'em_revisao') { users = [ep.editor_id]; title = `Ajustes pedidos: ${label}`; body = 'Veja os comentários abertos e envie de novo para revisão.'; hash = '#revisao'; }
  else if (to === 'em_revisao' && from === 'em_edicao') { users = await usersWithPerm('production.review'); title = `Vídeo para revisar: ${label}`; body = `${name} enviou o vídeo editado para revisão.${(await require('./review').progressLine(ep.id).then((l) => (l ? ` ${l}` : '')).catch(() => ''))}`; hash = '#revisao'; }
  else if (to === 'em_finalizacao' && from === 'em_revisao') { users = [ep.editor_id, ...await usersWithPerm('production.manage')]; title = `Vídeo aprovado: ${label}`; body = 'Segue para a finalização (títulos, descrições e thumbnail).'; }
  else if (to === 'pronto_publicar') { users = [ep.editor_id, ...await usersWithPerm('production.manage')]; title = `Pronto para publicar: ${label}`; }
  else if (to === 'publicado') { users = [ep.editor_id, ...await usersWithPerm('production.manage')]; title = `Publicado: ${label}`; }
  else return;
  await require('./notify').notify({ type: 'episodio', users, title, body, url: `${url}${hash}`, actorId: user.id, entity: { type: 'episode', id: ep.id } });
}

// Faz a mudança de etapa. Devolve { ok } ou { error, missing }.
// `trusted`: a decisão veio de quem a equipe mandou o link de aprovação (não tem conta nem perfil); as pendências da etapa valem igual.
async function move(ep, to, user, { trusted = false, outside = false } = {}) {
  const t = (outside ? [OUTSIDE] : TRANSITIONS).find((x) => x.from === ep.status && x.to === to);
  if (!t) return { error: 'Essa mudança de etapa não é permitida a partir da etapa atual.' };
  if (!trusted && !can(user, t.perm, ep.project_id)) return { error: 'Sua função neste projeto não pode fazer essa mudança de etapa.' };
  const missing = t.gate ? await t.gate(ep) : [];
  if (missing.length) return { error: `Para "${t.label.toLowerCase()}" falta: ${missing.join(' · ')}.`, missing };
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE episodes SET status = $2, updated_at = now() WHERE id = $1', [ep.id, to]);
    // foi ao ar antes de alguém registrar aqui: vale a data de veiculação, não a de hoje
    if (outside) await client.query("UPDATE episodes SET published_at = coalesce(published_at, CASE WHEN aired_on < (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN (aired_on + time '12:00') AT TIME ZONE 'America/Sao_Paulo' END) WHERE id = $1", [ep.id]);
    if (EFFECTS[to]) await EFFECTS[to](ep, user, client);
    await addEvent(ep.id, user.id, 'etapa', `Etapa: ${C.EPISODE_STATUSES[ep.status]} → ${C.EPISODE_STATUSES[to]}${outside ? ' (feito por fora do sistema: textos, capa e checklist não foram conferidos aqui)' : ''}`, client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  // o vídeo que estava em pré-produção só agora vira um episódio gravado: tarefas de rotina, custos e link do estúdio
  if (to === 'gravado' && ep.status === 'pre_producao') await onRecorded({ ...ep, status: to }, user.id);
  try { await notifyStage(ep, to, user); } catch (err) { console.error('Avisos da etapa:', err.message); }
  try { await require('./tasks').applyRoutines(`etapa:${to}`, ep.id, user); } catch (err) { console.error('Rotinas de tarefas:', err.message); }
  if (to === 'publicado') { try { await require('./commentAutomation').onAired(ep); } catch (err) { console.error('Quem espera o link:', err.message); } }
  try { await require('./finance').onEpisodeStage(ep.id, to); } catch (err) { console.error('Financeiro (etapa):', err.message); }
  return { ok: true };
}

// ---------------------------------------------------------------- convidado <-> episódio
// As tarefas que nascem com o episódio vêm das rotinas (Gestão > Rotinas), com vencimento padrão.
async function createTasks(episodeId, user = null, requests = null) {
  return require('./tasks').applyRoutines('episodio_criado', episodeId, user, { requests });
}

// Chamado depois de qualquer mudança de etapa do convidado. Idempotente.
// O convidado é a pessoa; o episódio é o produto. Antes da gravação existe só a agenda (convidados em Agendado):
// convidado do patrocinador vira reserva dele; Agendado avisa a equipe; Gravado faz o episódio nascer (e as reservas viram vínculo).
async function syncFromGuest(guestId, userId = null) {
  const { rows: [guest] } = await db.query('SELECT * FROM guests WHERE id = $1', [guestId]);
  if (!guest) return null;
  try { await require('./reminders').syncGuest(guestId); } catch (err) { console.error('Lembretes (convidado):', err.message); }
  let { rows: [ep] } = await db.query('SELECT * FROM episodes WHERE guest_id = $1', [guestId]);
  if (!ep && guest.sponsor_id && !['perdido', 'cancelado'].includes(guest.status)) {
    await db.query("INSERT INTO sponsor_bookings (sponsor_id, guest_id, role) VALUES ($1, $2, 'exclusivo') ON CONFLICT DO NOTHING", [guest.sponsor_id, guest.id]);
  }
  if (!ep) { try { await require('./finance').syncGuest(guestId); } catch (err) { console.error('Financeiro (convidado):', err.message); } }
  if (guest.status === 'agendado' && !ep) { // agendamento concluído: avisa quem cuida do convidado e a gestão
    const when = guest.proposed_at ? fmtWhen(guest.proposed_at) : 'data a confirmar';
    await require('./notify').notify({
      type: 'agendamento', users: [guest.owner_id], broadcast: true, title: `Gravação agendada: ${guest.name}`, body: `${when} · estúdio, hosts e convidado confirmados. Já aparece na agenda.`,
      url: `/convidados/${guest.id}`, actorId: userId, entity: { type: 'guest', id: guest.id }, dedupe: `agendado-guest-${guest.id}-${guest.proposed_at ? guest.proposed_at.getTime() : 0}`,
    });
  }
  if (guest.status !== 'gravado' || ep) return ep || null;
  const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
  const recordedOn = day(guest.proposed_at && guest.proposed_at <= new Date() ? guest.proposed_at : new Date());
  ep = await createEpisode({ title: `Conversa com ${guest.name}`, guestId: guest.id, recordedOn, userId, origin: `convidado ${guest.name}` });
  return ep;
}

const fmtWhen = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(d);

// O episódio nasce gravado. Reservas de patrocinador feitas para o convidado viram vínculos do episódio; as rotinas criam as tarefas.
// Corridas (dois cliques, duas réplicas): convidado já com episódio devolve o existente; número repetido tenta o seguinte.
// requests: rotinas de pedido marcadas no formulário (Q&A, bastidores…); null = as marcadas por padrão (episódio criado pelo convidado).
// projectId: só vale para episódio sem convidado; com convidado, o episódio é do projeto dele (o vínculo vence o seletor).
// stage: 'gravado' (padrão) ou 'pre_producao' (vídeo criado à mão, antes da gravação). format: null = o padrão do projeto.
async function createEpisode({ title, guestId = null, recordedOn = null, userId = null, origin = '', sponsor = null, requests = null, projectId = null, stage = 'gravado', format = null }) {
  let ep = null;
  for (let attempt = 0; attempt < 3 && !ep; attempt += 1) {
    try {
      ({ rows: [ep] } = await db.query(
        // a numeração é por projeto (EP.012 no Pulso e V.003 no Projeto 100 convivem); o formato vem do projeto quando não é dito
        `WITH alvo AS (SELECT coalesce((SELECT project_id FROM guests WHERE id = $2), $4) AS project_id)
         INSERT INTO episodes (number, title, status, guest_id, recorded_on, aired_on, project_id, format)
         SELECT (SELECT coalesce(max(e.number), 0) + 1 FROM episodes e WHERE e.project_id = a.project_id),
                $1, $5, $2, $3, (SELECT premiere_on FROM guests WHERE id = $2), a.project_id,
                coalesce($6, (SELECT default_format FROM projects WHERE id = a.project_id))
           FROM alvo a RETURNING *`,
        [title, guestId, recordedOn, projectId || require('./projects').defaultId(), stage, format]));
    } catch (err) {
      if (err.code !== '23505') throw err;
      if (guestId && /guest/.test(err.constraint || '')) { const { rows: [existing] } = await db.query('SELECT * FROM episodes WHERE guest_id = $1', [guestId]); if (existing) return existing; }
    }
  }
  if (!ep) throw new Error('Não consegui numerar o episódio. Tente de novo.');
  if (guestId) {
    await require('./pautas').moveToEpisode(guestId, ep.id); // a pauta escrita no cadastro acompanha o episódio
    await db.query('INSERT INTO sponsor_episodes (sponsor_id, episode_id, role) SELECT sponsor_id, $2, role FROM sponsor_bookings WHERE guest_id = $1 ON CONFLICT DO NOTHING', [guestId, ep.id]);
    await db.query('DELETE FROM sponsor_bookings WHERE guest_id = $1', [guestId]);
  }
  if (sponsor) await db.query('INSERT INTO sponsor_episodes (sponsor_id, episode_id, role) VALUES ($1, $2, $3) ON CONFLICT (sponsor_id, episode_id) DO UPDATE SET role = EXCLUDED.role', [sponsor.id, ep.id, sponsor.role || 'exclusivo']);
  const { rows: [actor] } = userId ? await db.query('SELECT id, name FROM users WHERE id = $1', [userId]) : { rows: [] };
  if (stage === 'pre_producao') {
    await addEvent(ep.id, userId, 'criado', `Vídeo criado${origin ? ` a partir de ${origin}` : ''} (em pré-produção)`);
    return ep;
  }
  await addEvent(ep.id, userId, 'criado', `Episódio criado${origin ? ` a partir de ${origin}` : ''} (gravação feita)`);
  await onRecorded(ep, userId, { actor: actor || null, requests });
  return ep;
}

// O que acontece quando a conversa já foi gravada: as tarefas das rotinas, os custos automáticos e o link do estúdio.
// Vale tanto para o episódio que nasce gravado quanto para o vídeo que sai da pré-produção.
async function onRecorded(ep, userId, { actor = undefined, requests = null } = {}) {
  const who = actor !== undefined ? actor : (userId ? (await db.query('SELECT id, name FROM users WHERE id = $1', [userId])).rows[0] || null : null);
  await createTasks(ep.id, who, requests);
  try { await require('./finance').onEpisodeCreated(ep.id); } catch (err) { console.error('Financeiro (episódio):', err.message); }
  // vídeo de sessão de gravação: o link do estúdio é um só, da sessão (nasce ao encerrar)
  if (!ep.session_id) { try { await require('./studioLinks').create(ep.id, userId); await addEvent(ep.id, userId, 'arquivo', 'Link do estúdio gerado para o envio do material'); } catch (err) { console.error('Link do estúdio:', err.message); } }
}

// ---------------------------------------------------------------- arquivos (Backblaze, envio em partes)
// Tamanho de cada parte do envio (B2: mínimo 5 MB e até 10.000 partes). Parte maior rende mais por conexão (a conexão leva tempo para "esquentar" e o
// navegador só abre 6 conexões com o Backblaze, que fala HTTP/1.1): com o envio direto ligado, arquivo grande usa partes de até 64 MB (cabem nos 70 MB
// que o servidor aceita, caso a fila volte ao caminho pelo servidor) e arquivo médio é dividido em ~12 partes para manter as conexões ocupadas.
const DIRECT_PART_MAX = 64 * 1024 * 1024; const DIRECT_PARTS = 12;
const partSizeFor = (size) => {
  const base = config.uploadDirect ? Math.max(config.uploadPartBytes, Math.min(DIRECT_PART_MAX, Math.ceil(size / DIRECT_PARTS))) : config.uploadPartBytes;
  return Math.max(base, Math.ceil(size / 9000));
};

const safeName = (name) => String(name || 'arquivo').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180);

async function startUpload({ episode, kind, label, filename, contentType, size, userId, replacesId = null }) {
  const type = String(contentType || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 100) || 'application/octet-stream';
  const name = safeName(filename);
  const ext = (name.match(/\.([A-Za-z0-9]{1,6})$/)?.[1] || 'bin').toLowerCase();
  const key = await b2.keyFor('episodios', episode.id, `${kind}-${crypto.randomBytes(8).toString('hex')}.${ext}`);
  const partSize = partSizeFor(size);
  let version = 1;
  if (kind === 'editado') {
    const { rows: [v] } = await db.query("SELECT coalesce(max(version), 0) + 1 AS v FROM episode_files WHERE episode_id = $1 AND kind = 'editado'", [episode.id]);
    version = v.v;
  }
  const uploadId = await b2.createMultipart(key, type);
  const { rows: [file] } = await db.query(
    `INSERT INTO episode_files (episode_id, kind, label, filename, content_type, size_bytes, part_size, storage_key, upload_id, version, uploaded_by, replaces_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [episode.id, kind, label || null, name, type, size, partSize, key, uploadId, version, userId, replacesId]);
  return { file, partSize, totalParts: Math.max(1, Math.ceil(size / partSize)) };
}

async function receivePart(file, number, body) {
  const etag = await b2.uploadPart(file.storage_key, file.upload_id, number, body);
  await db.query(
    `INSERT INTO episode_file_parts (file_id, part_number, etag, size_bytes) VALUES ($1,$2,$3,$4)
     ON CONFLICT (file_id, part_number) DO UPDATE SET etag = EXCLUDED.etag, size_bytes = EXCLUDED.size_bytes`, [file.id, number, etag, body.length]);
  await db.query('UPDATE episode_files SET last_part_at = now() WHERE id = $1', [file.id]);
  return etag;
}

// Parte enviada direto pelo navegador ao bucket: só registra o que ele informou (o bucket confere o ETag ao fechar o arquivo).
async function registerPart(file, number, etag, size) {
  await db.query(
    `INSERT INTO episode_file_parts (file_id, part_number, etag, size_bytes) VALUES ($1,$2,$3,$4)
     ON CONFLICT (file_id, part_number) DO UPDATE SET etag = EXCLUDED.etag, size_bytes = EXCLUDED.size_bytes`, [file.id, number, etag, size]);
  await db.query('UPDATE episode_files SET last_part_at = now() WHERE id = $1', [file.id]);
}

// Confere as partes (quantidade, tamanhos, soma) e fecha o objeto no bucket.
async function finishUpload(file) {
  const { rows: parts } = await db.query('SELECT part_number, etag, size_bytes FROM episode_file_parts WHERE file_id = $1 ORDER BY part_number', [file.id]);
  const total = Math.max(1, Math.ceil(Number(file.size_bytes) / file.part_size));
  if (parts.length !== total) return { error: `Faltam partes: recebi ${parts.length} de ${total}.` };
  for (let i = 0; i < parts.length; i += 1) if (parts[i].part_number !== i + 1) return { error: `A parte ${i + 1} não chegou.` };
  const sum = parts.reduce((n, p) => n + p.size_bytes, 0);
  if (sum !== Number(file.size_bytes)) return { error: `O tamanho recebido (${sum} bytes) não bate com o do arquivo (${file.size_bytes}).` };
  await b2.completeMultipart(file.storage_key, file.upload_id, parts.map((p) => ({ number: p.part_number, etag: p.etag })));
  const { rows: [done] } = await db.query(
    "UPDATE episode_files SET status = 'pronto', upload_id = NULL, completed_at = now() WHERE id = $1 RETURNING *", [file.id]);
  await db.query('DELETE FROM episode_file_parts WHERE file_id = $1', [file.id]);
  // "Substituir": o arquivo antigo (mesmo episódio, material bruto) só sai agora que o novo chegou inteiro
  let replaced = null;
  if (done.replaces_id) {
    const { rows: [old] } = await db.query("SELECT * FROM episode_files WHERE id = $1 AND episode_id = $2 AND kind <> 'editado' AND id <> $3", [done.replaces_id, done.episode_id, done.id]);
    if (old) { await deleteFile(old); replaced = old; }
    await db.query('UPDATE episode_files SET replaces_id = NULL WHERE id = $1', [done.id]);
  }
  return { file: done, replaced };
}

// O vídeo "pilar" do episódio é horizontal. Lê o arquivo já no bucket (ffprobe por link assinado, só os cabeçalhos).
async function checkEditedVideo(file) {
  if (!config.checkVideoFormat) return { ok: true, skipped: true };
  const media = require('./media');
  if (!(await media.available())) return { ok: true, skipped: true };
  let info;
  try { info = await media.probe(await b2.presignGet(file.storage_key, { expires: 900 })); } catch { return { error: 'Não consegui ler este vídeo. Confira se o arquivo abre normalmente e envie de novo.' }; }
  if (!info.width || !info.height) return { error: 'O arquivo não tem imagem de vídeo.' };
  if (info.width <= info.height) {
    return { error: `O vídeo do episódio precisa ser horizontal (16:9). Este é ${info.height > info.width ? 'vertical' : 'quadrado'} (${info.width}×${info.height}). Cortes verticais são enviados em Conteúdo.`, width: info.width, height: info.height };
  }
  return { ok: true, width: info.width, height: info.height, fps: info.fps || null };
}

async function cancelUpload(file) {
  if (file.upload_id) await b2.abortMultipart(file.storage_key, file.upload_id).catch((err) => console.error('Falha ao cancelar envio:', err.message));
  await db.query('DELETE FROM episode_files WHERE id = $1', [file.id]);
  await require('./earlyAudio').remove(file.id); // a trilha de som que veio na frente
}

async function deleteFile(file) {
  if (file.status === 'enviando') return cancelUpload(file);
  await db.query('DELETE FROM episode_files WHERE id = $1', [file.id]);
  await b2.deleteObject(file.storage_key).catch((err) => console.error('Falha ao apagar arquivo:', err.message));
  await require('./previews').removeFor(file).catch(() => {}); // miniaturas da galeria (disco)
  return null;
}

// Envio parado: ainda "enviando", mas nenhuma parte chegou na última meia hora (a aba fechou, a internet caiu, o bucket encheu).
const STALL_MS = 30 * 60_000;
const isStalled = (f, now = Date.now()) => f.status === 'enviando' && now - new Date(f.last_part_at || f.created_at).getTime() > STALL_MS;

// O Backblaze recusou por falta de espaço: mensagem única para a tela e aviso à gestão (uma vez por dia).
const STORAGE_FULL_MSG = 'O armazenamento (Backblaze) chegou ao limite da conta e recusou novos arquivos. Aumente o limite em Backblaze > Caps & Alerts ou libere espaço, e envie de novo os mesmos arquivos: o sistema reconhece o que já subiu e continua de onde parou.';
async function storageFull() {
  const { rows } = await db.query("SELECT id FROM users WHERE active AND role IN ('superadmin', 'gestao')");
  const day = new Date().toISOString().slice(0, 10);
  await require('./notify').notify({ type: 'rotina', users: rows.map((r) => r.id), title: 'Armazenamento cheio: os envios de arquivos pararam', body: STORAGE_FULL_MSG, url: '/integracoes', dedupe: `armazenamento-cheio-${day}` })
    .catch((err) => console.error('Aviso de armazenamento cheio:', err.message));
}

// Apaga do bucket tudo o que pertence ao episódio (antes de excluí-lo do banco).
async function purgeEpisodeFiles(episodeId) {
  for (const table of ['episode_frames', 'episode_covers']) {
    const { rows } = await db.query(`SELECT storage_key FROM ${table} WHERE episode_id = $1`, [episodeId]);
    for (const f of rows) await b2.deleteObject(f.storage_key).catch((err) => console.error('Falha ao apagar imagem:', err.message));
  }
  const { rows: clips } = await db.query('SELECT storage_key FROM episode_clips WHERE episode_id = $1 AND storage_key IS NOT NULL', [episodeId]);
  for (const c of clips) await b2.deleteObject(c.storage_key).catch((err) => console.error('Falha ao apagar corte:', err.message));
  const { rows } = await db.query('SELECT * FROM episode_files WHERE episode_id = $1', [episodeId]);
  for (const f of rows) {
    if (f.upload_id) await b2.abortMultipart(f.storage_key, f.upload_id).catch(() => {});
    await b2.deleteObject(f.storage_key).catch((err) => console.error('Falha ao apagar arquivo:', err.message));
  }
  await require('./previews').removeEpisode(episodeId).catch(() => {});
}

// ---------------------------------------------------------------- dados da tela do episódio
async function sponsorAssets(episodeId) {
  const { rows: sponsors } = await db.query(
    `SELECT s.id, s.company, s.tier, s.website, se.role, b.restrictions, b.slogan, b.offer, b.landing_url
       FROM sponsor_episodes se JOIN sponsors s ON s.id = se.sponsor_id LEFT JOIN sponsor_briefs b ON b.sponsor_id = s.id
      WHERE se.episode_id = $1 ORDER BY se.role = 'exclusivo' DESC, s.company`, [episodeId]);
  if (!sponsors.length) return [];
  const { rows: files } = await db.query(
    "SELECT id, sponsor_id, kind, filename FROM sponsor_files WHERE sponsor_id = ANY($1) AND kind IN ('logo','moldura','qrcode') AND status = 'pronto' ORDER BY is_main DESC, id DESC", [sponsors.map((s) => s.id)]);
  const { rows: qr } = await db.query("SELECT sponsor_id, link_url FROM sponsor_deliverables WHERE sponsor_id = ANY($1) AND kind = 'qr_code'", [sponsors.map((s) => s.id)]);
  return sponsors.map((s) => ({
    ...s,
    logo: files.find((f) => f.sponsor_id === s.id && f.kind === 'logo') || null,
    moldura: files.find((f) => f.sponsor_id === s.id && f.kind === 'moldura') || null,
    qrcode: files.find((f) => f.sponsor_id === s.id && f.kind === 'qrcode') || null,
    qr_link: qr.find((q) => q.sponsor_id === s.id)?.link_url || null,
  }));
}

module.exports = {
  addFileEvent,
  MB, addEvent, ensureChecklists, openRequired, TRANSITIONS, availableMoves, move,
  createTasks, syncFromGuest, createEpisode,
  partSizeFor, safeName, startUpload, receivePart, registerPart, finishUpload, checkEditedVideo, cancelUpload, deleteFile, purgeEpisodeFiles,
  STALL_MS, isStalled, STORAGE_FULL_MSG, storageFull,
  sponsorAssets,
};
