// A newsletter para o público, dentro do blog (blog.podcastpulso.com): assinar, confirmar, preferências, sair, a edição no
// navegador e os endereços que contam clique e abertura. Tudo funciona sem JavaScript: os formulários são envios comuns.
// Quem monta este roteador é o routes/blogPublic.js, que empresta a moldura das páginas (`page`), o 404 e o envio de imagem.
const express = require('express');
const db = require('../db/pool');
const nl = require('../services/newsletter');
const issues = require('../services/newsletterIssues');
const send = require('../services/newsletterSend');
const { wrap } = require('../utils/wrap');

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const TOKEN = ':token([0-9a-z.]{2,60}[A-Za-z0-9_-]{22})';
const BOT = /bot|crawler|spider|preview|headless|python|curl|wget/i;
// Para onde o botão "abrir meu e-mail" leva, pelo domínio do endereço.
const INBOX = [[/^(gmail|googlemail)\.com$/, 'Abrir o Gmail', (from) => `https://mail.google.com/mail/u/0/#search/from%3A${encodeURIComponent(from)}+in%3Aanywhere+newer_than%3A1d`],
  [/^(outlook|hotmail|live|msn)\./, 'Abrir o Outlook', () => 'https://outlook.live.com/mail/0/'], [/^(yahoo|ymail)\./, 'Abrir o Yahoo Mail', () => 'https://mail.yahoo.com/'], [/^(icloud|me|mac)\.com$/, 'Abrir o iCloud Mail', () => 'https://www.icloud.com/mail']];
const inboxOf = (email, from) => { const dom = String(email).split('@')[1] || ''; const hit = INBOX.find(([re]) => re.test(dom)); return hit ? { label: hit[1], url: hit[2](from || 'pulso.news') } : null; };

module.exports = ({ page, notFound, image, HEADERS }) => {
  const router = express.Router({ caseSensitive: true });
  const form = express.urlencoded({ extended: false, limit: '8kb' });
  const fresh = (req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); next(); };
  const view = (req, res, name, locals) => page(req, res, name, { noindex: true, current: 'newsletter', ...locals });
  const subOf = (kind) => wrap(async (req, res, next) => { req.sub = await nl.byToken(kind, req.params.token); return req.sub && req.sub.project_id === req.blogProject.id ? next() : notFound(req, res); });
  const lastIssue = async (pid) => (await db.query("SELECT slug, subject, to_char(send_on, 'YYYY-MM-DD') AS day FROM newsletter_issues WHERE project_id = $1 AND status = 'enviada' AND slug IS NOT NULL ORDER BY sent_at DESC LIMIT 8", [pid])).rows;

  // ---------------------------------------------------------------- assinar
  router.get('/newsletter', wrap(async (req, res) => {
    const past = await lastIssue(req.blogProject.id); const o = nl.has(nl.SOURCES, req.query.o) ? req.query.o : 'pagina';
    return page(req, res, 'newsletter', { title: 'Newsletter', desc: 'Toda sexta, o episódio novo do Pulso e as notícias da saúde que mudam o trabalho de quem cuida. Grátis, um e-mail por semana.', current: 'newsletter',
      past, origin: o, ref: typeof req.query.r === 'string' ? req.query.r.slice(0, 80) : '', error: '', email: '' });
  }));
  router.post('/newsletter/assinar', fresh, form, wrap(async (req, res) => {
    const b = req.body || {};
    if (b.site) return res.redirect(303, '/newsletter'); // campo-isca: gente não vê e não preenche
    const r = await nl.subscribe({ projectId: req.blogProject.id, email: b.email, source: b.origem, postId: b.post, ref: b.ref, ip: req.ip });
    if (r.error) { res.status(422); return view(req, res, 'newsletter', { title: 'Newsletter', past: await lastIssue(req.blogProject.id), origin: nl.has(nl.SOURCES, b.origem) ? b.origem : 'pagina', ref: '', error: r.error, email: String(b.email || '').slice(0, 254), noindex: true }); }
    return res.redirect(303, nl.links(r.sub).thanks);
  }));
  router.get(`/newsletter/obrigado/${TOKEN}`, fresh, subOf('t'), wrap(async (req, res) => {
    const cfg = await nl.config(req.sub.project_id);
    return view(req, res, 'nl-thanks', { title: 'Falta confirmar', sub: req.sub, token: req.params.token, inbox: inboxOf(req.sub.email, cfg.from_email), PROFILES: nl.PROFILES, sent: req.query.reenviado === '1', saved: req.query.perfil === '1' });
  }));
  router.post(`/newsletter/reenviar/${TOKEN}`, fresh, subOf('t'), wrap(async (req, res) => {
    if (req.sub.status === 'pendente') await nl.subscribe({ projectId: req.sub.project_id, email: req.sub.email, ip: req.ip });
    return res.redirect(303, `/newsletter/obrigado/${req.params.token}?reenviado=1`);
  }));
  // O endereço da página de obrigado (tipo "t") qualquer um consegue digitando o e-mail de outra pessoa. Por isso ele só serve para
  // dizer o perfil de quem AINDA não confirmou. Depois de confirmar, vale o endereço "k", que só quem abriu o e-mail recebe.
  router.post(`/newsletter/perfil/${TOKEN}`, fresh, form, wrap(async (req, res) => {
    const done = req.body.de === 'confirmado'; const sub = await nl.byToken(done ? 'k' : 't', req.params.token);
    if (!sub || sub.project_id !== req.blogProject.id) return notFound(req, res);
    if (!sub.profile && sub.status === (done ? 'ativo' : 'pendente')) await nl.setProfile(sub, String(req.body.perfil || ''));
    return res.redirect(303, `/newsletter/${done ? 'confirmado' : 'obrigado'}/${req.params.token}?perfil=1`);
  }));

  // ---------------------------------------------------------------- confirmar
  // Abrir o endereço só mostra o botão; confirmar é o envio do formulário. Filtro de e-mail de empresa e de hospital abre todo link
  // antes da pessoa: se abrir bastasse, o filtro confirmaria por ela (e por quem digitou o e-mail de um terceiro).
  const BLOCKED = { title: 'Não foi possível confirmar', text: 'Este endereço está bloqueado para envios. Escreva para a equipe se foi um engano.' };
  router.get(`/newsletter/confirmar/${TOKEN}`, fresh, subOf('s'), wrap(async (req, res) => {
    if (['devolvido', 'reclamou'].includes(req.sub.status)) return view(req, res, 'message', BLOCKED);
    if (req.sub.status === 'ativo') return res.redirect(303, `/newsletter/confirmado/${nl.sign('k', req.sub.id)}`);
    return view(req, res, 'nl-confirm', { title: 'Confirme o seu e-mail', sub: req.sub, token: req.params.token });
  }));
  router.post(`/newsletter/confirmar/${TOKEN}`, fresh, form, subOf('s'), wrap(async (req, res) => {
    const { sub } = await nl.confirm(req.sub);
    if (['devolvido', 'reclamou'].includes(sub.status)) return view(req, res, 'message', BLOCKED);
    if (sub.status !== 'ativo') return res.redirect(303, '/newsletter');
    return res.redirect(303, `/newsletter/confirmado/${nl.sign('k', sub.id)}`);
  }));
  router.get(`/newsletter/confirmado/${TOKEN}`, fresh, subOf('k'), wrap(async (req, res) => {
    if (req.sub.status !== 'ativo') return res.redirect(303, '/newsletter');
    return view(req, res, 'nl-confirmed', { title: 'Assinatura confirmada', sub: req.sub, token: req.params.token, go: await nl.afterUrl(req.sub), PROFILES: nl.PROFILES, past: (await lastIssue(req.sub.project_id))[0] || null, saved: req.query.perfil === '1' });
  }));

  // ---------------------------------------------------------------- preferências e sair
  router.get(`/newsletter/preferencias/${TOKEN}`, fresh, subOf('s'), (req, res) => view(req, res, 'nl-prefs', { title: 'Suas preferências', sub: req.sub, token: req.params.token, PROFILES: nl.PROFILES, STATUS: nl.STATUS, done: String(req.query.ok || '') }));
  router.post(`/newsletter/preferencias/${TOKEN}`, fresh, form, subOf('s'), wrap(async (req, res) => {
    const a = String(req.body.acao || ''); let ok = '';
    if (a === 'perfil') { await nl.setProfile(req.sub, String(req.body.perfil || '')); ok = 'perfil'; }
    if (a === 'pausar') { await nl.pause(req.sub); ok = 'pausa'; }
    if (a === 'voltar') { if (req.sub.status === 'pausado') await nl.resume(req.sub); else if (req.sub.status === 'saiu') { await nl.subscribe({ projectId: req.sub.project_id, email: req.sub.email, ip: req.ip }); return res.redirect(303, nl.links(req.sub).thanks); } ok = 'volta'; }
    return res.redirect(303, `/newsletter/preferencias/${req.params.token}?ok=${ok}`);
  }));
  // Abrir o endereço só mostra o botão: leitor de link e antivírus abrem tudo e não podem tirar ninguém da lista.
  router.get(`/newsletter/sair/${TOKEN}`, fresh, subOf('s'), (req, res) => view(req, res, 'nl-left', { title: req.sub.status === 'saiu' ? 'Você saiu da lista' : 'Sair da lista', sub: req.sub, token: req.params.token, REASONS: nl.REASONS, issue: typeof req.query.e === 'string' ? req.query.e.slice(0, 80) : '', thanks: req.query.motivo === '1' }));
  // O mesmo endereço recebe o "sair em um clique" do Gmail e do Yahoo (POST com List-Unsubscribe=One-Click) e o botão da página.
  router.post(`/newsletter/sair/${TOKEN}`, fresh, form, subOf('s'), wrap(async (req, res) => {
    const b = req.body || {}; const e = String(req.query.e || b.e || '');
    if (b.motivo !== undefined && req.sub.status === 'saiu') { await nl.unsubscribe(req.sub, String(b.motivo)); return res.redirect(303, `/newsletter/sair/${req.params.token}?motivo=1`); }
    await nl.unsubscribe(req.sub); if (e) await send.unsubFrom(e);
    if (b['List-Unsubscribe'] === 'One-Click') return res.type('text').send('ok');
    return res.redirect(303, `/newsletter/sair/${req.params.token}`);
  }));

  // ---------------------------------------------------------------- a edição no navegador
  router.get('/newsletter/edicao/:slug([0-9a-z-]{4,40})', wrap(async (req, res) => {
    const { rows: [i] } = await db.query("SELECT id, slug, html FROM newsletter_issues WHERE project_id = $1 AND slug = $2 AND status IN ('enviando', 'pausada', 'enviada')", [req.blogProject.id, req.params.slug]);
    if (!i || !i.html) return notFound(req, res);
    res.set({ ...HEADERS, 'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" });
    return res.type('html').send(await issues.publicHtml(i));
  }));
  router.get(`/newsletter/voto/${TOKEN}/:voto(sim|nao)`, fresh, wrap(async (req, res) => {
    const ok = await send.poll(req.params.token, req.params.voto, { ua: req.get('user-agent') || '' });
    return ok ? view(req, res, 'message', { title: 'Resposta anotada', text: 'Obrigado por dizer. Isso ajuda a escolher o que entra nas próximas edições.' }) : notFound(req, res);
  }));

  // ---------------------------------------------------------------- medição
  router.post('/newsletter/visto', form, wrap(async (req, res) => {
    if (!BOT.test(req.get('user-agent') || '')) await nl.noteView(req.blogProject.id, String((req.body || {}).f || ''), Number((req.body || {}).p) || 0);
    return res.set('Cache-Control', 'no-store').status(204).end();
  }));
  router.get(`/n/c/${TOKEN}`, fresh, wrap(async (req, res) => res.redirect(302, await send.click(req.params.token, { ua: req.get('user-agent') || '' }) || '/newsletter')));
  router.get(`/n/a/${TOKEN}.gif`, wrap(async (req, res) => {
    await send.open(req.params.token, { ua: req.get('user-agent') || '' }).catch(() => null);
    return res.set({ 'Cache-Control': 'no-store, private', 'Content-Type': 'image/gif', 'Content-Length': GIF.length }).end(GIF);
  }));
  // A capa do episódio para o e-mail. O endereço é assinado: a capa de um episódio que ainda não estreou não fica adivinhável.
  router.get(`/n/capa/${TOKEN}.jpg`, wrap(async (req, res) => {
    const p = nl.verify('i', req.params.token);
    const { rows: [c] } = p ? await db.query('SELECT storage_key, updated_at FROM episode_covers WHERE id = $1', [p[0]]) : { rows: [] };
    return c && c.storage_key ? image(req, res, c.storage_key, String(new Date(c.updated_at).getTime())) : notFound(req, res);
  }));
  return router;
};
