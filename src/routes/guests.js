const express = require('express');
const { userMessage } = require('../utils/userMessage');
const { can } = require('../permissions');
const db = require('../db/pool');
const config = require('../config');
const mailer = require('../services/mailer');
const guestsSvc = require('../services/guests');
const people = require('../services/people'); // identidade do convidado: a pessoa e as participacoes dela ficam iguais
const production = require('../services/production');
const reminders = require('../services/reminders');
const calendarInvites = require('../services/calendarInvites');
const recordingPlace = require('../services/recordingPlace');
const guestPhotos = require('../services/guestPhotos');
const bulk = require('../services/guestBulk');
const rules = require('../services/guestRules');
const tpl = require('../services/inviteTemplate');
const { audit } = require('../services/audit');
const recordChanges = require('../services/recordChanges');
const { requirePerm } = require('../middleware');
const { GUEST_STATUSES, STATUS_BY_KEY, isStatus, PROFILES, PROFILE_BY_KEY, CLICK_KINDS, LOSS_REASONS } = require('../constants');

// Texto do histórico ao mudar de etapa (Perdido leva o motivo).
const stageMessage = (from, to, g) => `Etapa: ${STATUS_BY_KEY[from].label} → ${STATUS_BY_KEY[to].label}${to === 'perdido' && g.loss_reason ? ` (motivo: ${LOSS_REASONS[g.loss_reason]}${g.loss_note ? `: “${g.loss_note}”` : ''})` : ''}`;
const lossFields = (b) => ({ loss_reason: Object.prototype.hasOwnProperty.call(LOSS_REASONS, b.loss_reason) ? b.loss_reason : null, loss_note: clean(b.loss_note, 500) || null });
const { wrap, isUuid, isIntId } = require('../utils/wrap');
const { clean, isEmail, parseInputDateTime, parseInputDate, firstName } = require('../utils/format');

const router = express.Router();

const wantsJson = (req) => (req.get('accept') || '').includes('application/json');
const notFound = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'Convidado não encontrado.' });
const flag = (v) => v === '1' || v === 'on' || v === 'true';

async function findGuest(id) {
  if (!isIntId(id)) return null;
  const { rows } = await db.query(
    'SELECT g.*, g.premiere_on::text AS premiere_on, u.name AS owner_name FROM guests g LEFT JOIN users u ON u.id = g.owner_id WHERE g.id = $1', [id]);
  return rows[0] || null;
}

// As listas do formulário seguem o recorte: a equipe que divide projeto com ela e os patrocinadores dos projetos dela.
async function formOptions(req) {
  const pids = require('../services/scope').idsOf(req);
  const users = await require('../services/team').activeUsers(req.scope.ids);
  const sponsors = await db.query("SELECT id, company FROM sponsors WHERE stage <> 'perdido' AND project_id = ANY($1::int[]) ORDER BY lower(company)", [pids]);
  return { owners: users.rows, sponsors: sponsors.rows, statuses: GUEST_STATUSES, profiles: PROFILES, stageHints: rules.STAGE_HINTS, lossReasons: LOSS_REASONS };
}

const formView = (res, status, locals) => res.status(status).render('guests/form', locals);

// Lê e valida o formulário. Devolve { values, error, pendingStage }.
// O formulário não envia foto: se só ela falta para a etapa escolhida, salva o resto sem mudar a etapa (pendingStage)
// e a página do convidado abre a janela da foto, que termina a mudança. No cadastro novo, quem confere é a rota.
async function parseGuestForm(body, guest = null) {
  const values = {
    name: clean(body.name, 150),
    email: clean(body.email, 254).toLowerCase(),
    phone: clean(body.phone, 40),
    instagram: rules.normalizeInstagram(body.instagram),
    profile: rules.normalizeProfile(body.profile),
    invite_reason: clean(body.invite_reason, 1000),
    reach: clean(body.reach, 20),
    company: clean(body.company, 150),
    job_title: clean(body.job_title, 150),
    positioning: clean(body.positioning, 1000),
    topic: clean(body.topic, 500),
    bio: clean(body.bio, 2000),
    notes: clean(body.notes, 4000),
    proposed_at: parseInputDateTime(body.proposed_at),
    premiere_on: parseInputDate(body.premiere_on),
    owner_id: isUuid(body.owner_id) ? body.owner_id : null,
    status: isStatus(body.status) ? body.status : 'prospect',
    gender: body.gender === 'f' ? 'f' : 'm',
    is_plural: flag(body.is_plural),
    scheduled_studio: flag(body.scheduled_studio),
    scheduled_hosts: flag(body.scheduled_hosts),
    scheduled_guest: flag(body.scheduled_guest),
    sponsor_id: isIntId(body.sponsor_id) ? Number(body.sponsor_id) : null,
    sponsor_relation: ['representante', 'indicado'].includes(body.sponsor_relation) ? body.sponsor_relation : null,
    ...lossFields(body),
  };
  if (values.status !== 'perdido') { values.loss_reason = null; values.loss_note = null; }
  if (!values.sponsor_id) values.sponsor_relation = null;
  else if (!values.sponsor_relation) values.sponsor_relation = 'indicado';
  let error = null;
  let pendingStage = null;
  if (values.name.length < 2) error = 'Informe o nome do convidado.';
  else if (!values.instagram) error = 'Informe o Instagram do convidado (ex.: @maria.souza).';
  else if (!values.profile) error = 'Escolha o perfil do convidado.';
  else if (values.email && !isEmail(values.email)) error = 'E-mail do convidado inválido.';
  else if (body.proposed_at && !values.proposed_at) error = 'Data/hora inválida.';
  else if (Number.isNaN(values.premiere_on)) error = 'Estreia prevista inválida.';
  if (!error && values.owner_id) {
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1 AND active', [values.owner_id]);
    if (!rowCount) error = 'Responsável inválido.';
  }
  if (!error && values.sponsor_id) {
    const { rowCount } = await db.query('SELECT 1 FROM sponsors WHERE id = $1', [values.sponsor_id]);
    if (!rowCount) error = 'Patrocinador inválido.';
  }
  if (!error) {
    // quem já está na etapa não é barrado ao editar outros dados
    const photo_key = !guest || guest.status === values.status ? 'ok' : guest.photo_key;
    const missing = rules.missingFor(values.status, { ...values, photo_key });
    if (missing.length && missing.every((m) => m === rules.PHOTO)) { pendingStage = values.status; values.status = guest.status; }
    else if (missing.length) error = rules.missingMessage(STATUS_BY_KEY[values.status].label, missing);
  }
  return { values, error, pendingStage };
}

// O formulário reexibe o que foi digitado (inclusive o que não passou na validação).
const echoValues = (body, values) => ({
  project_id: body.project_id || '', // campo Projeto (só em "Todos os projetos")
  ...values, instagram: body.instagram || '', profile: body.profile || '', proposed_at: body.proposed_at, premiere_on: body.premiere_on || '',
});

const COLUMNS = ['name', 'email', 'phone', 'instagram', 'profile', 'invite_reason', 'reach', 'company', 'job_title', 'positioning', 'topic', 'bio',
  'notes', 'proposed_at', 'premiere_on', 'owner_id', 'status', 'gender', 'is_plural', 'scheduled_studio', 'scheduled_hosts', 'scheduled_guest',
  'sponsor_id', 'sponsor_relation', 'loss_reason', 'loss_note'];
const NULLABLE = new Set(['email', 'phone', 'invite_reason', 'reach', 'company', 'job_title', 'positioning', 'topic', 'bio', 'notes', 'loss_reason', 'loss_note', 'premiere_on']);
const columnValues = (values) => COLUMNS.map((c) => (NULLABLE.has(c) ? values[c] || null : values[c]));

// ---- quadro / lista ----
// Os filtros da lista de convidados (busca, responsável, etapa, filtros combináveis e o recorte do projeto), em SQL.
// A lista e a planilha usam os mesmos: o que se baixa é o que se vê.
async function guestFilters(req, { view }) {
  const q = clean(req.query.q, 100);
  const owner = req.query.owner === 'eu' ? req.user.id : (isUuid(req.query.owner) ? req.query.owner : '');
  const status = isStatus(req.query.status) ? req.query.status : '';
  const where = [];
  const params = [];
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(g.name ILIKE $${params.length} OR g.email ILIKE $${params.length} OR g.instagram ILIKE $${params.length} OR g.company ILIKE $${params.length} OR g.topic ILIKE $${params.length})`);
  }
  if (owner) { params.push(owner); where.push(`g.owner_id = $${params.length}`); }
  if (status && view === 'lista') { params.push(status); where.push(`g.status = $${params.length}`); }
  // filtros combináveis (botão Filtros): campo + operador + valor, todos (E) ou qualquer um (OU)
  const ff = require('../services/filters'); const fieldsDef = require('../services/filterFields');
  const fields = await fieldsDef.guestFields(require('../services/scope').idsOf(req));
  const fctx = { userId: req.user.id };
  const fstate = ff.parse(req.query, fields, fctx);
  const fsql = ff.toSql(fstate, fields, params);
  if (fsql) where.push(fsql);
  require('../services/scope').where(req, where, params, 'g'); // só os projetos da pessoa, ou o escolhido no menu
  return { where, params, q, owner, status, fields, fstate };
}

// Planilha dos convidados com os filtros da tela (etapa, responsável, busca, filtros combináveis e projeto).
router.get('/convidados/exportar.csv', requirePerm('guests.write'), wrap(async (req, res) => {
  const { where, params } = await guestFilters(req, { view: 'lista' });
  const { rows } = await db.query(
    `SELECT g.*, u.name AS owner_name FROM guests g LEFT JOIN users u ON u.id = g.owner_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY lower(g.name) LIMIT 5000`, params);
  const multi = req.scope.multi;
  const projects = require('../services/projects');
  const header = ['Nome', 'Instagram', 'WhatsApp', 'E-mail', 'Perfil', 'Empresa', 'Cargo', 'Tema', 'Etapa', 'Responsável', 'Data da gravação', 'Motivo da perda', ...(multi ? ['Projeto'] : []), 'Cadastrado em'];
  const out = rows.map((g) => [g.name, g.instagram ? `@${g.instagram}` : '', fmt.phone(g.phone) || '', g.email || '', PROFILE_BY_KEY[g.profile]?.label || '', g.company || '', g.job_title || '', g.topic || '',
    STATUS_BY_KEY[g.status]?.label || g.status, g.owner_name || '', g.proposed_at ? fmt.formatDateTime(g.proposed_at) : '', g.loss_reason ? (LOSS_REASONS[g.loss_reason] || g.loss_reason) : '',
    ...(multi ? [projects.get(g.project_id)?.name || ''] : []), g.created_at ? fmt.formatDate(g.created_at) : '']);
  await audit(req, 'convidados.exportados', 'guest', null, { linhas: rows.length });
  const slug = req.scope.current ? `-${req.scope.current.slug}` : '';
  require('../utils/csv').send(res, `convidados${slug}-${require('../utils/csv').today()}.csv`, header, out);
}));

router.get('/convidados', requirePerm('guests.read'), wrap(async (req, res) => {
  const view = req.query.view === 'lista' ? 'lista' : 'quadro';
  const { where, params, q, owner, status, fields, fstate } = await guestFilters(req, { view });
  const ff = require('../services/filters'); const fieldsDef = require('../services/filterFields'); const fctx = { userId: req.user.id };
  const scope = require('../services/scope');
  const [{ rows: guests }, { rows: owners }, { rows: sponsors }] = await Promise.all([
    db.query(
      `SELECT g.id, g.name, g.instagram, g.profile, g.company, g.job_title, g.topic, g.status, g.proposed_at, g.invite_sent_at, g.invite_viewed_at,
              g.short_url, g.invite_token, g.owner_id, u.name AS owner_name, g.updated_at, g.loss_reason, g.origin,
              g.email, g.phone, g.reach, g.created_at, g.premiere_on, g.project_id
         FROM guests g LEFT JOIN users u ON u.id = g.owner_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY g.updated_at DESC LIMIT 500`, params),
    require('../services/team').activeUsers(req.scope.ids),
    can(req.user, 'guests.write') && view === 'lista' ? db.query("SELECT id, company FROM sponsors WHERE stage <> 'perdido' AND project_id = ANY($1::int[]) ORDER BY lower(company)", [scope.idsOf(req)]) : { rows: [] },
  ]);
  const outreach = require('../services/outreach');
  const outEval = await outreach.evaluateAll('guest', { ids: guests.filter((g) => [outreach.KINDS.guest.stage, outreach.KINDS.guest.manual].includes(g.status)).map((g) => g.id) });
  for (const g of guests) { const sm = outEval.get(g.id); if (sm) g.outreach = { ...outreach.describe(sm), state: sm.state, attempts: sm.attempts, manual: !!sm.manual }; }
  const followupCount = guests.filter((g) => g.outreach && outreach.NEEDS.has(g.outreach.state)).length;
  const followupOnly = req.query.followup === '1';
  const shown = followupOnly ? guests.filter((g) => g.outreach && outreach.NEEDS.has(g.outreach.state)) : guests;
  const columns = GUEST_STATUSES.map((s) => ({ ...s, guests: shown.filter((g) => g.status === s.key) }));
  let listed = shown; let pager = null;
  if (view === 'lista') {
    const { pageOf, paginate } = require('../utils/pager');
    const pg = pageOf(req, 100);
    ({ rows: listed, pager } = paginate(req, shown.slice(pg.offset, pg.offset + pg.limit), pg));
  }
  const filterUi = {
    entity: 'guest', action: '/convidados', keep: { view, q, owner: req.query.owner || '', status, followup: followupOnly ? '1' : '' },
    def: ff.clientDef(fields, fstate, fctx), count: fstate.filters.length, summary: ff.summary(fstate, fields, fctx),
    query: ff.toQuery(fstate, fctx), views: await fieldsDef.savedViews('guest', req.user.id),
    current: require('./savedFilters').cleanQuery('guest', req.originalUrl.split('?')[1] || ''), open: req.query.fa === '1',
  };
  const exportQuery = new URLSearchParams(Object.entries(req.query).filter(([k, v]) => !['view', 'pagina', 'page'].includes(k) && typeof v === 'string' && v)).toString();
  res.render('guests/index', { exportQuery, filterUi, cardUi: require('../services/cardFields').forList('convidados'), pager, total: shown.length, followupOnly, followupCount, lossReasons: LOSS_REASONS, sponsors, bulkStatuses: bulk.BULK_STATUSES, genders: [['m', 'Masculino'], ['f', 'Feminino']], profiles: PROFILES, title: 'Convidados', view, q, ownerFilter: req.query.owner || '', status, guests: listed, columns, owners, statuses: GUEST_STATUSES, profileLabels: PROFILE_BY_KEY });
}));

// ---- criar ----
router.get('/convidados/novo', requirePerm('guests.write'), wrap(async (req, res) => {
  formView(res, 200, {
    title: 'Novo convidado', guest: null, error: null, ...(await formOptions(req)),
    values: { owner_id: req.user.id, status: 'prospect', gender: 'm', is_plural: false, sponsor_id: isIntId(req.query.patrocinador) ? Number(req.query.patrocinador) : null, sponsor_relation: 'indicado' },
  });
}));

// ---- edição em massa (Lista): etapa, responsável, perfil, gênero e patrocinador. Antes de /convidados/:id ----
router.post('/convidados/em-massa', requirePerm('guests.write'), wrap(async (req, res) => {
  const back = '/convidados?view=lista';
  const { ids, changes, error } = await bulk.parse(req.body);
  if (error) { await req.flash('error', error); return res.redirect(back); }
  const { rows: beforeRows } = await db.query('SELECT * FROM guests WHERE id = ANY($1::int[])', [ids]);
  const result = await bulk.apply({ ids, changes, user: req.user });
  for (const before of beforeRows) await recordChanges.updated({ type: 'guest', before, actor: req.user });
  await audit(req, 'convidados.edicao_em_massa', 'guest', null, {
    selecionados: ids.length, atualizados: result.updated, etapa_nao_mudou: result.stageSkipped.length,
    mudancas: Object.keys(changes).filter((k) => !['owner_name', 'sponsor_name'].includes(k)),
  });
  const { text, tone } = bulk.summary(result);
  await req.flash(tone, text);
  res.redirect(back);
}));

// Convite da agenda: endereço do estúdio e duração gerais. Quem agenda edita daqui e escolhe se as gravações já marcadas mudam junto;
// o Google Agenda e o convite por e-mail se ajustam logo depois (kickOnWrite).
router.post('/convidados/:id/convite-agenda', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const address = clean(req.body.endereco, 300);
  if (!address) {
    await req.flash('error', 'Informe o endereço do estúdio.');
    return res.redirect(`/convidados/${guest.id}?abrir=convite-agenda`);
  }
  const minutes = Number(req.body.minutos);
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 720) {
    await req.flash('error', 'Duração inválida. Use de 15 a 720 minutos.');
    return res.redirect(`/convidados/${guest.id}?abrir=convite-agenda`);
  }
  const all = req.body.alcance === 'todas';
  await recordingPlace.beforeChange(all);
  await require('../services/googleCalendar').setRecordingMinutes(minutes);
  await require('../services/settings').set('lembrete_endereco', address);
  await audit(req, 'agenda.convite_editado', 'settings', null, { endereco: address, minutos: minutes, ja_marcadas: all });
  await req.flash('ok', all ? 'Convite da agenda salvo. Vale para as próximas gravações e para as já marcadas.' : 'Convite da agenda salvo. Vale para as próximas gravações; as já marcadas ficam como estavam.');
  res.redirect(`/convidados/${guest.id}`);
}));

router.post('/convidados', requirePerm('guests.write'), wrap(async (req, res) => {
  const parsed = await parseGuestForm(req.body);
  const { values } = parsed;
  const projectId = require('../services/scope').target(req, req.body); // o projeto escolhido no menu, ou o do campo Projeto
  const error = parsed.error || (projectId ? null : 'Escolha o projeto.');
  if (error) {
    return formView(res, 400, { title: 'Novo convidado', guest: null, error, values: echoValues(req.body, values), ...(await formOptions(req)) });
  }
  if (req.body.confirmar_duplicata !== '1') {
    const duplicates = await require('../services/duplicates').findFor('guest', { ...values, project_id: projectId });
    if (duplicates.length) return formView(res, 200, { title: 'Novo convidado', guest: null, error: null, duplicates, dupKind: 'guest', values: echoValues(req.body, values), ...(await formOptions(req)) });
  }
  const { rows: [guest] } = await db.query(
    `INSERT INTO guests (${COLUMNS.join(', ')}, created_by, project_id)
     VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(',')}, $${COLUMNS.length + 1}, $${COLUMNS.length + 2}) RETURNING id, photo_key`,
    [...columnValues(values), req.user.id, projectId]);
  // cadastro novo direto em Em agendamento/Agendado: sem foto, entra em Convite enviado e a janela da foto termina a mudança
  await people.sync(guest.id); // a pessoa nasce com o cadastro (ou passa a ter estes dados, se ja existia)
  const pendingStage = rules.missingFor(values.status, { ...values, photo_key: guest.photo_key }).includes(rules.PHOTO) ? values.status : null;
  if (pendingStage) await db.query("UPDATE guests SET status = 'convite_enviado' WHERE id = $1", [guest.id]);
  await guestsSvc.addEvent(guest.id, req.user.id, 'criado', `Convidado cadastrado por ${req.user.name}`);
  await production.syncFromGuest(guest.id, req.user.id); // já cadastrado como Gravado: o episódio nasce
  await audit(req, 'convidado.criado', 'guest', guest.id, { name: values.name });
  if (pendingStage) {
    await req.flash('error', `Convidado cadastrado. Para ir para ${STATUS_BY_KEY[pendingStage].label}, envie a foto.`);
    return res.redirect(`/convidados/${guest.id}?abrir=foto&para=${pendingStage}`);
  }
  await req.flash('ok', 'Convidado cadastrado. Agora é só gerar o link do convite.');
  res.redirect(`/convidados/${guest.id}`);
}));

// ---- detalhe ----
router.get('/convidados/:id', requirePerm('guests.read'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  require('../services/scope').assert(req, guest.project_id); // de outro projeto de que a pessoa não participa: 404
  const defaultMessage =
    `Olá, ${firstName(guest.name)}! Tudo bem?\n\nÉ um prazer convidar você para participar do ${require('../services/projects').publicName(guest.project_id)}.` +
    `${guest.topic ? ` Gostaríamos de conversar sobre: ${guest.topic}.` : ''}\n\nPreparamos um convite com todos os detalhes. É só clicar no botão abaixo e responder.`;
  const audiencePage = require('../services/audiencePage');
  const portalSvc = require('../services/guestPortal');
  const outreach = require('../services/outreach');
  const audience = require('../services/audience');
  const inStage = guest.status === outreach.KINDS.guest.stage;
  // Tudo o que a página lê e não depende de outra leitura sai junto (antes: ~12 consultas em fila). Só o portal espera o episódio.
  const [{ rows: events }, clicks, thread, linkedTasks, episode, { rows: bookings }, { rows: [linkedSponsor] }, { rows: [pl] },
    audPhotos, audPartners, reminderList, outHist, outKnown, outEval, audSettings, agendaInvite] = await Promise.all([
    db.query(
      `SELECT e.*, u.name AS user_name FROM guest_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.guest_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 200`, [guest.id]),
    guestsSvc.clickStats(guest.id),
    require('../services/comments').list('guest', guest.id),
    db.query("SELECT t.id, t.title, t.status, t.due_on, t.due_time, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.guest_id = $1 ORDER BY (t.status = 'feito'), t.due_on NULLS LAST", [guest.id]),
    db.query('SELECT id, number, status, youtube_url, spotify_url, project_id, format FROM episodes WHERE guest_id = $1', [guest.id]),
    db.query('SELECT b.role, s.id, s.company FROM sponsor_bookings b JOIN sponsors s ON s.id = b.sponsor_id WHERE b.guest_id = $1 ORDER BY s.company', [guest.id]),
    guest.sponsor_id ? db.query('SELECT id, company FROM sponsors WHERE id = $1', [guest.sponsor_id]) : { rows: [] },
    db.query("SELECT count(*)::int AS leads, count(*) FILTER (WHERE status = 'confirmado')::int AS confirmed FROM plateia_leads WHERE guest_id = $1", [guest.id]),
    guest.audience_enabled ? audiencePage.photos(guest.id) : null,
    guest.audience_enabled ? audiencePage.partners(guest.id) : null,
    reminders.forGuest(guest),
    outreach.history('guest', guest.id), outreach.knownAddresses('guest', guest.id, guest),
    (inStage || guest.status === outreach.KINDS.guest.manual) ? outreach.evaluateAll('guest', { ids: [guest.id] }) : new Map(),
    guest.audience_enabled ? audience.settings() : null,
    ['em_agendamento', 'agendado'].includes(guest.status) ? recordingPlace.general() : null,
  ]);
  // página da plateia do convidado: só faz sentido com ele aberto para plateia
  const pagePlateia = guest.audience_enabled ? {
    photos: audPhotos, partners: audPartners, max: audiencePage.MAX_PHOTOS,
    url: guest.audience_slug ? require('../services/publicUrl').publicUrl(guest.project_id, `/plateia/com/${guest.audience_slug}`) : null, arrival: audiencePage.timeLabel(guest.audience_arrival),
    arrivalInput: guest.audience_arrival ? String(guest.audience_arrival).slice(0, 5) : '',
    live: guest.status === 'agendado' && guest.proposed_at && new Date(guest.proposed_at) > new Date(),
  } : null;
  // portal do convidado: nasce com o episódio
  const pg = episode.rows[0] ? await portalSvc.byId(guest.id) : null;
  const pgContent = pg ? await portalSvc.content(pg) : null;
  const portalMod = (require('../services/projects').get(guest.project_id) || {}).modules || {};
  const portalTab = pg && portalMod.portal ? {
    g: pg, url: pg.portal_token ? portalSvc.url(pg.portal_token, pg.project_id) : null, c: pgContent, pending: pg.portal_enabled ? await portalSvc.pending(pg, pgContent) : [],
    channel: portalSvc.channelOf(pg), NOTIFY: portalSvc.NOTIFY, dayLabel: portalSvc.dayLabel, ytUrl: portalSvc.youtubeUrl(pg.portal_yt_channel),
    hasPhone: Boolean(require('../services/contacts').normalizeNumber(pg.phone)), hasEmail: isEmail(pg.email || ''),
  } : null;
  // Em outros projetos: onde mais esta pessoa está (só nos projetos de quem olha) e para onde ainda dá para convidar.
  const personId = await people.idOf(guest.id);
  // todos os projetos da pessoa que olha, não só o escolhido no menu: senão o bloco nunca mostraria o outro projeto
  const others = await people.participations(personId, { pids: req.scope.ids, exceptGuestId: guest.id });
  const projectsSvc = require('../services/projects');
  const invitable = req.scope.projects.filter((p) => p.id !== guest.project_id && projectsSvc.has(p, 'convidados')
    && !others.some((o) => o.project_id === p.id)).map((p) => ({ id: p.id, name: p.name }));
  const outSm = outEval.get(guest.id) || null;
  const epRow = episode.rows[0] || null;
  const studio = epRow && can(req.user, 'production.upload') ? await require('../services/studioLinks').panelState(epRow.id) : null;
  // Pauta: a partir de "Em agendamento" (a conversa já vai acontecer). Sem episódio ainda, ela mora no convidado.
  const pautaSvc = require('../services/pautas');
  const showPauta = !episode.rows.length && ['em_agendamento', 'agendado'].includes(guest.status);
  const pautaDocs = showPauta ? await pautaSvc.forOwner({ guestId: guest.id }) : [];
  for (const d of pautaDocs) if (d.id) { d.events = await pautaSvc.events(d.id); d.links = await require('../services/approvals').listFor({ pautaId: d.id }); }
  res.render('guests/show', {
    others, invitable,
    agendaInvite, agendaPlace: agendaInvite && recordingPlace.placeOf(guest, agendaInvite), inviteEmailOn: agendaInvite ? await calendarInvites.enabled() : false,
    pautaSvc, showPauta, pautaDocs, today: require('../services/tasks').todayISO(),
    studio: studio && studio.state === 'aguardando' ? studio : null,
    dupes: can(req.user, 'guests.write') ? await require('../services/duplicates').findFor('guest', guest, { excludeId: guest.id }) : [],
    followCtx: { kind: 'guest', active: guest.status === outreach.KINDS.guest.manual, sm: outSm && outSm.manual ? outSm : null, d: outSm && outSm.manual ? outreach.describe(outSm) : null, quick: outreach.quickDates(), today: require('../services/calendar').todayISO(), base: '/convidados', subjectId: guest.id, name: guest.name },
    outreachCtx: { kind: 'guest', sm: outSm && !outSm.manual ? outSm : null, d: outSm && !outSm.manual ? outreach.describe(outSm) : null, hist: outHist, known: outKnown, firstChannel: (outSm && outSm.lastChannel) || (guest.instagram ? 'instagram' : guest.phone ? 'whatsapp' : guest.email ? 'email' : 'instagram'), today: require('../services/calendar').todayISO(), CHANNELS: outreach.CHANNELS, RESULTS: outreach.RESULTS, base: '/convidados', subjectId: guest.id },
    reminderList, photoFrame: guestPhotos.FRAME,
    pagePlateia, portalTab, plateia: { ...pl, price: guest.audience_enabled ? audience.money(audience.priceOf(guest, audSettings)) : null, generalPrice: guest.audience_enabled ? audience.money(audSettings.priceCents) : null, storageReady: config.storageConfigured, canSeeLeads: can(req.user, 'audience.read') }, bookings, linkedSponsor: linkedSponsor || null, episodeStages: require('../constants').EPISODE_STATUSES,
    episode: episode.rows[0] || null, lossReasons: LOSS_REASONS, pendingStage: isStatus(req.query.para) ? req.query.para : null, storageReady: config.storageConfigured, openModal: ['contato', 'agenda', 'email', 'perda', 'foto', 'followup', 'convite-agenda'].includes(req.query.abrir) ? req.query.abrir : null,
    title: guest.name, guest, events, clicks, comments: thread, linkedTasks: linkedTasks.rows, clickKinds: CLICK_KINDS, profileLabels: PROFILE_BY_KEY,
    statuses: GUEST_STATUSES, statusInfo: STATUS_BY_KEY[guest.status],
    longUrl: guest.invite_token ? guestsSvc.longInviteUrl(guest.invite_token, guest.project_id) : null,
    defaultMessage, mailReady: config.mailConfigured, yourlsReady: config.yourlsConfigured,
  });
}));

// ---- editar ----
router.get('/convidados/:id/editar', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  // ?para=<etapa>: abre o cadastro já na etapa pretendida (usado quando faltam dados para mover)
  const target = isStatus(req.query.para) ? req.query.para : guest.status;
  const missing = rules.missingFor(target, guest);
  const notice = target !== guest.status && missing.length ? rules.missingMessage(STATUS_BY_KEY[target].label, missing) : null;
  formView(res, 200, { title: `Editar ${guest.name}`, guest, error: null, notice, values: { ...guest, status: target }, ...(await formOptions(req)) });
}));

router.post('/convidados/:id', requirePerm('guests.write'), require('../services/apiAccess').fullForm(
  'name email phone instagram profile invite_reason reach company job_title positioning topic bio notes proposed_at premiere_on owner_id status gender is_plural scheduled_studio scheduled_hosts scheduled_guest sponsor_id sponsor_relation'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const { values, error, pendingStage } = await parseGuestForm(req.body, guest);
  if (error) {
    return formView(res, 400, { title: `Editar ${guest.name}`, guest, error, values: echoValues(req.body, values), ...(await formOptions(req)) });
  }
  const before = await recordChanges.snapshot('guest', guest.id);
  await db.query(
    `UPDATE guests SET ${COLUMNS.map((c, i) => `${c}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`,
    [guest.id, ...columnValues(values)]);
  await people.sync(guest.id); // o que e identidade vale em todos os projetos da pessoa
  if (values.status !== guest.status) {
    await guestsSvc.addEvent(guest.id, req.user.id, 'status', stageMessage(guest.status, values.status, values));
  }
  if (guest.sponsor_id && guest.sponsor_id !== values.sponsor_id) { // trocou/tirou o patrocinador: a reserva automática sai
    await db.query('DELETE FROM sponsor_bookings WHERE guest_id = $1 AND sponsor_id = $2', [guest.id, guest.sponsor_id]);
  }
  await production.syncFromGuest(guest.id, req.user.id);
  await audit(req, 'convidado.editado', 'guest', guest.id);
  await recordChanges.updated({ type: 'guest', before, actor: req.user });
  if (pendingStage) {
    await req.flash('error', `Salvo. Para ir para ${STATUS_BY_KEY[pendingStage].label}, envie a foto.`);
    return res.redirect(`/convidados/${guest.id}?abrir=foto&para=${pendingStage}`);
  }
  await req.flash('ok', 'Convidado atualizado.');
  res.redirect(`/convidados/${guest.id}`);
}));

// Etapa que exige dados -> janela da página do convidado que pede só esses dados. Se só falta a foto, a janela da foto
// (que, depois do envio, termina a mudança de etapa).
const STEP_MODAL = { em_agendamento: 'contato', agendado: 'agenda', perdido: 'perda' };
const stepUrl = (id, target, missing) => (missing.length && missing.every((m) => m === rules.PHOTO)
  ? `/convidados/${id}?abrir=foto&para=${target}`
  : STEP_MODAL[target] ? `/convidados/${id}?abrir=${STEP_MODAL[target]}` : `/convidados/${id}/editar?para=${target}`);

// ---- a mesma pessoa em outro projeto ----
// "Convidar também para o Projeto 100": cria a participação lá, em Prospecção, com os dados da pessoa (ninguém digita de
// novo). Só para projeto de que quem pede participa, que usa Convidados, e onde a pessoa ainda não tem participação.
router.post('/convidados/:id/tambem', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const scope = require('../services/scope');
  scope.assert(req, guest.project_id);
  const projectId = Number(req.body.project_id);
  if (!scope.canSee(req, projectId) || !projectId) return notFound(res); // projeto fora do recorte: como se não existisse
  const projects = require('../services/projects');
  const project = projects.get(projectId);
  const back = `/convidados/${guest.id}#outros-projetos`;
  if (!project || projectId === guest.project_id || !projects.has(project, 'convidados')) {
    await req.flash('error', project ? `${project.name} não trabalha com convidados.` : 'Projeto não encontrado.');
    return res.redirect(back);
  }
  const { personId } = await people.sync(guest.id); // garante a pessoa (cadastro antigo pode não ter)
  const ja = await people.participations(personId, { pids: [projectId] });
  if (ja.length) {
    await req.flash('error', `${guest.name} já está no ${project.name} (${ja[0].stage_label}).`);
    return res.redirect(back);
  }
  const cols = ['person_id', 'project_id', 'status', 'owner_id', 'created_by', 'profile', ...people.COLUMNS];
  const { rows: [novo] } = await db.query(
    `INSERT INTO guests (${cols.join(', ')})
     SELECT $1, $2, 'prospect', $3, $3, $4, ${people.COLUMNS.map((c) => `p.${c}`).join(', ')} FROM people p WHERE p.id = $1 RETURNING id`,
    [personId, projectId, req.user.id, guest.profile]);
  const origem = (projects.get(guest.project_id) || {}).name || 'outro projeto';
  await guestsSvc.addEvent(novo.id, req.user.id, 'criado', `Veio do cadastro do ${origem} por ${req.user.name}: a mesma pessoa, agora no ${project.name}`);
  await guestsSvc.addEvent(guest.id, req.user.id, 'nota', `Convidado também para o ${project.name} por ${req.user.name}`);
  await audit(req, 'convidado.tambem_em_projeto', 'guest', novo.id, { de: guest.id, projeto: project.name });
  await req.flash('ok', `${guest.name} entrou no ${project.name}, em Prospecção. Próximo passo: registrar a abordagem.`);
  return res.redirect(`/convidados/${novo.id}`);
}));

// ---- mudar etapa (formulário ou arrastar no quadro) ----
router.post('/convidados/:id/status', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return wantsJson(req) ? res.status(404).json({ ok: false }) : notFound(res);
  if (!isStatus(req.body.status)) return wantsJson(req) ? res.status(400).json({ ok: false, error: 'Etapa inválida' }) : res.status(400).send('Etapa inválida');
  const target = req.body.status;
  const missing = target === guest.status ? [] : rules.missingFor(target, guest);
  if (missing.length) {
    const message = rules.missingMessage(STATUS_BY_KEY[target].label, missing);
    const editUrl = stepUrl(guest.id, target, missing);
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: message, missing, editUrl });
    await req.flash('error', message);
    return res.redirect(editUrl);
  }
  if (target !== guest.status) {
    await db.query('UPDATE guests SET status = $2, updated_at = now() WHERE id = $1', [guest.id, target]);
    await guestsSvc.addEvent(guest.id, req.user.id, 'status', stageMessage(guest.status, target, guest));
    await production.syncFromGuest(guest.id, req.user.id);
    await audit(req, 'convidado.etapa', 'guest', guest.id, { de: guest.status, para: target });
  }
  // entrou em Em agendamento: pergunta quando falar de novo, para o convidado não ficar esquecido
  const askFollowUp = target === 'em_agendamento' && guest.status !== 'em_agendamento';
  if (wantsJson(req)) return res.json({ ok: true, ...(askFollowUp ? { goto: `/convidados/${guest.id}?abrir=followup` } : {}) });
  await req.flash('ok', 'Etapa atualizada.');
  return res.redirect(`/convidados/${guest.id}${askFollowUp ? '?abrir=followup' : ''}`);
}));

// ---- próximo passo guiado: salva só os campos da janela e, se der, muda a etapa ----
// Campos aceitos: contato (email/phone), agenda (proposed_at + confirmações, com agenda=1) e perda (loss_reason/loss_note, com perda=1).
// Remarcar (nova data) exige confirmar de novo; sem as três confirmações o convidado volta para Em agendamento.
const fmt = require('../utils/format');
const fmtWhen = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(d);

router.post('/convidados/:id/avancar', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const b = req.body;
  const target = isStatus(b.para) ? b.para : guest.status;
  const next = { ...guest };
  let error = null;
  if ('email' in b) { next.email = clean(b.email, 254).toLowerCase() || null; if (next.email && !isEmail(next.email)) error = 'E-mail do convidado inválido.'; }
  if ('phone' in b) next.phone = clean(b.phone, 40) || null;
  if (b.agenda === '1') {
    const at = parseInputDateTime(b.proposed_at);
    if (!at) error = error || 'Informe a data e a hora da gravação.';
    else next.proposed_at = at;
    next.scheduled_studio = flag(b.scheduled_studio);
    next.scheduled_hosts = flag(b.scheduled_hosts);
    next.scheduled_guest = flag(b.scheduled_guest);
  }
  if (b.perda === '1') Object.assign(next, lossFields(b));
  const modal = STEP_MODAL[target];
  const backUrl = `/convidados/${guest.id}${modal && target !== guest.status ? `?abrir=${modal}` : ''}`;
  if (error) { await req.flash('error', error); return res.redirect(backUrl); }

  let status = guest.status;
  const missing = target === guest.status ? [] : rules.missingFor(target, next);
  if (target !== guest.status && !missing.length) status = target;
  // a agenda caiu (remarcou sem as três confirmações): volta para Em agendamento
  if (status === 'agendado' && rules.agendaMissing(next).length) status = 'em_agendamento';

  await db.query(
    `UPDATE guests SET email=$2, phone=$3, proposed_at=$4, scheduled_studio=$5, scheduled_hosts=$6, scheduled_guest=$7,
            loss_reason=$9, loss_note=$10, status=$8, updated_at=now() WHERE id=$1`,
    [guest.id, next.email, next.phone, next.proposed_at, next.scheduled_studio, next.scheduled_hosts, next.scheduled_guest, status,
      status === 'perdido' ? next.loss_reason : null, status === 'perdido' ? next.loss_note : null]);
  if ('email' in b || 'phone' in b) await people.sync(guest.id); // contato e da pessoa
  if (status === guest.status) await require('../services/reminders').syncGuest(guest.id); // remarcou em Agendado: refaz os lembretes
  const moved = b.agenda === '1' && guest.proposed_at && next.proposed_at && guest.proposed_at.getTime() !== next.proposed_at.getTime();
  if (moved) await guestsSvc.addEvent(guest.id, req.user.id, 'agenda', `Gravação remarcada: ${fmtWhen(guest.proposed_at)} → ${fmtWhen(next.proposed_at)}`);
  else if (b.agenda === '1' && !guest.proposed_at) await guestsSvc.addEvent(guest.id, req.user.id, 'agenda', `Data da gravação: ${fmtWhen(next.proposed_at)}`);
  if (status !== guest.status) {
    await guestsSvc.addEvent(guest.id, req.user.id, 'status', stageMessage(guest.status, status, next));
    await production.syncFromGuest(guest.id, req.user.id);
    await audit(req, 'convidado.etapa', 'guest', guest.id, { de: guest.status, para: status });
  } else {
    await audit(req, 'convidado.editado', 'guest', guest.id);
  }
  if (missing.length) {
    await req.flash('error', `Salvo. ${rules.missingMessage(STATUS_BY_KEY[target].label, missing)}`);
    return res.redirect(stepUrl(guest.id, target, missing));
  }
  if (status === 'em_agendamento' && guest.status === 'agendado') await req.flash('error', 'Gravação remarcada. Falta confirmar a nova data com estúdio, hosts e convidado para voltar a Agendado.');
  else await req.flash('ok', status !== guest.status ? `Etapa: ${STATUS_BY_KEY[status].label}.` : 'Salvo.');
  res.redirect(`/convidados/${guest.id}${status === 'em_agendamento' && guest.status !== 'em_agendamento' && guest.status !== 'agendado' ? '?abrir=followup' : ''}`);
}));


// ---- follow-up marcado à mão (Em agendamento) ----
// Campos: quando (AAAA-MM-DD) ou remover=1; feito=1 registra "contato feito" antes de marcar o próximo.
router.post('/convidados/:id/follow-up', requirePerm('guests.write'), wrap(async (req, res) => {
  const row = await findGuest(req.params.id);
  if (!row) return notFound(res);
  const url = `/convidados/${row.id}`;
  const outreach = require('../services/outreach');
  const b = req.body;
  if (b.feito === '1') await guestsSvc.addEvent(row.id, req.user.id, 'followup', 'Contato feito');
  const date = b.remover === '1' ? null : (clean(b.outra, 10) || clean(b.quando, 10));
  if (b.remover !== '1' && !date) { await req.flash('error', 'Escolha a data do follow-up.'); return res.redirect(`${url}?abrir=followup`); }
  const r = await outreach.setFollowUp('guest', row.id, date, req.user.id);
  if (r.error) { await req.flash('error', r.error); return res.redirect(`${url}?abrir=followup`); }
  await audit(req, 'convidado.followup', 'guest', row.id, { para: r.date });
  await req.flash('ok', r.date ? `Follow-up marcado para ${r.date.split('-').reverse().slice(0, 2).join('/')}.` : 'Follow-up removido.');
  res.redirect(url);
}));

// ---- zerar o aceite: o convidado volta para Prospecção, o contador de aceites e a resposta são apagados ----
// Serve para aceite por engano, clique de teste ou de quem se arrependeu. Quem já tem gravação marcada não passa por aqui.
router.post('/convidados/:id/zerar-aceite', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const back = `/convidados/${guest.id}`;
  if (['agendado', 'gravado'].includes(guest.status)) {
    await req.flash('error', `${guest.name} já tem gravação marcada (${STATUS_BY_KEY[guest.status].label}). Cancele a gravação antes de zerar o aceite.`);
    return res.redirect(back);
  }
  const { rowCount: clicks } = await db.query("DELETE FROM invite_clicks WHERE guest_id = $1 AND kind = 'aceitar'", [guest.id]);
  await db.query("UPDATE guests SET status = 'prospect', responded_at = NULL, rsvp_message = NULL, updated_at = now() WHERE id = $1", [guest.id]);
  await guestsSvc.addEvent(guest.id, req.user.id, 'status',
    `Aceite zerado por ${req.user.name}: ${clicks} clique(s) apagado(s)${guest.status !== 'prospect' ? `; etapa ${STATUS_BY_KEY[guest.status].label} → Prospecção` : ''}`);
  await production.syncFromGuest(guest.id, req.user.id);
  await audit(req, 'convidado.aceite_zerado', 'guest', guest.id, { de: guest.status, cliques: clicks });
  await req.flash('ok', `Aceite zerado. ${firstName(guest.name)} voltou para Prospecção.`);
  res.redirect(back);
}));

// ---- lembretes da gravação: enviar pelo WhatsApp (marca como enviado e abre a conversa) ou marcar à mão ----
const backTo = (req, fallback) => { const v = String(req.body.voltar || ''); return /^\/(?!\/)[\w\-/?=&#.%]*$/.test(v) ? v : fallback; };
// "enviado": primeira vez (clicar de novo não soma). "reenviado": mandou outra vez. O link do WhatsApp é um <a> comum (data-mark-sent):
// o navegador abre a conversa sozinho e o registro vai em segundo plano por aqui (responde JSON). Sem JavaScript, o "Já enviei" é um formulário.
router.post('/convidados/:id/lembretes/:kind/:acao(enviado|reenviado)', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest || !reminders.KINDS[req.params.kind]) return wantsJson(req) ? res.status(404).json({ ok: false }) : notFound(res);
  const back = backTo(req, `/convidados/${guest.id}#lembretes`);
  const item = (await reminders.forGuest(guest)).find((r) => r.kind === req.params.kind);
  if (!item) {
    if (wantsJson(req)) return res.status(409).json({ ok: false, error: 'Esse lembrete não vale mais (a gravação mudou ou já passou).' });
    await req.flash('error', 'Esse lembrete não vale mais (a gravação mudou ou já passou).');
    return res.redirect(back);
  }
  const again = req.params.acao === 'reenviado';
  await reminders.markSent(guest.id, item.kind, req.user, { again });
  if (wantsJson(req)) return res.json({ ok: true });
  await req.flash('ok', `Lembrete de ${item.label.toLowerCase()} marcado como ${again ? 'reenviado' : 'enviado'}.`);
  res.redirect(back);
}));

// ---- anotação na linha do tempo ----
router.post('/convidados/:id/nota', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const note = clean(req.body.nota, 1000);
  if (note) {
    await guestsSvc.addEvent(guest.id, req.user.id, 'nota', note);
    await db.query('UPDATE guests SET updated_at = now() WHERE id = $1', [guest.id]);
  }
  res.redirect(`/convidados/${guest.id}#timeline`);
}));

// ---- link do convite (token + YOURLS) ----
router.post('/convidados/:id/convite', requirePerm('guests.invite'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const regenerate = req.body.regenerar === '1';
  const result = await guestsSvc.generateInvite(guest, req.user.id, { regenerate });
  await audit(req, regenerate ? 'convite.regenerado' : 'convite.gerado', 'guest', guest.id, { short: result.shortUrl });
  if (result.warning) await req.flash('error', `Link do convite criado, mas o encurtador falhou: ${result.warning}. Você pode usar o link completo ou tentar de novo.`);
  else await req.flash('ok', regenerate ? 'Novo link gerado. O link anterior deixou de funcionar.' : 'Link do convite gerado.');
  res.redirect(`/convidados/${guest.id}#convite`);
}));

// Formato do convite (mesa | plateia) e o texto "Por que você" que aparece no topo dele.
router.post('/convidados/:id/convite/ajustes', requirePerm('guests.write'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const format = req.body.invite_format === 'plateia' ? 'plateia' : 'mesa';
  const why = String(req.body.invite_why || '').replace(/\r\n?/g, '\n').trim().slice(0, 600) || null;
  await db.query('UPDATE guests SET invite_format = $2, invite_why = $3, updated_at = now() WHERE id = $1', [guest.id, format, why]);
  const changed = [format !== guest.invite_format && `formato: ${format === 'plateia' ? 'com plateia' : 'de mesa'}`, (why || null) !== (guest.invite_why || null) && (why ? 'texto "Por que você" atualizado' : 'texto "Por que você" retirado')].filter(Boolean);
  if (changed.length) await guestsSvc.addEvent(guest.id, req.user.id, 'convite_ajustado', `Convite: ${changed.join(', ')}`);
  await audit(req, 'convite.ajustado', 'guest', guest.id, { format, why: Boolean(why) });
  await req.flash('ok', 'Convite atualizado. Veja como ficou em "Ver convite".');
  res.redirect(`/convidados/${guest.id}#convite`);
}));

// ---- prévia do convite (mesmo HTML que o convidado vê, sem botões ativos) ----
router.get('/convidados/:id/previa', requirePerm('guests.read'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const rendered = await guestsSvc.renderInvite(guest, { preview: true });
  res.set(tpl.publicHeaders("'self'")).type('html').send(rendered.html);
}));

// ---- enviar por e-mail (Brevo) ----
router.post('/convidados/:id/enviar', requirePerm('guests.invite'), wrap(async (req, res) => {
  let guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  const back = `/convidados/${guest.id}#convite`;
  if (!guest.email) {
    await req.flash('error', 'Cadastre o e-mail do convidado antes de enviar.');
    return res.redirect(back);
  }
  const message = clean(req.body.mensagem, 2000);
  if (!message) {
    await req.flash('error', 'Escreva a mensagem do e-mail.');
    return res.redirect(back);
  }
  const invite = await guestsSvc.generateInvite(guest, req.user.id); // garante token + link curto
  guest = await findGuest(guest.id);
  const rendered = await guestsSvc.renderInvite(guest);
  const subject = clean(req.body.assunto, 200) || rendered.subject;
  try {
    await mailer.sendGuestInvite({
      to: guest.email, guestName: guest.name, subject, message,
      url: invite.shortUrl || invite.longUrl, replyTo: req.user.email,
    });
  } catch (err) {
    await req.flash('error', userMessage(err, 'O e-mail não saiu. Confira o endereço e tente de novo; se continuar, copie o link e mande pelo WhatsApp.', { log: 'Falha ao enviar convite' }));
    return res.redirect(back);
  }
  await db.query(
    `UPDATE guests SET invite_sent_at = now(),
            status = CASE WHEN status = 'prospect' THEN 'convite_enviado' ELSE status END, updated_at = now() WHERE id = $1`, [guest.id]);
  await guestsSvc.addEvent(guest.id, req.user.id, 'convite_enviado', `Convite enviado por e-mail para ${guest.email}`);
  await audit(req, 'convite.enviado', 'guest', guest.id, { to: guest.email });
  await req.flash('ok', `Convite enviado para ${guest.email}.`);
  res.redirect(back);
}));

// ---- excluir ----
router.post('/convidados/:id/excluir', requirePerm('guests.delete'), wrap(async (req, res) => {
  const guest = await findGuest(req.params.id);
  if (!guest) return notFound(res);
  await audit(req, 'convidado.excluido', 'guest', guest.id, { name: guest.name });
  const gone = await recordChanges.snapshot('guest', guest.id);
  const t = await require('../services/trash').remove('guest', guest.id, {
    user: req.user,
    states: [{ table: 'fin_entries', where: 'guest_id = $1 AND episode_id IS NULL AND auto_key IS NOT NULL', params: [guest.id] }],
    before: () => require('../services/finance').onGuestDeleted(guest.id),
  });
  await recordChanges.deleted({ type: 'guest', row: gone, actor: req.user });
  await req.flash('ok', `${guest.name} foi para a lixeira.`, t && { undo: t.batch });
  res.redirect('/convidados');
}));

module.exports = router;
