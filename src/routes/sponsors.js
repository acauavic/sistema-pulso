// Central de patrocinadores (painel da equipe): CRM em quadro, regras de etapa, links públicos, briefing,
// episódios contemplados, entregáveis e arquivos (Backblaze).
const express = require('express');
const db = require('../db/pool');
const config = require('../config');
const sponsorsSvc = require('../services/sponsors');
const companies = require('../services/companies'); // identidade da empresa: o contrato e os outros contratos dela ficam iguais
const guestRules = require('../services/guestRules');
const { audit } = require('../services/audit');
const material = require('../services/sponsorMaterial');
const recordChanges = require('../services/recordChanges');
const { requirePerm } = require('../middleware');
const C = require('../constants');
const { wrap, isUuid, isIntId } = require('../utils/wrap');
const { clean, isEmail, parseBRL, parseInputDate, formatBRL: fmtMoney } = require('../utils/format');
const { can } = require('../permissions');

const router = express.Router();
const wantsJson = (req) => (req.get('accept') || '').includes('application/json');
const notFound = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'Patrocinador não encontrado.' });
const back = (id, hash = '') => `/patrocinadores/${id}${hash}`;
const MAX_UPLOAD = 12 * 1024 * 1024;

async function findSponsor(id) {
  if (!isIntId(id)) return null;
  const { rows } = await db.query(
    'SELECT s.*, u.name AS owner_name FROM sponsors s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = $1', [id]);
  return rows[0] || null;
}

// A lista de responsáveis é a equipe que divide projeto com ela.
async function formOptions(req) {
  const users = await require('../services/team').activeUsers(req.scope.ids);
  return {
    owners: users.rows, stages: C.SPONSOR_STAGES, kinds: C.SPONSOR_KINDS, tiers: C.SPONSOR_TIERS, stageHints: sponsorsSvc.STAGE_HINTS,
  };
}

async function parseSponsorForm(body) {
  const value = parseBRL(body.value);
  const website = guestRules.normalizeUrl(body.website);
  const paidAt = parseInputDate(body.paid_at);
  const startsOn = parseInputDate(body.starts_on);
  const endsOn = parseInputDate(body.ends_on);
  const values = {
    company: clean(body.company, 150),
    website: website.value || null,
    kind: Object.prototype.hasOwnProperty.call(C.SPONSOR_KINDS, body.kind) ? body.kind : null,
    tier: Object.prototype.hasOwnProperty.call(C.SPONSOR_TIERS, body.tier) ? body.tier : null,
    value_cents: Number.isNaN(value) ? null : value,
    contact_name: clean(body.contact_name, 150),
    contact_email: clean(body.contact_email, 254).toLowerCase(),
    contact_phone: clean(body.contact_phone, 40),
    stage: C.isSponsorStage(body.stage) ? body.stage : 'prospect',
    owner_id: isUuid(body.owner_id) ? body.owner_id : null,
    paid_at: Number.isNaN(paidAt) ? null : paidAt,
    starts_on: Number.isNaN(startsOn) ? null : startsOn,
    ends_on: Number.isNaN(endsOn) ? null : endsOn,
    notes: clean(body.notes, 4000),
  };
  let error = null;
  if (values.company.length < 2) error = 'Informe o nome da empresa.';
  else if (!values.kind) error = 'Escolha o tipo de patrocinador (marca pessoal ou negócio).';
  else if (website.error) error = 'O site da empresa não parece válido.';
  else if (Number.isNaN(value)) error = 'Valor inválido. Use algo como 15.000,00.';
  else if (values.contact_email && !isEmail(values.contact_email)) error = 'E-mail do responsável inválido.';
  else if (Number.isNaN(paidAt) || Number.isNaN(startsOn) || Number.isNaN(endsOn)) error = 'Data inválida.';
  else if (values.starts_on && values.ends_on && values.ends_on < values.starts_on) error = 'O fim da vigência não pode ser antes do início.';
  if (!error && values.owner_id) {
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1 AND active', [values.owner_id]);
    if (!rowCount) error = 'Responsável da equipe inválido.';
  }
  if (!error) {
    const missing = sponsorsSvc.missingFor(values.stage, values);
    if (missing.length) error = `Para mover para ${C.SPONSOR_STAGE_BY_KEY[values.stage].label} falta: ${listJoin(missing)}.`;
  }
  return { values, error };
}

const listJoin = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}` : items[0] || '');
const COLUMNS = ['company', 'website', 'kind', 'tier', 'value_cents', 'contact_name', 'contact_email', 'contact_phone', 'stage', 'owner_id', 'paid_at', 'starts_on', 'ends_on', 'notes'];
const NULLABLE = new Set(['contact_name', 'contact_email', 'contact_phone', 'notes']);
const columnValues = (v) => COLUMNS.map((c) => (NULLABLE.has(c) ? v[c] || null : v[c]));
const echo = (body, v) => ({ ...v, project_id: body.project_id || '', value: body.value || '', website: body.website || '', paid_at: body.paid_at || '', starts_on: body.starts_on || '', ends_on: body.ends_on || '' });

// ---- quadro / lista ----
router.get('/patrocinadores', requirePerm('sponsors.read'), wrap(async (req, res) => {
  const view = req.query.view === 'lista' ? 'lista' : 'quadro';
  const q = clean(req.query.q, 100);
  const owner = req.query.owner === 'eu' ? req.user.id : (isUuid(req.query.owner) ? req.query.owner : '');
  const stage = C.isSponsorStage(req.query.stage) ? req.query.stage : '';
  const where = [];
  const params = [];
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(s.company ILIKE $${params.length} OR s.contact_name ILIKE $${params.length} OR s.contact_email ILIKE $${params.length})`);
  }
  if (owner) { params.push(owner); where.push(`s.owner_id = $${params.length}`); }
  if (stage && view === 'lista') { params.push(stage); where.push(`s.stage = $${params.length}`); }
  // filtros combináveis (botão Filtros): etapa, plano, datas do contrato, campos vazios ou preenchidos, conexões
  const f = await require('../services/filterUi').build(req, { entity: 'sponsor', action: '/patrocinadores', fields: await require('../services/filterFields').sponsorFields(), keep: { view, q, owner: req.query.owner || '', stage } });
  const fsql = require('../services/filters').toSql(f.state, f.fields, params);
  if (fsql) where.push(fsql);
  const scope = require('../services/scope');
  scope.where(req, where, params, 's'); // só os projetos da pessoa, ou o escolhido no menu
  const [{ rows: sponsors }, { rows: owners }, totals] = await Promise.all([
    db.query(
      `SELECT s.id, s.company, s.kind, s.tier, s.value_cents, s.contact_name, s.stage, s.public_token, s.brief_completed_at, s.updated_at, s.owner_id, u.name AS owner_name, s.origin,
              s.contact_email, s.contact_phone, s.website, s.starts_on, s.ends_on, s.loss_reason, s.created_at, s.stage_entered_at, s.project_id,
              b.skipped AS b_skipped, b.na AS b_na, b.landing_url, b.landing_perk, b.offer, b.presentation, b.key_points, b.restrictions, b.slogan, b.goal, b.goal_other,
              EXISTS (SELECT 1 FROM sponsor_files f WHERE f.sponsor_id = s.id AND f.kind = 'logo' AND f.status = 'pronto') AS has_logo
         FROM sponsors s LEFT JOIN users u ON u.id = s.owner_id LEFT JOIN sponsor_briefs b ON b.sponsor_id = s.id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY s.updated_at DESC LIMIT 500`, params),
    require('../services/team').activeUsers(req.scope.ids),
    db.query('SELECT stage, count(*)::int AS n, coalesce(sum(value_cents),0)::bigint AS total FROM sponsors WHERE project_id = ANY($1::int[]) GROUP BY stage', [scope.idsOf(req)]),
  ]);
  for (const s of sponsors) { // andamento do formulário (só depois de Ganho)
    if (!['ganho', 'ativo', 'inativo'].includes(s.stage)) continue;
    s.form = sponsorsSvc.briefState({ skipped: s.b_skipped || [], na: s.b_na || [], landing_url: s.landing_url, landing_perk: s.landing_perk, offer: s.offer, presentation: s.presentation, key_points: s.key_points, restrictions: s.restrictions, slogan: s.slogan, goal: s.goal, goal_other: s.goal_other }, { hasLogo: s.has_logo });
  }
  // follow-up no cartão: cadência em Prospecção, data marcada em Em negociação
  const outreach = require('../services/outreach');
  const outEval = await outreach.evaluateAll('sponsor', { ids: sponsors.filter((x) => [outreach.KINDS.sponsor.stage, outreach.KINDS.sponsor.manual].includes(x.stage)).map((x) => x.id) });
  for (const s of sponsors) { const sm = outEval.get(s.id); if (sm) s.outreach = { ...outreach.describe(sm), state: sm.state, manual: !!sm.manual }; }
  const sumBy = Object.fromEntries(totals.rows.map((r) => [r.stage, Number(r.total)]));
  const columns = C.SPONSOR_STAGES.map((s) => ({ ...s, items: sponsors.filter((x) => x.stage === s.key), total: sumBy[s.key] || 0 }));
  res.render('sponsors/index', { lossReasons: C.SPONSOR_LOSS_REASONS, filterUi: f.ui, cardUi: require('../services/cardFields').forList('patrocinadores'), title: 'Patrocinadores', view, q, ownerFilter: req.query.owner || '', stage, sponsors, columns, owners, stages: C.SPONSOR_STAGES, kinds: C.SPONSOR_KINDS, tiers: C.SPONSOR_TIERS });
}));

// ---- criar ----
router.get('/patrocinadores/novo', requirePerm('sponsors.write'), wrap(async (req, res) => {
  res.render('sponsors/form', { title: 'Novo patrocinador', sponsor: null, error: null, notice: null, ...(await formOptions(req)), values: { owner_id: req.user.id, stage: 'prospect' } });
}));

router.post('/patrocinadores', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const parsed = await parseSponsorForm(req.body);
  const { values } = parsed;
  const projectId = require('../services/scope').target(req, req.body); // o projeto escolhido no menu, ou o do campo Projeto
  const error = parsed.error || (projectId ? null : 'Escolha o projeto.');
  if (error) return res.status(400).render('sponsors/form', { title: 'Novo patrocinador', sponsor: null, error, notice: null, values: echo(req.body, values), ...(await formOptions(req)) });
  if (req.body.confirmar_duplicata !== '1') {
    const duplicates = await require('../services/duplicates').findFor('sponsor', { ...values, project_id: projectId });
    if (duplicates.length) return res.render('sponsors/form', { title: 'Novo patrocinador', sponsor: null, error: null, notice: null, duplicates, dupKind: 'sponsor', values: echo(req.body, values), ...(await formOptions(req)) });
  }
  const { rows: [s] } = await db.query(
    `INSERT INTO sponsors (${COLUMNS.join(', ')}, created_by, project_id) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(',')}, $${COLUMNS.length + 1}, $${COLUMNS.length + 2}) RETURNING id`,
    [...columnValues(values), req.user.id, projectId]);
  await companies.sync(s.id); // a empresa nasce com o cadastro (ou passa a ter estes dados, se já existia)
  if (values.tier) await require('../services/plans').applyToSponsor(s.id);
  await sponsorsSvc.addEvent(s.id, req.user.id, 'criado', `Patrocinador cadastrado por ${req.user.name}`);
  await audit(req, 'patrocinador.criado', 'sponsor', s.id, { company: values.company });
  await req.flash('ok', 'Patrocinador cadastrado.');
  res.redirect(back(s.id));
}));

// ---- detalhe ----
router.get('/patrocinadores/:id', requirePerm('sponsors.read'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  require('../services/scope').assert(req, sponsor.project_id); // de outro projeto de que a pessoa não participa: 404
  const [events, brief, files, deliverables, linked, episodes, clicks] = await Promise.all([
    db.query(`SELECT e.*, u.name AS user_name FROM sponsor_events e LEFT JOIN users u ON u.id = e.user_id
               WHERE e.sponsor_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 100`, [sponsor.id]),
    sponsorsSvc.loadBrief(sponsor.id),
    db.query('SELECT * FROM sponsor_files WHERE sponsor_id = $1 ORDER BY created_at DESC, id DESC', [sponsor.id]),
    require('../services/plans').deliverablesOf(sponsor.id),
    db.query('SELECT episode_id, role FROM sponsor_episodes WHERE sponsor_id = $1', [sponsor.id]),
    db.query('SELECT e.id, e.number, e.title, e.aired_on, e.recorded_on, e.status, g.name AS guest_name FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id WHERE e.project_id = ANY($1::int[]) ORDER BY e.number DESC NULLS LAST, e.id DESC LIMIT 200', [req.scope.ids]),
    sponsorsSvc.clickStats(sponsor.id),
  ]);
  // os blocos abaixo não dependem um do outro: começam juntos e a página espera todos de uma vez (antes, um bloco por vez)
  const pAgenda = Promise.all([ // gravações marcadas (ainda sem episódio) que dá para reservar
    db.query(`SELECT g.id, g.name, g.status, g.proposed_at, g.sponsor_id, b.role FROM guests g
                LEFT JOIN sponsor_bookings b ON b.guest_id = g.id AND b.sponsor_id = $1
               WHERE g.status IN ('em_agendamento', 'agendado') AND g.project_id = ANY($2::int[]) AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.guest_id = g.id)
               ORDER BY g.proposed_at NULLS LAST, lower(g.name)`, [sponsor.id, req.scope.ids]),
    db.query('SELECT id, name, status, sponsor_relation FROM guests WHERE sponsor_id = $1 ORDER BY lower(name)', [sponsor.id]),
  ]);
  const pThread = Promise.all([
    require('../services/comments').list('sponsor', sponsor.id),
    db.query("SELECT t.id, t.title, t.status, t.due_on, t.due_time, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.sponsor_id = $1 ORDER BY (t.status = 'feito'), t.due_on NULLS LAST", [sponsor.id]),
  ]);
  const outreach = require('../services/outreach');
  const pOut = Promise.all([outreach.history('sponsor', sponsor.id), outreach.knownAddresses('sponsor', sponsor.id, sponsor), [outreach.KINDS.sponsor.stage, outreach.KINDS.sponsor.manual].includes(sponsor.stage) ? outreach.evaluateAll('sponsor', { ids: [sponsor.id] }) : new Map()]);
  const finSvc = require('../services/finance');
  const meetingsSvc = require('../services/sponsorMeetings');
  const [[agenda, guestLinks], [thread, linkedTasks], [outHist, outKnown, outEval], finSummary, meetings, team] = await Promise.all([
    pAgenda, pThread, pOut, can(req.user, 'finance.read') ? finSvc.sponsorSummary(sponsor.id) : null,
    meetingsSvc.listFor(sponsor.id), require('../services/team').activeUsers(req.scope.ids)]);
  const outSm = outEval.get(sponsor.id) || null;
  // Em outros projetos: onde mais esta empresa está (todos os projetos de quem olha) e para onde ainda dá para abrir negociação.
  const companyId = await companies.idOf(sponsor.id);
  const others = await companies.participations(companyId, { pids: req.scope.ids, exceptSponsorId: sponsor.id });
  // material que a empresa já tem em outro projeto (para o botão "Trazer do outro projeto" da aba Material)
  const bringable = others.length && can(req.user, 'sponsors.write')
    ? await require('../services/sponsorMaterial').otherProjectFiles(sponsor.id, { pids: req.scope.ids }) : [];
  const projectsSvc2 = require('../services/projects');
  const invitable = req.scope.projects.filter((p) => p.id !== sponsor.project_id && projectsSvc2.has(p, 'patrocinio')
    && !others.some((o) => o.project_id === p.id)).map((p) => ({ id: p.id, name: p.name }));
  const finView = can(req.user, 'finance.read')
    ? { finSummary, fin: finSvc, money: fmtMoney, today: finSvc.todayISO(), here: req.originalUrl } : { finSummary: null };
  res.render('sponsors/show', {
    others, invitable, bringable, materialTitle: require('../services/sponsorMaterial').TITLE,
    dupes: can(req.user, 'sponsors.write') ? await require('../services/duplicates').findFor('sponsor', sponsor, { excludeId: sponsor.id }) : [],
    followCtx: { kind: 'sponsor', active: sponsor.stage === outreach.KINDS.sponsor.manual, sm: outSm && outSm.manual ? outSm : null, d: outSm && outSm.manual ? outreach.describe(outSm) : null, quick: outreach.quickDates(), today: require('../services/calendar').todayISO(), base: '/patrocinadores', subjectId: sponsor.id, name: sponsor.company },
    lossReasons: C.SPONSOR_LOSS_REASONS,
    outreachCtx: { kind: 'sponsor', sm: outSm && !outSm.manual ? outSm : null, d: outSm && !outSm.manual ? outreach.describe(outSm) : null, hist: outHist, known: outKnown, firstChannel: (outSm && outSm.lastChannel) || (sponsor.contact_phone ? 'whatsapp' : sponsor.contact_email ? 'email' : 'instagram'), today: require('../services/calendar').todayISO(), CHANNELS: outreach.CHANNELS, RESULTS: outreach.RESULTS, base: '/patrocinadores', subjectId: sponsor.id },
    ...finView, openModal: ['ganho', 'ativo', 'perda', 'followup'].includes(req.query.abrir) ? req.query.abrir : null, agenda: agenda.rows, guestLinks: guestLinks.rows, guestStatuses: C.STATUS_BY_KEY,
    comments: thread, linkedTasks: linkedTasks.rows,
    meetings, meetingCtx: { team: team.rows, DURATIONS: meetingsSvc.DURATIONS, MODES: meetingsSvc.MODES, RESPONSES: meetingsSvc.RESPONSES, ready: config.googleMeetConfigured, inputValue: require('../utils/format').toInputValue },
    title: sponsor.company, sponsor, events: events.rows, brief, files: files.rows,
    materialFolders: material.isOpen(sponsor) ? material.folders(await material.list(sponsor.id)) : [],
    hasLogo: files.rows.some((f) => f.kind === 'logo'),
    formState: sponsorsSvc.briefState(brief, { hasLogo: files.rows.some((f) => f.kind === 'logo') }), formQuestions: sponsorsSvc.BRIEF_QUESTIONS, deliverables, planInfo: await require('../services/plans').plans(),
    roleByEpisode: Object.fromEntries(linked.rows.map((r) => [r.episode_id, r.role])), episodes: episodes.rows, clicks,
    stageInfo: C.SPONSOR_STAGE_BY_KEY[sponsor.stage], C, stages: C.SPONSOR_STAGES,
    links: sponsor.public_token ? {
      kit: sponsorsSvc.publicUrl(sponsor.public_token, '', sponsor.project_id), form: sponsorsSvc.publicUrl(sponsor.public_token, '/cadastro', sponsor.project_id), portal: sponsorsSvc.publicUrl(sponsor.public_token, '/portal', sponsor.project_id),
    } : null,
    storageReady: config.storageConfigured, groqReady: config.groqConfigured,
  });
}));

// ---- editar ----
router.get('/patrocinadores/:id/editar', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const target = C.isSponsorStage(req.query.para) ? req.query.para : sponsor.stage;
  const missing = sponsorsSvc.missingFor(target, sponsor);
  const notice = target !== sponsor.stage && missing.length ? `Para mover para ${C.SPONSOR_STAGE_BY_KEY[target].label} falta: ${listJoin(missing)}.` : null;
  res.render('sponsors/form', { title: `Editar ${sponsor.company}`, sponsor, error: null, notice, ...(await formOptions(req)), values: { ...sponsor, stage: target } });
}));

router.post('/patrocinadores/:id', requirePerm('sponsors.write'), require('../services/apiAccess').fullForm(
  'company website kind tier value contact_name contact_email contact_phone stage owner_id paid_at starts_on ends_on notes'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const { values, error } = await parseSponsorForm(req.body);
  if (error) return res.status(400).render('sponsors/form', { title: `Editar ${sponsor.company}`, sponsor, error, notice: null, values: echo(req.body, values), ...(await formOptions(req)) });
  const before = await recordChanges.snapshot('sponsor', sponsor.id);
  await db.query(`UPDATE sponsors SET ${COLUMNS.map((c, i) => `${c}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [sponsor.id, ...columnValues(values)]);
  await companies.sync(sponsor.id); // o que é identidade vale em todos os projetos da empresa
  if (values.stage !== sponsor.stage) {
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'etapa', `Etapa: ${C.SPONSOR_STAGE_BY_KEY[sponsor.stage].label} → ${C.SPONSOR_STAGE_BY_KEY[values.stage].label}`);
  }
  if (values.tier !== sponsor.tier) await syncTier(sponsor, values.tier, req.user);
  await audit(req, 'patrocinador.editado', 'sponsor', sponsor.id);
  await recordChanges.updated({ type: 'sponsor', before, actor: req.user });
  await req.flash('ok', 'Patrocinador atualizado.');
  res.redirect(back(sponsor.id));
}));

// Etapa que exige dados -> janela da página do patrocinador que pede só esses dados.
const STEP_MODAL = { ganho: 'ganho', ativo: 'ativo' };
// Perdido leva o motivo (obrigatório; "Outros" pede uma descrição), como no convidado.
const lossFields = (b) => ({ loss_reason: Object.prototype.hasOwnProperty.call(C.SPONSOR_LOSS_REASONS, b.loss_reason) ? b.loss_reason : null, loss_note: clean(b.loss_note, 500) || null });
const lossMissing = (l) => !l.loss_reason || (l.loss_reason === 'outros' && !l.loss_note);
const stageText = (from, to, l) => `Etapa: ${C.SPONSOR_STAGE_BY_KEY[from].label} → ${C.SPONSOR_STAGE_BY_KEY[to].label}${to === 'perdido' && l && l.loss_reason ? ` (motivo: ${C.SPONSOR_LOSS_REASONS[l.loss_reason]}${l.loss_note ? `: ${l.loss_note}` : ''})` : ''}`;

// ---- mudar etapa (formulário ou arrastar no quadro) ----
// Prova social: a marca aparece em "Marcas que escolheram estar nessas conversas" no media kit.
router.post('/patrocinadores/:id/media-kit', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const on = req.body.mostrar === '1';
  const { rows: [s] } = await db.query('UPDATE sponsors SET kit_show = $2, updated_at = now() WHERE id = $1 RETURNING id, company', [Number(req.params.id) || 0, on]);
  if (!s) return res.redirect('/patrocinadores');
  await sponsorsSvc.addEvent(s.id, req.user.id, 'kit', on ? 'Passou a aparecer no media kit (marcas que já estão com o Pulso)' : 'Saiu do media kit (marcas que já estão com o Pulso)');
  await audit(req, on ? 'patrocinador.kit_mostra' : 'patrocinador.kit_tira', 'sponsor', s.id);
  await req.flash('ok', on ? `${s.company} aparece no media kit.` : `${s.company} saiu do media kit.`);
  res.redirect(`/patrocinadores/${s.id}`);
}));

// Site (podcastpulso.com): um patrocinador oficial (no máximo) e "esconder do site". O formulário manda os dois interruptores juntos.
router.post('/patrocinadores/:id/site', requirePerm('sponsors.write'), wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return notFound(res);
  const id = Number(req.params.id);
  const official = req.body.official === 'on';
  const hidden = req.body.hidden === 'on';
  const client = await db.getPool().connect();
  let before; let s;
  try {
    await client.query('BEGIN');
    await sponsorsSvc.lockSiteOfficial((text, params) => client.query(text, params));
    ({ rows: [before] } = await client.query('SELECT id, company, site_official, site_hidden FROM sponsors WHERE id = $1 FOR UPDATE', [id]));
    if (!before) { await client.query('ROLLBACK'); return notFound(res); }
    if (official) await client.query('UPDATE sponsors SET site_official = false, updated_at = now() WHERE site_official AND id <> $1', [id]);
    ({ rows: [s] } = await client.query('UPDATE sponsors SET site_official = $2, site_hidden = $3, updated_at = now() WHERE id = $1 RETURNING id, company', [id, official, hidden]));
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  const notes = [];
  if (before.site_official !== official) notes.push(official ? 'virou o patrocinador oficial no site' : 'deixou de ser o patrocinador oficial no site');
  if (before.site_hidden !== hidden) notes.push(hidden ? 'foi escondido do site' : 'voltou a aparecer no site');
  if (notes.length) {
    await sponsorsSvc.addEvent(s.id, req.user.id, 'site', notes.join('; ').replace(/^./, (c) => c.toUpperCase()));
    await audit(req, 'patrocinador.site', 'sponsor', s.id, { official, hidden });
    await req.flash('ok', `${s.company}: ${notes.join('; ')}.`);
  }
  res.redirect(`/patrocinadores/${s.id}`);
}));

router.post('/patrocinadores/:id/etapa', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return wantsJson(req) ? res.status(404).json({ ok: false }) : notFound(res);
  if (!C.isSponsorStage(req.body.status)) return wantsJson(req) ? res.status(400).json({ ok: false, error: 'Etapa inválida' }) : res.status(400).send('Etapa inválida');
  const target = req.body.status;
  const missing = target === sponsor.stage ? [] : sponsorsSvc.missingFor(target, sponsor);
  if (missing.length) {
    const message = `Para mover para ${C.SPONSOR_STAGE_BY_KEY[target].label} falta: ${listJoin(missing)}.`;
    const editUrl = STEP_MODAL[target] ? `/patrocinadores/${sponsor.id}?abrir=${STEP_MODAL[target]}` : `/patrocinadores/${sponsor.id}/editar?para=${target}`;
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: message, missing, editUrl });
    await req.flash('error', message);
    return res.redirect(editUrl);
  }
  const loss = target === 'perdido' ? lossFields(req.body) : {};
  if (target === 'perdido' && sponsor.stage !== 'perdido' && lossMissing(loss)) { // Perdido sem motivo: abre a janela do motivo
    const message = loss.loss_reason === 'outros' ? 'Em "Outros", conte em uma frase o que aconteceu.' : 'Para marcar como perdido, escolha o motivo.';
    const editUrl = `/patrocinadores/${sponsor.id}?abrir=perda`;
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: message, editUrl });
    await req.flash('error', message);
    return res.redirect(editUrl);
  }
  if (target !== sponsor.stage) {
    await db.query('UPDATE sponsors SET stage = $2, loss_reason = $3, loss_note = $4, updated_at = now() WHERE id = $1', [sponsor.id, target, loss.loss_reason || null, loss.loss_note || null]);
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'etapa', stageText(sponsor.stage, target, loss));
    await audit(req, 'patrocinador.etapa', 'sponsor', sponsor.id, { de: sponsor.stage, para: target });
  }
  // entrou em Em negociação: pergunta quando falar de novo, para o patrocinador não ficar esquecido
  const askFollowUp = target === 'negociacao' && sponsor.stage !== 'negociacao';
  if (wantsJson(req)) return res.json({ ok: true, ...(askFollowUp ? { goto: `/patrocinadores/${sponsor.id}?abrir=followup` } : {}) });
  await req.flash('ok', 'Etapa atualizada.');
  return res.redirect(askFollowUp ? `/patrocinadores/${sponsor.id}?abrir=followup` : back(sponsor.id));
}));


// ---- follow-up marcado à mão (Em negociacao) ----
// Campos: quando (AAAA-MM-DD) ou remover=1; feito=1 registra "contato feito" antes de marcar o próximo.
router.post('/patrocinadores/:id/follow-up', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const row = await findSponsor(req.params.id);
  if (!row) return notFound(res);
  const url = `/patrocinadores/${row.id}`;
  const outreach = require('../services/outreach');
  const b = req.body;
  if (b.feito === '1') await sponsorsSvc.addEvent(row.id, req.user.id, 'followup', 'Contato feito');
  const date = b.remover === '1' ? null : (clean(b.outra, 10) || clean(b.quando, 10));
  if (b.remover !== '1' && !date) { await req.flash('error', 'Escolha a data do follow-up.'); return res.redirect(`${url}?abrir=followup`); }
  const r = await outreach.setFollowUp('sponsor', row.id, date, req.user.id);
  if (r.error) { await req.flash('error', r.error); return res.redirect(`${url}?abrir=followup`); }
  await audit(req, 'patrocinador.followup', 'sponsor', row.id, { para: r.date });
  await req.flash('ok', r.date ? `Follow-up marcado para ${r.date.split('-').reverse().slice(0, 2).join('/')}.` : 'Follow-up removido.');
  res.redirect(url);
}));

// Cota mudou: os entregáveis do plano acompanham (os personalizados ficam).
async function syncTier(sponsor, tier, user) {
  const r = await require('../services/plans').applyToSponsor(sponsor.id);
  await sponsorsSvc.addEvent(sponsor.id, user.id, 'entregavel', tier
    ? `Cota ${C.SPONSOR_TIERS[tier]}: ${r.added} entregável(is) do plano adicionado(s)${r.removed ? `, ${r.removed} do plano anterior retirado(s)` : ''}`
    : `Sem cota: ${r.removed} entregável(is) do plano retirado(s)`);
}

// ---- a mesma empresa em outro projeto ----
// "Abrir negociação também no Projeto 100": cria o contrato lá, em Prospecção, com os dados da empresa.
router.post('/patrocinadores/:id/tambem', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const scope = require('../services/scope');
  scope.assert(req, sponsor.project_id);
  const projectId = Number(req.body.project_id);
  if (!scope.canSee(req, projectId) || !projectId) return notFound(res); // projeto fora do recorte: como se não existisse
  const projectsSvc = require('../services/projects');
  const project = projectsSvc.get(projectId);
  const backUrl = `/patrocinadores/${sponsor.id}#outros-projetos`;
  if (!project || projectId === sponsor.project_id || !projectsSvc.has(project, 'patrocinio')) {
    await req.flash('error', project ? `${project.name} não trabalha com patrocinadores.` : 'Projeto não encontrado.');
    return res.redirect(backUrl);
  }
  const { companyId } = await companies.sync(sponsor.id); // garante a empresa (cadastro antigo pode não ter)
  const ja = await companies.participations(companyId, { pids: [projectId] });
  if (ja.length) {
    await req.flash('error', `${sponsor.company} já está no ${project.name} (${ja[0].stage_label}).`);
    return res.redirect(backUrl);
  }
  const cols = ['company_id', 'project_id', 'stage', 'owner_id', 'created_by', ...companies.COLUMNS];
  const { rows: [novo] } = await db.query(
    `INSERT INTO sponsors (${cols.join(', ')})
     SELECT $1, $2, 'prospect', $3, $3, ${companies.PAIRS.map(([c]) => `e.${c}`).join(', ')} FROM companies e WHERE e.id = $1 RETURNING id`,
    [companyId, projectId, req.user.id]);
  const origem = (projectsSvc.get(sponsor.project_id) || {}).name || 'outro projeto';
  await sponsorsSvc.addEvent(novo.id, req.user.id, 'criado', `Veio do cadastro do ${origem} por ${req.user.name}: a mesma empresa, agora no ${project.name}`);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'nota', `Negociação aberta também no ${project.name} por ${req.user.name}`);
  await audit(req, 'patrocinador.tambem_em_projeto', 'sponsor', novo.id, { de: sponsor.id, projeto: project.name });
  await req.flash('ok', `${sponsor.company} entrou no ${project.name}, em Prospecção. Próximo passo: registrar a abordagem.`);
  return res.redirect(`/patrocinadores/${novo.id}`);
}));

// ---- próximo passo guiado: a janela manda só os campos que faltam para a etapa; salva e, se der, muda a etapa ----
router.post('/patrocinadores/:id/avancar', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const b = req.body;
  const target = C.isSponsorStage(b.para) ? b.para : sponsor.stage;
  const next = { ...sponsor };
  let error = null;
  if ('tier' in b) next.tier = Object.prototype.hasOwnProperty.call(C.SPONSOR_TIERS, b.tier) ? b.tier : null;
  if ('value' in b) { const v = parseBRL(b.value); if (Number.isNaN(v)) error = 'Valor inválido. Use algo como 15.000,00.'; else next.value_cents = v; }
  if ('contact_name' in b) next.contact_name = clean(b.contact_name, 150) || null;
  if ('contact_phone' in b) next.contact_phone = clean(b.contact_phone, 40) || null;
  if ('contact_email' in b) { next.contact_email = clean(b.contact_email, 254).toLowerCase() || null; if (next.contact_email && !isEmail(next.contact_email)) error = error || 'E-mail do responsável inválido.'; }
  for (const f of ['paid_at', 'starts_on', 'ends_on']) {
    if (!(f in b)) continue;
    const d = parseInputDate(b[f]);
    if (Number.isNaN(d)) error = error || 'Data inválida.'; else next[f] = d;
  }
  const day = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v));
  if (!error && next.starts_on && next.ends_on && day(next.ends_on) < day(next.starts_on)) error = 'O fim da vigência não pode ser antes do início.';
  const reopen = `/patrocinadores/${sponsor.id}${STEP_MODAL[target] && target !== sponsor.stage ? `?abrir=${STEP_MODAL[target]}` : ''}`;
  const loss = target === 'perdido' ? lossFields(b) : {};
  if (!error && target === 'perdido' && sponsor.stage !== 'perdido' && lossMissing(loss)) {
    await req.flash('error', loss.loss_reason === 'outros' ? 'Em "Outros", conte em uma frase o que aconteceu.' : 'Para marcar como perdido, escolha o motivo.');
    return res.redirect(`/patrocinadores/${sponsor.id}?abrir=perda`);
  }
  if (error) { await req.flash('error', error); return res.redirect(reopen); }
  const missing = target === sponsor.stage ? [] : sponsorsSvc.missingFor(target, next);
  const stage = missing.length ? sponsor.stage : target;
  const before = await recordChanges.snapshot('sponsor', sponsor.id);
  await db.query(
    `UPDATE sponsors SET tier=$2, value_cents=$3, contact_name=$4, contact_phone=$5, contact_email=$6, paid_at=$7, starts_on=$8, ends_on=$9, stage=$10, loss_reason=$11, loss_note=$12, updated_at=now() WHERE id=$1`,
    [sponsor.id, next.tier, next.value_cents, next.contact_name, next.contact_phone, next.contact_email, next.paid_at, next.starts_on, next.ends_on, stage, stage === 'perdido' ? (loss.loss_reason || sponsor.loss_reason) : null, stage === 'perdido' ? (loss.loss_note || sponsor.loss_note || null) : null]);
  if (companies.COLUMNS.some((c) => c in b)) await companies.sync(sponsor.id); // contato é da empresa
  if (next.tier !== sponsor.tier) await syncTier(sponsor, next.tier, req.user);
  if (stage !== sponsor.stage) {
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'etapa', stageText(sponsor.stage, stage, loss));
    await audit(req, 'patrocinador.etapa', 'sponsor', sponsor.id, { de: sponsor.stage, para: stage });
  } else {
    await audit(req, 'patrocinador.editado', 'sponsor', sponsor.id);
  }
  await recordChanges.updated({ type: 'sponsor', before, actor: req.user });
  if (!missing.length && stage === 'negociacao' && sponsor.stage !== 'negociacao') {
    await req.flash('ok', 'Etapa: Em negociação.');
    return res.redirect(`/patrocinadores/${sponsor.id}?abrir=followup`);
  }
  if (missing.length) {
    await req.flash('error', `Salvo. Para mover para ${C.SPONSOR_STAGE_BY_KEY[target].label} falta: ${listJoin(missing)}.`);
    return res.redirect(reopen);
  }
  await req.flash('ok', stage !== sponsor.stage ? `Etapa: ${C.SPONSOR_STAGE_BY_KEY[stage].label}.` : 'Salvo.');
  res.redirect(back(sponsor.id));
}));

router.post('/patrocinadores/:id/nota', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const note = clean(req.body.nota, 1000);
  if (note) {
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'nota', note);
    await db.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
  }
  res.redirect(back(sponsor.id, '#timeline'));
}));

// ---- links públicos (media kit / formulário / portal) ----
router.post('/patrocinadores/:id/links', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const regenerate = req.body.regenerar === '1';
  await sponsorsSvc.ensureToken(sponsor, { regenerate });
  if (regenerate) await require('../services/sponsorSessions').revokeAll(sponsor.id);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'link', regenerate ? 'Novos links gerados (os anteriores deixaram de funcionar)' : 'Links do patrocinador gerados');
  await audit(req, regenerate ? 'patrocinador.links_regenerados' : 'patrocinador.links_gerados', 'sponsor', sponsor.id);
  await req.flash('ok', regenerate ? 'Novos links gerados. Os anteriores deixaram de funcionar.' : 'Links gerados.');
  res.redirect(back(sponsor.id, '#links'));
}));

// ---- briefing (a equipe também pode preencher/ajustar) ----
router.get('/patrocinadores/:id/briefing', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  res.render('sponsors/brief-edit', { title: `Briefing — ${sponsor.company}`, sponsor, brief: await sponsorsSvc.loadBrief(sponsor.id), error: null, goals: C.SPONSOR_GOALS });
}));

router.post('/patrocinadores/:id/briefing', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const { values, error } = sponsorsSvc.parseBrief(req.body);
  if (error) return res.status(400).render('sponsors/brief-edit', { title: `Briefing — ${sponsor.company}`, sponsor, brief: { ...values, landing_url: req.body.landing_url }, error, goals: C.SPONSOR_GOALS });
  await sponsorsSvc.saveBrief(sponsor.id, values);
  await db.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'briefing', `Briefing editado por ${req.user.name}`);
  await audit(req, 'patrocinador.briefing', 'sponsor', sponsor.id);
  await req.flash('ok', 'Briefing salvo.');
  res.redirect(back(sponsor.id, '#briefing'));
}));

// ---- episódios contemplados ----
router.post('/patrocinadores/:id/episodios', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const picks = []; const bookings = [];
  for (const [key, role] of Object.entries(req.body)) {
    const m = key.match(/^(role|booking)_(\d{1,9})$/);
    if (m && ['insercao', 'exclusivo'].includes(role)) (m[1] === 'role' ? picks : bookings).push([Number(m[2]), role]);
  }
  const settingsSvc = require('../services/settings');
  if (await settingsSvc.blockInsertion()) { // cada episódio/gravação escolhido junto com o que os outros patrocinadores já têm nele
    const names = { [sponsor.id]: sponsor.company };
    const check = async (rows, mine) => {
      for (const [id, role] of mine) {
        const others = rows.filter((r) => r.ref === id);
        others.forEach((o) => { names[o.sponsor_id] = o.company; });
        const err = settingsSvc.conflict([{ sponsor: sponsor.id, role }, ...others.map((o) => ({ sponsor: o.sponsor_id, role: o.role }))], names);
        if (err) return err;
      }
      return null;
    };
    const { rows: onEp } = await db.query('SELECT se.episode_id AS ref, se.sponsor_id, se.role, s.company FROM sponsor_episodes se JOIN sponsors s ON s.id = se.sponsor_id WHERE se.sponsor_id <> $1', [sponsor.id]);
    const { rows: onBk } = await db.query('SELECT b.guest_id AS ref, b.sponsor_id, b.role, s.company FROM sponsor_bookings b JOIN sponsors s ON s.id = b.sponsor_id WHERE b.sponsor_id <> $1', [sponsor.id]);
    const err = (await check(onEp, picks)) || (await check(onBk, bookings));
    if (err) { await req.flash('error', err); return res.redirect(back(sponsor.id, '#entregas')); }
  }
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM sponsor_episodes WHERE sponsor_id = $1', [sponsor.id]);
    for (const [episodeId, role] of picks) {
      await client.query('INSERT INTO sponsor_episodes (sponsor_id, episode_id, role) SELECT $1, id, $3 FROM episodes WHERE id = $2', [sponsor.id, episodeId, role]);
    }
    // reservas de gravações marcadas (convidados ainda sem episódio)
    await client.query('DELETE FROM sponsor_bookings WHERE sponsor_id = $1', [sponsor.id]);
    for (const [guestId, role] of bookings) {
      await client.query(`INSERT INTO sponsor_bookings (sponsor_id, guest_id, role) SELECT $1, g.id, $3 FROM guests g
                           WHERE g.id = $2 AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.guest_id = g.id)`, [sponsor.id, guestId, role]);
    }
    await client.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'episodios', `Episódios do patrocínio atualizados (${picks.length})`);
  await req.flash('ok', 'Episódios atualizados.');
  res.redirect(back(sponsor.id, '#episodios'));
}));

// ---- entregáveis ----
// Do plano (herdam título, descrição e quantidade; a equipe pode sobrescrever) ou só deste patrocinador (personalizados).
function parseDeliverable(body) {
  const qty = Number.parseInt(body.quantity, 10);
  const link = guestRules.normalizeUrl(body.link_url);
  return {
    kind: Object.prototype.hasOwnProperty.call(C.DELIVERABLE_KINDS, body.kind) ? body.kind : null,
    title: clean(body.title, 120) || null,
    description: clean(body.description, 500) || null,
    quantity: Number.isInteger(qty) && qty > 0 && qty < 1000 ? qty : null,
    status: Object.prototype.hasOwnProperty.call(C.DELIVERABLE_STATUSES, body.status) ? body.status : 'pendente',
    link_url: link.value || null,
    linkError: Boolean(link.error),
    notes: clean(body.notes, 500) || null,
  };
}

router.post('/patrocinadores/:id/entregaveis', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const d = parseDeliverable(req.body);
  if ((!d.kind && !d.title) || d.linkError) {
    await req.flash('error', d.linkError ? 'O link do entregável não parece válido.' : 'Escolha o tipo ou dê um nome ao entregável.');
    return res.redirect(back(sponsor.id, '#entregas'));
  }
  const { rows: [file] } = ['moldura', 'qr_code'].includes(d.kind)
    ? await db.query("SELECT id FROM sponsor_files WHERE sponsor_id = $1 AND kind = $2 AND status = 'pronto' ORDER BY id DESC LIMIT 1", [sponsor.id, d.kind === 'qr_code' ? 'qrcode' : 'moldura'])
    : { rows: [] };
  await db.query('INSERT INTO sponsor_deliverables (sponsor_id, kind, title, description, quantity, status, link_url, notes, file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [sponsor.id, d.kind, d.title, d.description, d.quantity, d.status, d.link_url, d.notes, file?.id || null]);
  await db.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'entregavel', `Entregável personalizado adicionado: ${d.title || C.DELIVERABLE_KINDS[d.kind]}${d.quantity ? ` (${d.quantity})` : ''}`);
  res.redirect(back(sponsor.id, '#entregas'));
}));

router.post('/patrocinadores/:id/entregaveis/:did', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor || !isIntId(req.params.did)) return notFound(res);
  if (req.body.status_only === '1') { // troca rápida de status na lista
    const st = Object.prototype.hasOwnProperty.call(C.DELIVERABLE_STATUSES, req.body.status) ? req.body.status : null;
    const { rowCount } = st ? await db.query('UPDATE sponsor_deliverables SET status = $3 WHERE id = $1 AND sponsor_id = $2', [req.params.did, sponsor.id, st]) : { rowCount: 0 };
    if (rowCount) await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'entregavel', `Entregável atualizado: ${C.DELIVERABLE_STATUSES[st]}`);
    return res.redirect(back(sponsor.id, '#entregas'));
  }
  const d = parseDeliverable(req.body);
  if (d.linkError) {
    await req.flash('error', 'O link do entregável não parece válido.');
    return res.redirect(back(sponsor.id, '#entregas'));
  }
  const { rows: [cur] } = await db.query(
    `SELECT d.*, pi.title AS plan_title, pi.description AS plan_description, pi.quantity AS plan_quantity FROM sponsor_deliverables d LEFT JOIN plan_items pi ON pi.id = d.plan_item_id
      WHERE d.id = $1 AND d.sponsor_id = $2`, [req.params.did, sponsor.id]);
  if (!cur) return notFound(res);
  let { title, description, quantity } = d;
  if (cur.plan_item_id) { // igual ao plano = herda (guarda nulo, para acompanhar mudanças do plano)
    if (req.body.restaurar === '1' || title === cur.plan_title) title = null;
    if (req.body.restaurar === '1' || description === cur.plan_description) description = null;
    if (req.body.restaurar === '1' || quantity === cur.plan_quantity) quantity = null;
  } else if (!title && !cur.kind) title = cur.title; // personalizado sem tipo precisa de nome
  await db.query('UPDATE sponsor_deliverables SET status = $3, quantity = $4, link_url = $5, notes = $6, title = $7, description = $8 WHERE id = $1 AND sponsor_id = $2',
    [cur.id, sponsor.id, d.status, quantity, d.link_url, d.notes, title, description]);
  await db.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'entregavel', req.body.restaurar === '1' ? 'Entregável voltou ao padrão do plano' : `Entregável atualizado: ${C.DELIVERABLE_STATUSES[d.status]}`);
  res.redirect(back(sponsor.id, '#entregas'));
}));

router.post('/patrocinadores/:id/entregaveis/:did/excluir', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor || !isIntId(req.params.did)) return notFound(res);
  await db.query('DELETE FROM sponsor_deliverables WHERE id = $1 AND sponsor_id = $2', [req.params.did, sponsor.id]);
  res.redirect(back(sponsor.id, '#entregas'));
}));

// Reaplica o plano da cota: traz de volta o que foi retirado e tira o que o plano não tem mais.
router.post('/patrocinadores/:id/plano', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const r = await require('../services/plans').applyToSponsor(sponsor.id);
  await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'entregavel', `Plano reaplicado: ${r.added} adicionado(s), ${r.removed} retirado(s)`);
  await req.flash('ok', r.added || r.removed ? `Plano reaplicado: ${r.added} entregável(is) adicionado(s), ${r.removed} retirado(s).` : 'Os entregáveis já estão iguais ao plano.');
  res.redirect(back(sponsor.id, '#entregas'));
}));

// ---- arquivos: envio (corpo cru, feito por fetch no painel), leitura e exclusão ----
const STAFF_KINDS = { moldura: ['image/png', 'image/jpeg', 'image/webp'], qrcode: ['image/png', 'image/jpeg', 'image/webp'], material: null };
router.post('/patrocinadores/:id/arquivo', requirePerm('sponsors.write'),
  express.raw({ type: () => true, limit: MAX_UPLOAD }),
  wrap(async (req, res) => {
    const sponsor = await findSponsor(req.params.id);
    if (!sponsor) return res.status(404).json({ ok: false, error: 'Patrocinador não encontrado.' });
    const kind = String(req.query.tipo || '');
    const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(STAFF_KINDS, kind)) return res.status(400).json({ ok: false, error: 'Tipo de arquivo inválido.' });
    if (STAFF_KINDS[kind] && !STAFF_KINDS[kind].includes(type)) return res.status(400).json({ ok: false, error: 'Envie uma imagem PNG, JPG ou WebP.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ ok: false, error: 'Arquivo vazio.' });
    const file = await sponsorsSvc.storeFile({
      sponsorId: sponsor.id, kind, buffer: req.body, filename: clean(req.query.nome, 150), contentType: type || 'application/octet-stream', replace: kind !== 'material',
    });
    const deliverableKind = { moldura: 'moldura', qrcode: 'qr_code' }[kind];
    if (deliverableKind) await db.query('UPDATE sponsor_deliverables SET file_id = $2 WHERE sponsor_id = $1 AND kind = $3', [sponsor.id, file.id, deliverableKind]);
    await db.query('UPDATE sponsors SET updated_at = now() WHERE id = $1', [sponsor.id]);
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'arquivo', `Arquivo enviado: ${kind}${file.filename ? ` (${file.filename})` : ''}`);
    res.json({ ok: true, id: file.id });
  }));

// Trazer do outro projeto: a mesma empresa já tem o material em outro contrato; copia os escolhidos para este.
router.post('/patrocinadores/:id/material/trazer', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  require('../services/scope').assert(req, sponsor.project_id);
  const mat = require('../services/sponsorMaterial');
  const ids = [].concat(req.body.arquivo || []);
  const r = await mat.copyFrom(sponsor, ids, { pids: req.scope.ids, userId: req.user.id });
  if (r.copied.length) {
    await sponsorsSvc.addEvent(sponsor.id, req.user.id, 'arquivo', `Material trazido do outro projeto por ${req.user.name}: ${r.copied.map((f) => f.filename || f.kind).join(', ')}`);
    await audit(req, 'patrocinador.material_trazido', 'sponsor', sponsor.id, { arquivos: r.copied.length });
  }
  const msg = r.copied.length
    ? `${r.copied.length} arquivo${r.copied.length > 1 ? 's' : ''} trazido${r.copied.length > 1 ? 's' : ''} do outro projeto.`
    : 'Nenhum arquivo foi trazido.';
  await req.flash(r.errors.length ? 'error' : 'ok', r.errors.length ? `${msg} Não deu para copiar: ${r.errors.join('; ')}` : msg);
  return res.redirect(back(sponsor.id, '#material'));
}));

router.get('/patrocinadores/:id/arquivos/:fid', requirePerm('sponsors.read'), wrap(async (req, res) => {
  if (!isIntId(req.params.id) || !isIntId(req.params.fid)) return notFound(res);
  const { rows: [file] } = await db.query('SELECT * FROM sponsor_files WHERE id = $1 AND sponsor_id = $2', [req.params.fid, req.params.id]);
  if (!file) return notFound(res);
  return sponsorsSvc.sendFile(res, file, { inline: req.query.baixar !== '1', req, maxSide: req.query.w === '320' ? 320 : 2000 }); // ?w=320: a miniatura da pasta
}));

router.post('/patrocinadores/:id/arquivos/:fid/excluir', requirePerm('sponsors.write'), wrap(async (req, res) => {
  if (!isIntId(req.params.id) || !isIntId(req.params.fid)) return notFound(res);
  const { rows: [file] } = await db.query('SELECT * FROM sponsor_files WHERE id = $1 AND sponsor_id = $2', [req.params.fid, req.params.id]);
  if (!file) return notFound(res);
  const t = await require('../services/trash').remove('sponsor_file', file.id, { user: req.user });
  await req.flash('ok', 'Arquivo na lixeira.', t && { undo: t.batch });
  await sponsorsSvc.addEvent(file.sponsor_id, req.user.id, 'arquivo', `Arquivo removido: ${file.kind}${file.filename ? ` (${file.filename})` : ''}`);
  res.redirect(back(file.sponsor_id, file.kind === 'audio' ? '#briefing' : '#material'));
}));

// ---- excluir ----
router.post('/patrocinadores/:id/excluir', requirePerm('sponsors.delete'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  await audit(req, 'patrocinador.excluido', 'sponsor', sponsor.id, { company: sponsor.company });
  const gone = await recordChanges.snapshot('sponsor', sponsor.id);
  // o que ainda ia entrar do patrocínio sai junto (finance.onSponsorDeleted) e volta se ele for restaurado
  const t = await require('../services/trash').remove('sponsor', sponsor.id, {
    user: req.user,
    extra: [{ table: 'fin_entries', where: "sponsor_id = $1 AND direction = 'entrada' AND status = 'previsto' AND source = 'patrocinio'", params: [sponsor.id] }],
  });
  await recordChanges.deleted({ type: 'sponsor', row: gone, actor: req.user });
  await req.flash('ok', `${sponsor.company} foi para a lixeira.`, t && { undo: t.batch });
  res.redirect('/patrocinadores');
}));

// ---- reuniões com patrocinador (Google Agenda em nome da conta do Pulso: convite e Meet pelo Google) ----
const meetings = require('../services/sponsorMeetings');
async function findMeeting(req) {
  if (!isIntId(req.params.id) || !isIntId(req.params.mid)) return {};
  const sponsor = await findSponsor(req.params.id);
  const m = sponsor && await meetings.get(req.params.mid);
  return m && m.sponsor_id === sponsor.id ? { sponsor, m } : {};
}
// Depois de uma ação: o que deu certo e, se o Google não aceitou, o motivo (a reunião fica guardada mesmo assim).
async function tellMeeting(req, r, ok) {
  if (r.error) return req.flash('error', r.error);
  const m = r.meeting;
  if (m.google_state === 'ok' || m.status === 'cancelada' && !m.google_error) return req.flash('ok', ok);
  return req.flash('error', `${ok.replace(/\.$/, '')}, mas ainda não foi para o Google: ${m.google_error || meetings.WAITING}`);
}

router.post('/patrocinadores/:id/reunioes', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const sponsor = await findSponsor(req.params.id);
  if (!sponsor) return notFound(res);
  const r = await meetings.create(sponsor.id, meetings.parseInput(req.body, sponsor), req.user);
  if (!r.error) await audit(req, 'patrocinador.reuniao_marcada', 'sponsor', sponsor.id, { reuniao: r.meeting.id });
  await tellMeeting(req, r, r.meeting && r.meeting.mode === 'meet' ? 'Reunião marcada: o convite com o Meet foi enviado.' : 'Reunião marcada: o convite foi enviado.');
  res.redirect(back(sponsor.id, '#reunioes'));
}));

router.post('/patrocinadores/:id/reunioes/:mid', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const { sponsor, m } = await findMeeting(req);
  if (!m) return notFound(res);
  const r = await meetings.update(m.id, meetings.parseInput(req.body, sponsor), req.user);
  if (!r.error) await audit(req, 'patrocinador.reuniao_alterada', 'sponsor', sponsor.id, { reuniao: m.id });
  await tellMeeting(req, r, 'Reunião atualizada: os convidados foram avisados.');
  res.redirect(back(sponsor.id, '#reunioes'));
}));

router.post('/patrocinadores/:id/reunioes/:mid/cancelar', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const { sponsor, m } = await findMeeting(req);
  if (!m) return notFound(res);
  const r = await meetings.cancel(m.id, req.user);
  if (!r.error) await audit(req, 'patrocinador.reuniao_cancelada', 'sponsor', sponsor.id, { reuniao: m.id });
  await tellMeeting(req, r, 'Reunião cancelada: os convidados foram avisados.');
  res.redirect(back(sponsor.id, '#reunioes'));
}));

router.post('/patrocinadores/:id/reunioes/:mid/meet', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const { sponsor, m } = await findMeeting(req);
  if (!m) return notFound(res);
  const r = await meetings.addMeet(m.id, req.user);
  await tellMeeting(req, r, 'Link do Meet criado e enviado aos convidados.');
  res.redirect(back(sponsor.id, '#reunioes'));
}));

router.post('/patrocinadores/:id/reunioes/:mid/tentar', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const { sponsor, m } = await findMeeting(req);
  if (!m) return notFound(res);
  await tellMeeting(req, await meetings.retry(m.id), 'Reunião enviada ao Google Agenda.');
  res.redirect(back(sponsor.id, '#reunioes'));
}));

router.post('/patrocinadores/:id/reunioes/:mid/resumo', requirePerm('sponsors.write'), wrap(async (req, res) => {
  const { sponsor, m } = await findMeeting(req);
  if (!m) return notFound(res);
  const r = await meetings.saveSummary(m.id, req.body.resumo_html, { source: 'manual', user: req.user });
  await req.flash(r.error ? 'error' : 'ok', r.error || (r.meeting.summary ? 'Resumo da reunião salvo.' : 'Resumo apagado.'));
  res.redirect(back(sponsor.id, `#reuniao-${m.id}`));
}));

module.exports = router;
