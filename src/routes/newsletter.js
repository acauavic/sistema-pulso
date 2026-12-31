// Studio > Blog > Newsletter: a edição da semana (montar, revisar, enviar, resultado), os assinantes, o crescimento e o envio.
// Quem vê: newsletter.read. Montar e testar: newsletter.write. Aprovar e enviar: newsletter.approve. Assinantes: newsletter.subscribers.
// Remetente, senha de envio e blocos de inscrição: newsletter.manage. Entra antes de routes/blog.js (que tem /blog/:id).
const dns = require('dns').promises;
const express = require('express');
const db = require('../db/pool');
const nl = require('../services/newsletter');
const issues = require('../services/newsletterIssues');
const send = require('../services/newsletterSend');
const R = require('../services/newsletterRender');
const blog = require('../services/blog');
const projects = require('../services/projects');
const scope = require('../services/scope');
const comments = require('../services/comments');
const csv = require('../utils/csv');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { can } = require('../permissions');
const { wrap, isIntId } = require('../utils/wrap');
const { parseInputDateTime, formatDateTime, isEmail } = require('../utils/format');

const router = express.Router();
const TABS = ['montar', 'revisar', 'enviar', 'resultado'];
// Interruptor: o formulário manda "0" (campo escondido) e, ligado, também "1" (a caixa). Sem o campo, não mexe.
const flag = (v) => (v === undefined ? undefined : [].concat(v).includes('1'));
const pidOf = (req) => scope.idsOf(req).find((id) => projects.has(projects.get(id), 'blog')) || null;
const none = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'A newsletter faz parte do blog, e o projeto escolhido não tem blog. Troque de projeto no menu.' });
const withProject = (req, res, next) => { req.nlPid = pidOf(req); return req.nlPid ? next() : none(res); };
async function issueOf(req, res) {
  const i = isIntId(req.params.id) ? await issues.get(Number(req.params.id)) : null;
  if (!i || i.project_id !== req.nlPid) { res.status(404).render('error', { title: 'Não encontrado', message: 'Edição não encontrada.' }); return null; }
  return i;
}
const perms = (req) => ({ write: can(req.user, 'newsletter.write', req.nlPid), approve: can(req.user, 'newsletter.approve', req.nlPid), subs: can(req.user, 'newsletter.subscribers', req.nlPid), manage: can(req.user, 'newsletter.manage', req.nlPid) });
const pct = (v, digits = 0) => (v == null ? '—' : `${Number(v).toFixed(digits).replace('.', ',')}%`);
const common = (req) => ({ nlPerms: perms(req), pct, blogUrl: blog.base(), ISSUE_STATUS: issues.STATUS });
// Uma ação da edição: faz, registra e volta para a aba certa. Erro esperado (err.expose) vira aviso na tela.
const act = (perm, name, tab, fn) => [requirePerm(perm), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  try { const msg = await fn(issue, req); await audit(req, `newsletter.${name}`, 'newsletter_issue', issue.id); if (msg) await req.flash('ok', msg); } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  res.redirect(`/blog/newsletter/${issue.id}?aba=${tab}`);
})];

// ---------------------------------------------------------------- visão geral
router.get('/blog/newsletter', requirePerm('newsletter.read'), withProject, wrap(async (req, res) => {
  const pid = req.nlPid;
  const [list, counts, growth, cfg, nextEp] = await Promise.all([issues.list([pid], { limit: 12 }), nl.counts(pid), nl.growth(pid, 30), nl.config(pid), issues.nextEpisode(pid)]);
  const sent = list.filter((i) => i.status === 'enviada').slice(0, 4); const stats = Object.fromEntries(await Promise.all(sent.map(async (i) => [i.id, await issues.stats(i.id)])));
  const avg = (k) => { const v = Object.values(stats).map((s) => s[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const open = list.find((i) => ['montagem', 'aprovada', 'pronta', 'enviando', 'pausada'].includes(i.status)) || null;
  res.render('newsletter/index', { title: 'Newsletter', tab: 'newsletter', ...common(req), list, counts, growth: growth.filter((g) => g.confirmed).slice(0, 5), cfg, nextEp, open, stats, avgOpen: avg('open_rate'), avgClick: avg('click_rate'),
    TEMPLATES: issues.TEMPLATES, titleOf: issues.titleOf, ready: cfg.ready && cfg.live, today: issues.today() });
}));
router.post('/blog/newsletter', requirePerm('newsletter.write'), withProject, wrap(async (req, res) => {
  try {
    const i = await issues.create({ projectId: req.nlPid, template: String(req.body.modelo || 'semana'), sendOn: String(req.body.dia || ''), userId: req.user.id });
    await audit(req, 'newsletter.criada', 'newsletter_issue', i.id);
    return res.redirect(`/blog/newsletter/${i.id}`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); return res.redirect('/blog/newsletter'); }
}));

// ---------------------------------------------------------------- assinantes
router.get('/blog/newsletter/assinantes', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const filter = ['todos', 'ativos', 'pendentes', 'quietos', 'sairam'].includes(req.query.f) ? req.query.f : 'todos'; const q = String(req.query.q || '').slice(0, 80); const page = Math.max(1, Number.parseInt(req.query.pagina, 10) || 1);
  const [data, counts, profiles] = await Promise.all([nl.list(req.nlPid, { filter, q, page }), nl.counts(req.nlPid), nl.profiles(req.nlPid)]);
  res.render('newsletter/subscribers', { title: 'Assinantes', tab: 'assinantes', ...common(req), ...data, counts, profiles, filter, q, page, STATUS: nl.STATUS, SOURCES: nl.SOURCES, PROFILES: nl.PROFILES, reading: nl.reading, subscribeUrl: nl.url('/newsletter') });
}));
router.get('/blog/newsletter/assinantes.csv', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const filter = ['todos', 'ativos', 'pendentes', 'quietos', 'sairam'].includes(req.query.f) ? req.query.f : 'todos'; const rows = await nl.exportRows(req.nlPid, filter); const d = (x) => (x ? formatDateTime(x) : '');
  await audit(req, 'newsletter.assinantes_exportados', 'newsletter', null, { filtro: filter, linhas: rows.length });
  csv.send(res, `assinantes-newsletter-${csv.today()}.csv`, ['E-mail', 'Situação', 'Veio de', 'Perfil', 'Pediu em', 'Confirmou em', 'Saiu em', 'Última abertura', 'Último clique'],
    rows.map((r) => [r.email, nl.STATUS[r.status][0], nl.SOURCES[r.source] || r.source, nl.PROFILES[r.profile] || '', d(r.created_at), d(r.confirmed_at), d(r.unsubscribed_at), d(r.last_open_at), d(r.last_click_at)]));
}));
// Incluir alguém pelo painel só manda o pedido de confirmação: a pessoa entra na lista quando ela mesma confirmar.
router.post('/blog/newsletter/assinantes', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const r = await nl.subscribe({ projectId: req.nlPid, email: req.body.email, source: 'painel' });
  if (r.error) await req.flash('error', r.error);
  else { await audit(req, 'newsletter.assinante_convidado', 'newsletter_subscriber', r.sub.id); await req.flash('ok', r.action === 'ja' ? 'Esse e-mail já está na lista.' : `Pedido de confirmação enviado para ${r.sub.email}. A pessoa entra na lista quando confirmar.`); }
  res.redirect('/blog/newsletter/assinantes');
}));
const subOf = async (req, res) => { const s = isIntId(req.params.id) ? await nl.get(Number(req.params.id)) : null; if (!s || s.project_id !== req.nlPid) { res.status(404).render('error', { title: 'Não encontrado', message: 'Assinante não encontrado.' }); return null; } return s; };
router.get('/blog/newsletter/assinantes/:id', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const sub = await subOf(req, res); if (!sub) return;
  const post = sub.source_post_id ? await blog.get(sub.source_post_id) : null;
  res.render('newsletter/subscriber', { title: sub.email, tab: 'assinantes', ...common(req), sub, post, timeline: await nl.timeline(sub), STATUS: nl.STATUS, SOURCES: nl.SOURCES, PROFILES: nl.PROFILES, REASONS: nl.REASONS });
}));
router.get('/blog/newsletter/assinantes/:id/dados.json', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const sub = await subOf(req, res); if (!sub) return;
  await audit(req, 'newsletter.dados_baixados', 'newsletter_subscriber', sub.id);
  res.set({ 'Content-Disposition': `attachment; filename="dados-assinante-${sub.id}.json"`, 'Cache-Control': 'no-store' }).json({ assinante: sub, edicoes: await nl.timeline(sub) });
}));
router.post('/blog/newsletter/assinantes/:id/apagar', requirePerm('newsletter.subscribers'), withProject, wrap(async (req, res) => {
  const sub = await subOf(req, res); if (!sub) return;
  await nl.erase(sub); await audit(req, 'newsletter.dados_apagados', 'newsletter_subscriber', sub.id);
  await req.flash('ok', 'Dados apagados. Fica uma linha sem nome, só para os números das edições continuarem certos.');
  res.redirect(`/blog/newsletter/assinantes/${sub.id}`);
}));

// ---------------------------------------------------------------- crescimento
router.get('/blog/newsletter/crescimento', requirePerm('newsletter.read'), withProject, wrap(async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.dias)) ? Number(req.query.dias) : 30; const pid = req.nlPid;
  const [growth, posts, refs, cohorts, cfg] = await Promise.all([nl.growth(pid, days), nl.topPosts(pid), nl.topRefs(pid), nl.cohorts(pid), nl.config(pid)]);
  res.render('newsletter/growth', { title: 'Crescimento', tab: 'crescimento', ...common(req), growth, posts, refs, cohorts, cfg, days, AFTER: nl.AFTER, subscribeUrl: nl.url('/newsletter') });
}));
router.post('/blog/newsletter/crescimento', requirePerm('newsletter.manage'), withProject, wrap(async (req, res) => {
  const b = req.body; let patch = {};
  if (b.bloco) patch = { form: { key: String(b.bloco), on: flag(b.ligado), title: b.titulo, text: b.texto } };
  else if (b.parte === 'depois') patch = { after: b.depois, after_url: b.endereco, after_seconds: b.segundos };
  else if (b.parte === 'boas-vindas') patch = { welcome: flag(b.ligado), welcome_text: b.texto };
  const r = await nl.setConfig(req.nlPid, patch);
  require('./blogPublic').forgetNewsletter();
  if (r.error) await req.flash('error', r.error); else { await audit(req, 'newsletter.configurada', 'newsletter', null, { parte: b.bloco || b.parte }); await req.flash('ok', 'Salvo. Vale no blog em até um minuto.'); }
  res.redirect('/blog/newsletter/crescimento');
}));

// ---------------------------------------------------------------- envio (remetente, senha e saúde)
const quick = (p) => Promise.race([p, new Promise((resolve) => { setTimeout(() => resolve(null), 3000).unref(); })]).catch(() => null);
async function health(pid, cfg) {
  const out = []; const dom = String(cfg.from_email || '').split('@')[1];
  if (cfg.passwordLost) out.push({ level: 'trava', title: 'A senha de envio guardada não abre mais', text: 'O segredo do servidor mudou. Cole a senha SMTP de novo em Editar.' });
  out.push(cfg.ready ? { level: 'ok', title: 'Remetente e senha de envio cadastrados', text: `${cfg.from_name} <${cfg.from_email}>` } : { level: 'atencao', title: 'Falta cadastrar o remetente ou a senha de envio', text: 'Sem isso, nada sai: os e-mails ficam em modo de teste.' });
  out.push(cfg.live ? { level: 'ok', title: 'Envio de verdade ligado', text: 'Confirmações, boas-vindas e edições saem para as pessoas.' } : { level: 'atencao', title: 'Modo de teste', text: 'Nada sai para as pessoas. Ligue "Enviar de verdade" quando estiver tudo conferido.' });
  if (dom && !require('../config').mailDryRun) { // em desenvolvimento e nos testes, nada de consulta para fora
    const [dmarc, mx] = await Promise.all([quick(dns.resolveTxt(`_dmarc.${dom}`)), quick(dns.resolveMx(dom))]);
    const policy = (dmarc || []).map((t) => t.join('')).find((t) => /^v=DMARC1/i.test(t));
    out.push(policy ? { level: /p=none/i.test(policy) ? 'atencao' : 'ok', title: 'Política do domínio (DMARC)', text: /p=none/i.test(policy) ? 'Está em "só observar". Depois de algumas semanas sem problema, vale subir para "quarentena".' : 'Publicada e protegendo o domínio.' }
      : { level: 'atencao', title: 'Política do domínio (DMARC) não encontrada', text: `O Gmail exige um registro em _dmarc.${dom} de quem envia em volume.` });
    out.push(mx && mx.length ? { level: 'ok', title: 'O domínio recebe e-mail', text: 'Resposta de leitor chega a alguém.' } : { level: 'atencao', title: 'O domínio não recebe e-mail', text: `Quem responder a ${cfg.from_email} recebe erro. Crie o redirecionamento no Cloudflare.` });
  }
  const settings = require('../services/settings'); const lastEvent = await settings.get('newsletter_sns_ultimo');
  if (!cfg.sns_topic) out.push({ level: 'atencao', title: 'Falta o tópico do aviso', text: 'Sem o tópico do SNS cadastrado em Editar, o Studio recusa todo aviso de devolução e reclamação.' });
  else out.push(lastEvent ? { level: 'ok', title: 'O SES está avisando o Studio', text: `Último aviso em ${formatDateTime(new Date(lastEvent))}.` } : { level: 'atencao', title: 'O SES ainda não avisou nenhum evento', text: 'Sem o aviso, devolução e reclamação não chegam aqui. A lista de bloqueio do próprio SES continua protegendo.' });
  const { rows: [r] } = await db.query(`SELECT count(*) FILTER (WHERE d.status IN ('aceito', 'entregue', 'devolvido', 'reclamou'))::int AS sent, count(*) FILTER (WHERE d.status = 'devolvido')::int AS bounced, count(*) FILTER (WHERE d.status = 'reclamou')::int AS complained
    FROM newsletter_sends d JOIN newsletter_issues i ON i.id = d.issue_id WHERE i.project_id = $1 AND d.sent_at > now() - interval '30 days'`, [pid]);
  if (r.sent) { const b = (r.bounced / r.sent) * 100; const c = (r.complained / r.sent) * 100;
    out.push({ level: b > send.BOUNCE_LIMIT || c > send.COMPLAINT_LIMIT ? 'trava' : 'ok', title: 'Devoluções e reclamações em 30 dias', text: `${pct(b, 1)} voltaram e ${pct(c, 2)} marcaram como spam. O envio pausa sozinho acima de ${send.BOUNCE_LIMIT}% e ${String(send.COMPLAINT_LIMIT).replace('.', ',')}%.` }); }
  return out;
}
router.get('/blog/newsletter/envio', requirePerm('newsletter.manage'), withProject, wrap(async (req, res) => {
  const cfg = await nl.config(req.nlPid);
  res.render('newsletter/sending', { title: 'Envio da newsletter', tab: 'envio', ...common(req), cfg, health: await health(req.nlPid, cfg), open: nl.accepting(cfg), webhook: `${require('../config').appBaseUrl || ''}/webhooks/ses`, sns: await require('../services/settings').get('newsletter_sns') });
}));
router.post('/blog/newsletter/envio', requirePerm('newsletter.manage'), withProject, wrap(async (req, res) => {
  const b = req.body; let patch;
  if (b.parte === 'ligar') patch = { live: flag(b.ligado) === true };
  else if (b.parte === 'tirar-senha') patch = { clear_pass: true, live: false };
  else patch = { from_name: b.nome, from_email: b.email, reply_to: b.responder, smtp_user: b.usuario, smtp_pass: b.senha || undefined, smtp_host: b.servidor || undefined, config_set: b.conjunto, sns_topic: b.topico, per_second: b.por_segundo };
  if (patch.live) { const cfg = await nl.config(req.nlPid); if (!cfg.ready) { await req.flash('error', 'Cadastre o remetente, o usuário e a senha de envio antes de ligar.'); return res.redirect('/blog/newsletter/envio'); } }
  const r = await nl.setConfig(req.nlPid, patch);
  require('./blogPublic').forgetNewsletter(); // ligar ou desligar o envio abre ou fecha as inscrições no blog
  if (r.error) await req.flash('error', r.error); else { await audit(req, 'newsletter.envio_configurado', 'newsletter', null, { parte: b.parte || 'dados' }); await req.flash('ok', b.parte === 'ligar' ? (patch.live ? 'Envio de verdade ligado.' : 'Modo de teste: nada sai para as pessoas.') : 'Dados do envio salvos.'); }
  return res.redirect('/blog/newsletter/envio');
}));
router.post('/blog/newsletter/envio/testar', requirePerm('newsletter.manage'), withProject, wrap(async (req, res) => {
  const s = await nl.smtp(req.nlPid); const v = await send.engine.verify(s);
  if (!v.ok) { await req.flash('error', v.error); return res.redirect('/blog/newsletter/envio'); }
  const m = R.simple({ title: 'O envio está funcionando', paragraphs: ['Este é um teste do envio da newsletter do pulso.news. Se ele chegou na caixa de entrada, está tudo certo.'], footer: R.footNote('Enviado pelo Health Scale Studio, a pedido de quem está configurando o envio.') });
  try { const out = await send.engine.send({ ...s, live: true }, { to: req.user.email, subject: 'Teste do envio da newsletter', ...m, tags: { kind: 'teste' } }); await req.flash('ok', out.dry ? 'Usuário e senha conferidos. Falta o remetente para mandar o e-mail de teste.' : `Usuário e senha conferidos, e o teste saiu para ${req.user.email}.`); }
  catch (err) { console.error('[newsletter] teste do envio:', err.message); await req.flash('error', 'O SES aceitou o usuário e a senha, mas recusou o e-mail. Confira se o remetente é de um domínio verificado no SES.'); }
  return res.redirect('/blog/newsletter/envio');
}));

// ---------------------------------------------------------------- a edição
router.get('/blog/newsletter/:id', requirePerm('newsletter.read'), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  const sent = ['enviando', 'pausada', 'enviada'].includes(issue.status);
  const tab = TABS.includes(req.query.aba) ? req.query.aba : sent ? 'resultado' : issue.status === 'pronta' ? 'enviar' : issue.status === 'aprovada' ? 'enviar' : 'montar';
  const locals = { title: issues.titleOf(issue), tab: 'newsletter', ...common(req), issue, itab: tab, titleOf: issues.titleOf, locked: issues.LOCKED.includes(issue.status), TYPES: R.TYPES, THEMES: Object.keys(R.THEMES), TRIGGERS: issues.TRIGGERS, AUDIENCES: issues.AUDIENCES };
  if (tab === 'montar') { const data = await issues.catalog(issue, { options: true }); Object.assign(locals, { data, blanks: Object.fromEntries(Object.keys(R.TYPES).map((t) => [t, R.blank(t)])) }); }
  if (tab === 'revisar') Object.assign(locals, { mark: issues.hashOf(issue), checks: await issues.checks(issue), thread: await comments.list('newsletter', issue.id) });
  if (tab === 'enviar') { const cfg = await nl.config(issue.project_id); const counts = {}; for (const k of Object.keys(issues.AUDIENCES)) counts[k] = await issues.audienceCount(issue.project_id, k);
    Object.assign(locals, { cfg, counts, stats: sent ? await issues.stats(issue.id) : null, ready: cfg.ready && cfg.live, blocking: issues.blocking(await issues.checks(issue)).length }); }
  if (tab === 'resultado') { const [s, avg, blocks, links, hours, prov, exits] = await Promise.all([issues.stats(issue.id), issues.average(issue), issues.blockClicks(issue.id), issues.linkClicks(issue.id), issues.hours(issue), issues.providers(issue.id), issues.exits(issue.id)]);
    Object.assign(locals, { s, avg, blocks, links, hours, prov, exits, insights: issues.insights({ s, avg, blocks, prov }) }); }
  res.render('newsletter/issue', locals);
}));
// A prévia: o e-mail como vai sair, num documento só dele (estilo na própria tag não cabe na regra de segurança do painel).
router.get('/blog/newsletter/:id/previa', requirePerm('newsletter.read'), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  if (req.query.texto === '1') { const b = await issues.build(issue); return res.type('text/plain; charset=utf-8').send(R.personalize(b.text, { link: (n) => b.links[n - 1]?.url || '', web: '', prefs: '', unsub: '', pollYes: '', pollNo: '' })); }
  res.set({ 'Content-Security-Policy': "default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'", 'X-Frame-Options': 'SAMEORIGIN' });
  return res.type('html').send(issue.html && issues.LOCKED.includes(issue.status) ? await issues.publicHtml(issue) : await issues.preview(issue));
}));
router.post('/blog/newsletter/:id/salvar', requirePerm('newsletter.write'), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  try {
    let blocks; try { blocks = req.body.blocos === undefined ? undefined : JSON.parse(String(req.body.blocos)); } catch { return res.status(400).json({ ok: false, error: 'Os blocos chegaram incompletos. Recarregue a página.' }); }
    // Duas pessoas (ou duas abas) na mesma edição: quem salva em cima de uma versão que já mudou não apaga o trabalho do outro.
    if (req.body.versao && req.body.versao !== new Date(issue.updated_at).toISOString()) return res.status(409).json({ ok: false, conflict: true, error: 'Esta edição foi mudada por outra pessoa ou em outra aba. Recarregue a página para ver a versão atual: o que você mudou depois disso não foi salvo.' });
    const r = await issues.save(issue, { subject: req.body.assunto, preheader: req.body.previa, blocks, sendOn: req.body.dia }, req.user.id);
    const list = await issues.checks(r.issue);
    return res.json({ ok: true, status: r.issue.status, back: r.back, versao: new Date(r.issue.updated_at).toISOString(), blocking: issues.blocking(list).length, warnings: list.filter((c) => c.level === 'atencao').length, ids: r.issue.blocks.map((b) => b.id) });
  } catch (err) { if (!err.expose) throw err; return res.status(409).json({ ok: false, error: err.message }); }
}));
router.post('/blog/newsletter/:id/ia', requirePerm('newsletter.write'), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  const r = await issues.suggest(issue, String(req.body.campo || ''));
  return r.error ? res.status(r.status || 400).json({ ok: false, error: r.error }) : res.json({ ok: true, opcoes: r.opcoes });
}));
router.post('/blog/newsletter/:id/teste', ...act('newsletter.write', 'teste', 'revisar', async (issue, req) => {
  const to = String(req.body.email || req.user.email).trim().toLowerCase();
  if (!isEmail(to)) throw Object.assign(new Error('Confira o e-mail do teste.'), { expose: true });
  const out = await send.sendTest(issue, to);
  return out.dry ? 'Teste montado. O envio está em modo de teste, então ele não saiu de verdade: ligue em Blog > Envio.' : `Teste enviado para ${to}.`;
}));
router.post('/blog/newsletter/:id/tirar-fora', ...act('newsletter.write', 'ajustada', 'revisar', async (issue, req) => {
  const data = await issues.catalog(issue); const live = (id) => data.posts[id] && data.posts[id].live;
  await issues.save(issue, { blocks: issue.blocks.map((b) => ({ ...b, post_id: b.post_id && !live(b.post_id) ? null : b.post_id, post_ids: b.post_ids ? b.post_ids.filter(live) : b.post_ids })) }, req.user.id);
  return 'As notícias que não estão no ar saíram da edição.';
}));
router.post('/blog/newsletter/:id/aprovar', ...act('newsletter.approve', 'aprovada', 'enviar', async (issue, req) => { await issues.approve(issue, req.user, String(req.body.marca || '') || null); return 'Edição aprovada. Agora escolha quando ela sai.'; }));
router.post('/blog/newsletter/:id/desaprovar', ...act('newsletter.approve', 'desaprovada', 'montar', async (issue) => { await issues.unapprove(issue); return 'A edição voltou para a montagem.'; }));
router.post('/blog/newsletter/:id/armar', ...act('newsletter.approve', 'pronta', 'enviar', async (issue, req) => {
  const cfg = await nl.config(issue.project_id);
  if (!(cfg.ready && cfg.live)) throw Object.assign(new Error('O envio está em modo de teste. Ligue "Enviar de verdade" em Blog > Envio antes de deixar a edição pronta.'), { expose: true });
  const at = req.body.quando === 'hora' ? parseInputDateTime(String(req.body.em || '')) : null;
  const i = await issues.arm(issue, { trigger: String(req.body.quando || ''), scheduledAt: at, audience: String(req.body.publico || 'todos') });
  if (i.trigger === 'agora') await send.triggerTick();
  return i.trigger === 'agora' ? 'O envio começou.' : i.trigger === 'hora' ? `Pronta. Sai em ${formatDateTime(i.scheduled_at)}.` : 'Pronta. Sai quando o episódio for finalizado, com os links.';
}));
router.post('/blog/newsletter/:id/desarmar', ...act('newsletter.approve', 'desarmada', 'enviar', async (issue) => { await issues.disarm(issue); return 'O envio foi cancelado. A edição continua aprovada.'; }));
router.post('/blog/newsletter/:id/pausar', ...act('newsletter.approve', 'pausada', 'enviar', async (issue) => { await send.pause(issue); return 'Envio pausado. Quem já recebeu não recebe de novo ao retomar.'; }));
router.post('/blog/newsletter/:id/retomar', ...act('newsletter.approve', 'retomada', 'enviar', async (issue) => {
  if (!send.engine.can(await nl.smtp(issue.project_id))) throw Object.assign(new Error('O envio continua desligado ou sem senha. Ligue em Blog > Envio e retome depois.'), { expose: true });
  await send.resume(issue); return 'O envio continua de onde parou.';
}));
router.post('/blog/newsletter/:id/reenviar', ...act('newsletter.approve', 'reenviada', 'enviar', async (issue, req) => {
  const n = await send.requeue(issue, req.body.quais === 'incerto' ? 'incerto' : 'erro');
  return n ? `${n} ${n === 1 ? 'pessoa voltou' : 'pessoas voltaram'} para a fila.` : 'Ninguém para reenviar: quem falhou já saiu da lista.';
}));
router.post('/blog/newsletter/:id/cancelar', ...act('newsletter.approve', 'cancelada', 'enviar', async (issue) => { await issues.cancel(issue); return 'Edição cancelada. O que ainda estava na fila não sai.'; }));
router.post('/blog/newsletter/:id/excluir', requirePerm('newsletter.write'), withProject, wrap(async (req, res) => {
  const issue = await issueOf(req, res); if (!issue) return;
  const { rowCount } = await issues.remove(issue);
  if (rowCount) { await audit(req, 'newsletter.excluida', 'newsletter_issue', issue.id); await req.flash('ok', 'Edição apagada.'); return res.redirect('/blog/newsletter'); }
  await req.flash('error', 'Só dá para apagar uma edição que ainda não saiu.'); return res.redirect(`/blog/newsletter/${issue.id}`);
}));

module.exports = router;
