// Conteúdo > ações em massa: marcar vários cortes, posts ou pedidos e atribuir, aprovar, mudar responsável/prazo, cancelar ou
// mandar para a lixeira de uma vez. Cada item passa pela mesma regra de permissão da ação individual; o que não pode, fica de fora.
const express = require('express');
const db = require('../db/pool');
const clips = require('../services/clips');
const prod = require('../services/production');
const trash = require('../services/trash');
const R = require('../services/contentRequests');
const recordChanges = require('../services/recordChanges');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { can } = require('../permissions');
const { wrap, isIntId } = require('../utils/wrap');
const fmt = require('../utils/format');

const router = express.Router();
const POST_KINDS = ['post_quote', 'post_split', 'carousel'];
const MAX = 200;
const canCut = (role) => can(role, 'production.review') || can(role, 'production.edit');
const canApprove = (role) => can(role, 'production.review') || can(role, 'production.manage');
const canEditRequest = (user, r) => R.canReview(user) || String(r.created_by || '') === String(user.id);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const idsOf = (body) => [...new Set([].concat(body.ids || []).map(String).filter(isIntId))].slice(0, MAX).map(Number);

const back = (req, tab) => {
  // a lista filtrada de onde veio (só endereço de Conteúdo), para a pessoa não perder os filtros depois da ação
  const voltar = String(req.body.voltar || '');
  if (/^\/conteudo\?[\w\-~|%=&.+]*$/.test(voltar) && voltar.length < 1500) return voltar;
  const ep = isIntId(req.body.episodio) ? `&episodio=${req.body.episodio}` : '';
  return `/conteudo?vista=${tab}${ep}`;
};
const deny = (res, msg) => res.status(403).render('error', { title: 'Sem permissão', message: msg });

// Manda para a lixeira num lote só ("Desfazer" devolve todos). Devolve { batch, n }.
async function toTrash(kind, ids, user, onEach = null) {
  const batch = require('crypto').randomUUID();
  let n = 0;
  for (const id of ids) {
    const gone = onEach ? await onEach.before(id) : null;
    if (await trash.remove(kind, id, { user, batch })) { n += 1; if (onEach) await onEach.after(gone); }
  }
  return { batch, n };
}

// ---------------------------------------------------------------- cortes: atribuir ao episódio, lixeira
router.post('/conteudo/em-massa/cortes', requirePerm('episodes.read'), wrap(async (req, res) => {
  const ids = idsOf(req.body); const to = back(req, 'cortes');
  const reviewing = ['revisao', 'revisado'].includes(req.body.acao); // a permissão de revisar é conferida no projeto de cada corte
  if (!reviewing && !canCut(req.user)) return deny(res, 'Sua função não mexe nos cortes.');
  if (!ids.length) { await req.flash('error', 'Marque pelo menos um corte.'); return res.redirect(to); }
  if (reviewing) {
    const out = await require('./contentReview').bulk(req, 'clip', ids);
    await req.flash(out.error ? 'error' : 'ok', out.error || out.ok);
    return res.redirect(to);
  }
  const { rows: list } = await db.query('SELECT id, title, status, episode_id FROM episode_clips WHERE id = ANY($1)', [ids]);
  if (req.body.acao === 'atribuir') {
    if (!isIntId(req.body.episode_id)) { await req.flash('error', 'Escolha o episódio.'); return res.redirect(to); }
    let ok = 0; let lastError = null;
    for (const c of list) {
      const out = await clips.assign(c.id, req.body.episode_id, req.user.id);
      if (out.error) lastError = out.error;
      else { ok += 1; await audit(req, 'corte.atribuido', 'clip', c.id, { episodio: out.episode.id, em_massa: true }); }
    }
    if (!ok) { await req.flash('error', lastError || 'Nenhum corte foi atribuído.'); return res.redirect(to); }
    const { rows: [e] } = await db.query('SELECT number, title FROM episodes WHERE id = $1', [req.body.episode_id]);
    await req.flash('ok', `${plural(ok, 'corte atribuído', 'cortes atribuídos')} ao ${e.number ? `EP.${String(e.number).padStart(3, '0')}` : 'episódio'} ${e.title}.${list.length - ok ? ` ${list.length - ok} ficou de fora: ${lastError}` : ''}`);
    return res.redirect(to);
  }
  if (req.body.acao === 'categoria') {
    const out = await clips.setCategory(list.map((c) => c.id), req.body.video_type, req.user);
    if (out.error) { await req.flash('error', out.error); return res.redirect(to); }
    await audit(req, 'corte.categoria', 'clip', null, { ids: list.map((c) => c.id), categoria: req.body.video_type, em_massa: true });
    await req.flash('ok', `${out.n ? `${plural(out.n, 'vídeo agora é', 'vídeos agora são')} ${out.label}.` : `Os vídeos marcados já eram ${out.label}.`}${(require('../services/videoFormats').igTrial({ video_type: req.body.video_type }) ? ' Ao publicar, sai como Reel de teste no Instagram (dá para desmarcar na hora).' : '')}`);
    return res.redirect(to);
  }
  if (req.body.acao === 'reler') { // a mesma "Refazer a leitura" do corte, para vários: a IA lê de novo e sugere título, legenda e capas
    const { rows: ok } = await db.query("UPDATE episode_clips SET status = 'processando', error = NULL, updated_at = now() WHERE id = ANY($1) AND status IN ('pronto','erro') AND storage_key IS NOT NULL RETURNING id", [list.map((c) => c.id)]);
    for (const c of ok) await require('../services/jobs').enqueue('corte', { refId: c.id });
    await audit(req, 'corte.reler', 'clip', null, { ids: ok.map((c) => c.id), em_massa: true });
    const left = list.length - ok.length;
    if (!ok.length) await req.flash('error', 'Nenhum dos cortes marcados pode ser lido de novo agora (ainda estão subindo ou sendo lidos).');
    else await req.flash('ok', `${plural(ok.length, 'corte na fila', 'cortes na fila')} para a IA ler de novo. Leva alguns minutos por corte.${left ? ` ${plural(left, 'ficou', 'ficaram')} de fora: ainda ${left === 1 ? 'está' : 'estão'} subindo ou sendo ${left === 1 ? 'lido' : 'lidos'}.` : ''}`);
    return res.redirect(to);
  }
  if (req.body.acao === 'excluir') {
    const ready = list.filter((c) => c.status !== 'enviando'); // envio pela metade se cancela na bandeja de envios
    const { batch, n } = await toTrash('clip', ready.map((c) => c.id), req.user, {
      before: (id) => recordChanges.snapshot('clip', id),
      after: (gone) => recordChanges.deleted({ type: 'clip', row: gone, actor: req.user }),
    });
    await audit(req, 'corte.excluido', 'clip', null, { ids: ready.map((c) => c.id), em_massa: true });
    await req.flash('ok', `${plural(n, 'corte foi', 'cortes foram')} para a lixeira.${list.length - ready.length ? ' Os que ainda estão sendo enviados ficaram.' : ''}`, n ? { undo: batch } : null);
    return res.redirect(to);
  }
  return res.redirect(to);
}));

// ---------------------------------------------------------------- posts e carrosséis: aprovar, tirar aprovação, lixeira
router.post('/conteudo/em-massa/posts', requirePerm('episodes.read'), wrap(async (req, res) => {
  const ids = idsOf(req.body); const to = back(req, 'posts');
  if (!ids.length) { await req.flash('error', 'Marque pelo menos um post.'); return res.redirect(to); }
  if (req.body.acao === 'revisao') {
    const out = await require('./contentReview').bulk(req, 'cover', ids);
    await req.flash(out.error ? 'error' : 'ok', out.error || out.ok);
    return res.redirect(to);
  }
  const { rows: list } = await db.query('SELECT id, episode_id, kind, label FROM episode_covers WHERE id = ANY($1) AND kind = ANY($2) AND clip_id IS NULL', [ids, POST_KINDS]);
  if (['aprovar', 'desaprovar'].includes(req.body.acao)) {
    if (!canApprove(req.user)) return deny(res, 'Sua função não aprova posts.');
    const approve = req.body.acao === 'aprovar';
    await db.query("UPDATE episode_covers SET approved = $2, review_state = CASE WHEN $2 THEN 'revisado' END WHERE id = ANY($1)", [list.map((c) => c.id), approve]);
    for (const c of list) await require('../services/notify').clearTopics({ entity: { type: 'cover', id: c.id }, topics: ['revisao', 'revisao-voltou'] });
    for (const epId of [...new Set(list.map((c) => c.episode_id).filter(Boolean))]) {
      const n = list.filter((c) => c.episode_id === epId).length;
      await prod.addEvent(epId, req.user.id, 'capas', `${approve ? 'Aprovados' : 'Aprovação removida de'} ${plural(n, 'post', 'posts')} de uma vez`);
    }
    await req.flash('ok', approve ? `${plural(list.length, 'post aprovado', 'posts aprovados')}.` : `Aprovação removida de ${plural(list.length, 'post', 'posts')}.`);
    return res.redirect(to);
  }
  if (req.body.acao === 'excluir') {
    if (!canCut(req.user)) return deny(res, 'Sua função não apaga posts.');
    const { batch, n } = await toTrash('cover', list.map((c) => c.id), req.user);
    await req.flash('ok', `${plural(n, 'post foi', 'posts foram')} para a lixeira.`, n ? { undo: batch } : null);
    return res.redirect(to);
  }
  return res.redirect(to);
}));

// ---------------------------------------------------------------- pedidos: responsável, prazo, prioridade, cancelar, lixeira
router.post('/conteudo/em-massa/pedidos', requirePerm('episodes.read'), wrap(async (req, res) => {
  const ids = idsOf(req.body); const to = back(req, 'pedidos');
  if (!ids.length) { await req.flash('error', 'Marque pelo menos um pedido.'); return res.redirect(to); }
  const all = await R.getMany(ids);
  const mine = all.filter((r) => canEditRequest(req.user, r));
  const left = all.length - mine.length;
  const outside = left ? ` ${plural(left, 'pedido ficou', 'pedidos ficaram')} de fora: só quem pediu e a gestão mudam o pedido.` : '';
  if (!mine.length) return deny(res, 'Só quem pediu e a gestão mudam estes pedidos.');

  if (req.body.acao === 'alterar') {
    const who = String(req.body.assignee_id || '');
    let assignee; // undefined = manter
    if (who === 'ninguem') assignee = null;
    else if (UUID.test(who)) {
      const { rows: [u] } = await db.query("SELECT id FROM users WHERE id = $1 AND active AND role IN ('editor_video','gestao','superadmin')", [who]);
      if (!u) { await req.flash('error', 'Essa pessoa não recebe pedidos.'); return res.redirect(to); }
      assignee = u.id;
    }
    let due; // undefined = manter
    if (req.body.sem_prazo === '1') due = null;
    else if (req.body.due_on) {
      const d = fmt.parseInputDate(String(req.body.due_on));
      if (!d || Number.isNaN(d)) { await req.flash('error', 'Data de prazo inválida.'); return res.redirect(to); }
      due = d;
    }
    const priority = req.body.priority === '1' ? true : req.body.priority === '0' ? false : undefined;
    if (assignee === undefined && due === undefined && priority === undefined) { await req.flash('error', 'Escolha o que mudar: responsável, prazo ou prioridade.'); return res.redirect(to); }
    for (const r of mine) {
      if (assignee !== undefined || due !== undefined) {
        await R.update(r, {
          kind: r.kind, title: r.title, briefing: r.briefing, briefing_html: r.briefing_html, format: r.format, episode_id: r.episode_id,
          assignee_id: assignee !== undefined ? assignee : r.assignee_id, due_on: due !== undefined ? due : (fmt.toInputDate(r.due_on) || null),
        }, req.user);
      }
      if (priority !== undefined) await db.query('UPDATE content_requests SET priority = $2, updated_at = now() WHERE id = $1', [r.id, priority]);
      await audit(req, 'pedido.editado', 'content_request', r.id, { titulo: r.title, em_massa: true });
    }
    await req.flash('ok', `${plural(mine.length, 'pedido atualizado', 'pedidos atualizados')}.${outside}`);
    return res.redirect(to);
  }
  if (req.body.acao === 'cancelar') {
    let n = 0;
    for (const r of mine) if ((await R.cancel(r)).ok) { n += 1; await audit(req, 'pedido.cancelado', 'content_request', r.id, { titulo: r.title, em_massa: true }); }
    const skipped = mine.length - n;
    await req.flash(n ? 'ok' : 'error', `${n ? `${plural(n, 'pedido cancelado', 'pedidos cancelados')}.` : 'Nenhum pedido cancelado.'}${skipped ? ` ${plural(skipped, 'já estava aprovado ou cancelado', 'já estavam aprovados ou cancelados')}.` : ''}${outside}`);
    return res.redirect(to);
  }
  if (req.body.acao === 'excluir') {
    const { batch, n } = await toTrash('request', mine.map((r) => r.id), req.user);
    await audit(req, 'pedido.excluido', 'content_request', null, { ids: mine.map((r) => r.id), em_massa: true });
    await req.flash('ok', `${plural(n, 'pedido foi', 'pedidos foram')} para a lixeira.${outside}`, n ? { undo: batch } : null);
    return res.redirect(to);
  }
  return res.redirect(to);
}));

// ---------------------------------------------------------------- cortes: publicar em massa (agenda) e capas em lote
const bulk = require('../services/bulkPublish');
const up = require('../services/uploadPost');
// Publicar direto: a caixa "Publicar direto e aprovar posts" na função da pessoa, no projeto de cada corte do lote (Gestão > Equipe >
// Funções). Se faltar em algum, o lote inteiro vai para a revisão da gestão: um pedido só, conferido de uma vez.
const directIn = (who, clips) => clips.every((c) => can(who, 'social.publish', c.project_id));
const canAskPublish = (who) => can(who, 'social.publish') || can(who, 'social.request');
const canCover = (role) => can(role, 'covers.edit');
const platformsOf = (body) => [...new Set([].concat(body.platforms || []).map(String).filter((p) => up.PLATFORMS[p]?.clip))];
const coverList = (ids, kinds = ['reel_cover']) => db.query('SELECT id, clip_id, kind, label, spec, model, updated_at, approved FROM episode_covers WHERE clip_id = ANY($1) AND kind = ANY($2) ORDER BY clip_id, position, id', [ids, kinds]).then((r) => r.rows);

// Cortes cuja categoria sai como Reel de teste no Instagram (Cortes de teste): a agenda já marca a caixa deles.
const trialByCategory = (clips) => new Set(clips.filter((c) => require('../services/videoFormats').igTrial(c)).map((c) => c.id));

// 1) Agenda para conferir: horários distribuídos, quais vão como Reel de teste e o que ficou de fora (e por quê).
router.post('/conteudo/em-massa/publicar/previa', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canAskPublish(req.user)) return deny(res, 'Sua função não publica nas redes.');
  const ids = idsOf(req.body); const to = back(req, 'cortes');
  if (!ids.length) { await req.flash('error', 'Marque pelo menos um corte.'); return res.redirect(to); }
  const platforms = platformsOf(req.body);
  if (!platforms.length) { await req.flash('error', 'Escolha pelo menos uma rede.'); return res.redirect(to); }
  const opts = bulk.readOptions(req.body);
  if (opts.error) { await req.flash('error', opts.error); return res.redirect(to); }
  const { ok, skipped } = await bulk.eligible(ids, platforms);
  const slots = bulk.plan(ok.map((c) => c.id), opts, undefined, { alwaysTrial: trialByCategory(ok) });
  const byId = new Map(ok.map((c) => [c.id, c]));
  const covers = await coverList(ok.map((c) => c.id), ['reel_cover', 'youtube_thumb']);
  const rows = slots.map((s) => ({ ...s, clip: byId.get(s.clipId), cover: covers.find((v) => v.id === byId.get(s.clipId).cover_id) || covers.find((v) => v.clip_id === s.clipId) || null }));
  const days = [...new Set(rows.map((r) => fmt.formatDateTime(r.at).slice(0, 5)))];
  const auto = platforms.includes('instagram') ? require('../services/commentAutomation').readForm(req.body) : null;
  const automation = require('../services/commentAutomation');
  const autoDefaults = automation.formValues(await automation.formDefaults({}), auto);
  res.render('content/bulk-publish', {
    autoDefaults,
    netOff: await require('../services/networkSwitch').offInAll(require('../services/scope').idsOf(req)),
    title: 'Publicar em massa', rows, skipped, platforms, opts, days, auto, keywordOf: (c) => automation.keywordFor(c.guest_name || 'Episódio'), labelOf: (p) => up.PLATFORMS[p]?.clipLabel || up.PLATFORMS[p]?.label || p,
    review: !directIn(req.user, ok), episodio: isIntId(req.body.episodio) ? req.body.episodio : '', hhmm: bulk.hhmm,
  });
}));

// 2) Confirmado: uma publicação agendada por corte (a produtora manda para a revisão da gestão).
router.post('/conteudo/em-massa/publicar', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canAskPublish(req.user)) return deny(res, 'Sua função não publica nas redes.');
  const to = back(req, 'cortes');
  const platforms = platformsOf(req.body);
  const items = idsOf(req.body).map((id) => {
    const d = fmt.parseInputDateTime(String(req.body[`at_${id}`] || ''));
    return d ? { clipId: id, at: d.toISOString(), trial: req.body[`teste_${id}`] === '1' } : null;
  }).filter(Boolean);
  if (!items.length || !platforms.length) { await req.flash('error', 'Nada para agendar.'); return res.redirect(to); }
  const { rows: inBatch } = await db.query('SELECT project_id FROM episode_clips WHERE id = ANY($1::int[])', [items.map((i) => i.clipId)]);
  const review = !directIn(req.user, inBatch);
  if (!review && req.body.confirmar !== '1') { await req.flash('error', 'Confirme marcando "Entendi que isto agenda as publicações nas redes escolhidas".'); return res.redirect(to); }
  const auto = require('../services/commentAutomation').readForm(req.body);
  const { created, failed } = await bulk.schedule(items, { platforms, trialMode: req.body.teste_modo === 'manual' ? 'manual' : 'auto', userId: req.user.id, review, auto });
  await audit(req, review ? 'publicacao.pedida' : 'publicacao.criada', 'publication', null, { em_massa: true, ids: created.map((x) => x.pub.id), redes: platforms });
  const trials = created.filter((x) => x.trial).length; const collabs = created.filter((x) => x.collab).length;
  const msg = created.length
    ? `${plural(created.length, review ? 'publicação foi para a revisão' : 'publicação agendada', review ? 'publicações foram para a revisão' : 'publicações agendadas')}${trials ? ` (${trials} como Reel de teste no Instagram)` : ''}.${collabs ? ` ${plural(collabs, 'vai', 'vão')} em collab com o convidado no Instagram.` : ''}${created.some((x) => x.keyword) ? ` A automação do Instagram responde no direct quem comentar ${[...new Set(created.map((x) => x.keyword).filter(Boolean))].slice(0, 4).join(', ')}.` : ''}`
    : 'Nenhuma publicação foi agendada.';
  const why = failed.length ? ` ${plural(failed.length, 'ficou de fora', 'ficaram de fora')}: ${failed.slice(0, 3).map((f) => `${f.title || `corte ${f.clipId}`} (${f.why})`).join('; ')}${failed.length > 3 ? '…' : ''}` : '';
  await req.flash(created.length ? 'ok' : 'error', msg + why);
  return res.redirect(`/conteudo?vista=quadro${isIntId(req.body.episodio) ? `&episodio=${req.body.episodio}` : ''}`);
}));

// Piloto automático da semana: a agenda montada com os prontos para postar (mistura os episódios), para conferir e agendar.
// Mesma página e mesma confirmação de "Publicar em massa". ?ajustar=1 abre as escolhas (redes, por dia, horários, Reel de teste).
router.get('/conteudo/semana', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canAskPublish(req.user)) return deny(res, 'Sua função não publica nas redes.');
  const st = await bulk.pilotSettings();
  const opts = bulk.readOptions({ inicio: bulk.nextMonday(), de: st.from, ate: st.to, por_dia: String(st.perDay), teste_por_dia: String(st.trialPerDay), teste_modo: st.trialMode });
  const picks = await bulk.weekPicks(opts.perDay * 7, require('../services/scope').idsOf(req));
  const { ok, skipped } = await bulk.eligible(picks, st.platforms);
  const slots = bulk.plan(ok.map((c) => c.id), opts, undefined, { alwaysTrial: trialByCategory(ok) });
  const byId = new Map(ok.map((c) => [c.id, c]));
  const covers = await coverList(ok.map((c) => c.id), ['reel_cover', 'youtube_thumb']);
  const rows = slots.map((s) => ({ ...s, clip: byId.get(s.clipId), cover: covers.find((v) => v.id === byId.get(s.clipId).cover_id) || covers.find((v) => v.clip_id === s.clipId) || null }));
  const days = [...new Set(rows.map((r) => fmt.formatDateTime(r.at).slice(0, 5)))];
  const automation = require('../services/commentAutomation');
  const defaults = await automation.formDefaults({});
  const auto = st.auto && st.platforms.includes('instagram') ? automation.readForm({ auto_on: '1', auto_palavra: st.autoWord || '', auto_mensagem: st.autoMessage || defaults.message, auto_antes: st.autoBefore || '', auto_dias: String(st.autoDays), auto_gatilhos: st.autoTriggers, auto_acao: st.autoAction, auto_respostas: st.autoReplies }) : null;
  res.render('content/bulk-publish', {
    netOff: await require('../services/networkSwitch').offInAll(require('../services/scope').idsOf(req)),
    title: 'Agenda da semana', week: true, pilot: st, weekEnd: bulk.addDays(opts.start, 6), uploadPost: up,
    autoDefaults: { ...defaults, on: st.auto, keyword: st.autoWord || '', triggers: st.autoTriggers, action: st.autoAction, replies: st.autoReplies, message: st.autoMessage || defaults.message, before: st.autoBefore || defaults.before, days: st.autoDays }, rows, skipped, platforms: st.platforms, opts, days, auto,
    keywordOf: (c) => automation.keywordFor(c.guest_name || 'Episódio'),
    labelOf: (p) => up.PLATFORMS[p]?.clipLabel || up.PLATFORMS[p]?.label || p, review: !directIn(req.user, ok), episodio: '', hhmm: bulk.hhmm, openSettings: req.query.ajustar === '1',
  });
}));
router.post('/conteudo/semana/ajustes', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canAskPublish(req.user)) return deny(res, 'Sua função não publica nas redes.');
  const r = await bulk.savePilot(req.body);
  if (r.error) { await req.flash('error', r.error); return res.redirect('/conteudo/semana?ajustar=1'); }
  await audit(req, 'piloto_semana.ajustado', 'settings', null, r.settings);
  await req.flash('ok', 'Escolhas da semana salvas. A agenda abaixo já segue elas.');
  return res.redirect('/conteudo/semana');
}));

// Capas em lote: escolher a capa de cada corte e reescrever o texto (a IA sugere). Uma linha por corte.
router.get('/conteudo/capas-em-lote', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canCover(req.user)) return deny(res, 'Sua função não mexe nas capas.');
  const ids = idsOf({ ids: req.query.ids });
  if (!ids.length) return res.redirect('/conteudo?vista=cortes');
  const { rows: list } = await db.query(
    `SELECT c.id, c.title, c.post_title, c.cover_id, c.cover_alt_id, c.cover_texts, c.status, c.project_id, e.number AS ep_number, g.name AS guest_name,
            EXISTS (SELECT 1 FROM episode_frames f WHERE f.clip_id = c.id) AS has_frames
       FROM episode_clips c LEFT JOIN episodes e ON e.id = c.episode_id LEFT JOIN guests g ON g.id = e.guest_id WHERE c.id = ANY($1)`, [ids]);
  const covers = await coverList(ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  const rows = list.sort((a, b) => order.get(a.id) - order.get(b.id)).map((c) => {
    const mine = covers.filter((v) => v.clip_id === c.id);
    const chosen = mine.find((v) => v.id === c.cover_id || v.id === c.cover_alt_id) || mine[0] || null;
    // "Trocar a imagem" abre a janela Ajustar (aba Foto) numa capa dos modelos: a escolhida, ou a primeira do corte que tenha modelo
    const photoCover = chosen?.model ? chosen : (mine.find((v) => v.model) || null);
    return { ...c, covers: mine, chosen, photoCover, text: clips.coverTextOf(chosen) };
  });
  res.render('content/bulk-covers', { title: 'Capas em lote', coverModels: require('../public/design/models').MODELS, rows, episodio: isIntId(req.query.episodio) ? req.query.episodio : '', aiOn: res.locals.aiOn });
}));

// IA para todos de uma vez: 3 textos de capa por corte, 5 cortes em paralelo (um pedido só conta no limite de uso da IA).
const coverAiLimiter = require('../auth/rateLimit').createLimiter({ name: 'ia-capas-lote', max: 10, windowMs: 10 * 60_000 });
router.post('/conteudo/capas-em-lote/sugerir', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canCover(req.user)) return res.status(403).json({ ok: false, error: 'Sua função não mexe nas capas.' });
  if (!await coverAiLimiter.hit(req.user.id)) return res.status(429).json({ ok: false, error: 'Muitos pedidos seguidos. Espere alguns minutos.' });
  const ids = idsOf(req.body).slice(0, 60);
  const aiText = require('../services/aiText');
  const out = {}; let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < ids.length) {
      const id = ids[i]; i += 1;
      const r = await aiText.suggest({ field: 'capa', coverKind: 'reel_cover', current: String(req.body[`texto_${id}`] || ''), shortcut: 'impacto', clipId: id }).catch((err) => ({ error: err.message }));
      out[id] = r.opcoes || { error: r.error || 'A IA não respondeu.' };
    }
  }));
  res.json({ ok: true, sugestoes: out });
}));

router.post('/conteudo/capas-em-lote', requirePerm('episodes.read'), wrap(async (req, res) => {
  if (!canCover(req.user)) return deny(res, 'Sua função não mexe nas capas.');
  const ids = idsOf(req.body);
  const covers = await coverList(ids);
  let chosen = 0; let made = 0; const errors = [];
  for (const id of ids) {
    const mine = covers.filter((v) => v.clip_id === id);
    const pick = mine.find((v) => String(v.id) === String(req.body[`capa_${id}`]));
    const text = String(req.body[`texto_${id}`] || '').replace(/\s+/g, ' ').trim();
    const before = String(req.body[`antes_${id}`] || '').replace(/\s+/g, ' ').trim();
    if (text && text !== before) {
      const out = await clips.coverWithText(id, { baseCoverId: pick?.id || null, text, userId: req.user.id });
      if (out.error) errors.push(`corte ${id}: ${out.error}`); else made += 1;
    } else if (pick) {
      const { rows: [cur] } = await db.query('SELECT cover_id, cover_alt_id FROM episode_clips WHERE id = $1', [id]);
      if (cur && cur.cover_id !== pick.id && cur.cover_alt_id !== pick.id) { await clips.chooseCover(id, pick.id); chosen += 1; }
    }
  }
  await audit(req, 'capas.em_lote', 'clip', null, { ids, novas: made, trocadas: chosen });
  const parts = [made && plural(made, 'capa nova com o texto novo', 'capas novas com o texto novo'), chosen && plural(chosen, 'capa trocada', 'capas trocadas')].filter(Boolean);
  await req.flash(errors.length && !parts.length ? 'error' : 'ok', `${parts.length ? `${parts.join(' e ')}.` : 'Nada mudou.'}${errors.length ? ` Não deu em ${errors.length}: ${errors.slice(0, 2).join('; ')}` : ''}`);
  const q = new URLSearchParams(); ids.forEach((id) => q.append('ids', id)); if (isIntId(req.body.episodio)) q.set('episodio', req.body.episodio);
  return res.redirect(`/conteudo/capas-em-lote?${q}`);
}));

module.exports = router;
