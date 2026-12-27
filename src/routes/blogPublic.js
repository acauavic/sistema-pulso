// O blog pulso.news para o público, no endereço de BLOG_HOST (blog.podcastpulso.com). Entra antes do painel em app.js: nesse
// domínio não existe tela, sessão nem cookie do sistema, só o que está no ar. Funciona sem JavaScript.
const path = require('path');
const express = require('express');
const db = require('../db/pool');
const b2 = require('../services/b2');
const blog = require('../services/blog');
const seo = require('../services/blogSeo');
const settings = require('../services/settings');
const shareCard = require('../services/shareCard');
const team = require('../services/blogTeam');
const config = require('../config');
const projects = require('../services/projects');
const publicUrl = require('../services/publicUrl');
const webImage = require('../services/webImage');
const { esc } = require('../services/richText');
const { icon } = require('../utils/icons');
const { ASSET_VERSION, staticDir } = require('../middleware');
const { wrap } = require('../utils/wrap');

const router = express.Router({ caseSensitive: true });
const BR = 'America/Sao_Paulo';
const day = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: BR, day: 'numeric', month: 'long', year: 'numeric' });
const shortDay = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: BR, day: 'numeric', month: 'short' }).replace('.', '').replace(' de ', ' ');
const VIEWS = { '': { path: '/', label: 'Todas' }, saude: { path: '/saude', label: 'Saúde' }, profissional: { path: '/profissionais', label: 'Profissionais' } };

const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=60',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

// O que toda página do blog usa. A prévia do Studio (routes/blog.js) monta a mesma página com isto.
function common(project, google = {}) {
  const base = blog.base();
  const mail = String((project && project.mail_from_address) || config.brevo.from || '').match(/[^\s<>]+@[^\s<>]+/);
  return { assetV: ASSET_VERSION, base, icon, day, shortDay, pathOf: blog.pathOf, minutes: blog.minutes, LINES: blog.LINES, VIEWS, TOPICS: blog.TOPICS, TEAM: team.TEAM, OWNER: seo.OWNER, contact: mail ? mail[0] : '', preview: false, noindex: false, current: '',
    image: `${base}/static/brand/pulso/news-share.png`, desc: seo.SITE_DESC, seoTitle: '', ld: '', verification: google.verification || '', favorites: google.favorites ? seo.favoritesUrl() : '' };
}
function postLocals(project, post, more = [], google = {}) {
  const c = common(project, google);
  return { ...c, post, more, image: post.status === 'no_ar' ? seo.cardUrl(post) : c.image, url: c.base + blog.pathOf(post), title: post.title, seoTitle: post.seo_title || post.title, desc: seo.descOf(post), bodyHtml: blog.bodyHtml(post.body),
    practice: blog.lines(post.practice).map((l) => blog.richLine(l)), sourceUrl: blog.httpUrl(post.source_url), author: team.get(post.author), reviewer: team.get(post.reviewer), ld: seo.articleLd(post) };
}

// Último episódio publicado com link no YouTube e capa.
const EPISODE = `SELECT e.id, e.number, e.title, e.youtube_url, g.name AS guest, c.storage_key, c.updated_at FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id LEFT JOIN episode_metadata m ON m.episode_id = e.id
  LEFT JOIN episode_covers c ON c.id = coalesce(m.thumb_cover_id, (SELECT t.id FROM episode_covers t WHERE t.episode_id = e.id AND t.clip_id IS NULL AND t.kind = 'youtube_thumb' ORDER BY t.approved DESC, t.updated_at DESC, t.id DESC LIMIT 1))
  WHERE e.project_id = $1 AND e.status = 'publicado' AND e.number IS NOT NULL AND e.youtube_url ~ '^https://' ORDER BY coalesce(e.aired_on, e.published_at::date) DESC NULLS LAST, e.number DESC LIMIT 1`;
const lastEpisode = async (pid) => (await db.query(EPISODE, [pid])).rows[0] || null;

const image = (req, res, key, version, age = 3600) => {
  const headers = { ...HEADERS, 'Cache-Control': `public, max-age=${age}`, 'Content-Security-Policy': "default-src 'none'; sandbox" };
  return webImage.send(req, res, { key, version, maxSide: 1600, headers, fallback: async () => {
    const obj = await b2.getObject(key).catch(() => null);
    if (!obj) return notFound(req, res);
    res.set({ ...headers, 'Content-Type': obj.headers.get('content-type') || 'image/jpeg' });
    return res.send(Buffer.from(await obj.arrayBuffer()));
  } });
};
// O que os blocos de inscrição precisam: os textos, quais estão ligados e quantas pessoas recebem (lido de 5 em 5 minutos).
let nlCache = { at: 0, pid: 0, data: null };
async function newsletterLocals(pid) {
  if (nlCache.data && nlCache.pid === pid && Date.now() - nlCache.at < 60_000) return nlCache.data;
  const nl = require('../services/newsletter'); const cfg = await nl.config(pid);
  const { rows: [c] } = await db.query("SELECT count(*)::int AS n FROM newsletter_subscribers WHERE project_id = $1 AND status = 'ativo'", [pid]);
  // Inscrição fechada (envio desligado ou sem senha): os blocos somem do blog, porque o e-mail de confirmação não sairia.
  const open = nl.accepting(cfg); const forms = Object.fromEntries(Object.entries(cfg.forms).map(([k, f]) => [k, { ...f, on: f.on && open }]));
  nlCache = { at: Date.now(), pid, data: { forms, readers: c.n, open } };
  return nlCache.data;
}
const page = (req, res, view, locals) => res.render(`blog/public/${view}`, { ...common(req.blogProject, req.blogGoogle), url: blog.base() + req.path, ...locals });
const notFound = (req, res) => { res.status(404); return page(req, res, 'message', { title: 'Página não encontrada', noindex: true, text: 'O endereço pode ter mudado ou a matéria saiu do ar.' }); };

router.use((req, res, next) => {
  res.set(HEADERS);
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=31536000');
  // só a newsletter recebe formulário (assinar, preferências, sair) e o aviso de que um bloco foi visto
  if (!['GET', 'HEAD'].includes(req.method) && !(req.method === 'POST' && req.path.startsWith('/newsletter/'))) return res.set('Allow', 'GET, HEAD').status(405).type('text').send('Só leitura.');
  return next();
});
for (const f of ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png']) router.get(`/${f}`, (req, res) => res.sendFile(path.join(staticDir, 'brand', 'pulso', f), { maxAge: '7d' }));
router.use(wrap(async (req, res, next) => {
  await projects.refresh();
  req.blogProject = blog.project();
  req.blogGoogle = { verification: await settings.get('blog_google_codigo'), favorites: await settings.get('blog_favoritos') === 'true' };
  if (!req.blogProject) return notFound(req, res);
  res.locals.nl = await newsletterLocals(req.blogProject.id); // blocos de inscrição (a prévia do Studio não passa por aqui e fica sem eles)
  return next();
}));
router.use(require('./newsletterPublic')({ page: (...a) => page(...a), notFound: (...a) => notFound(...a), image: (...a) => image(...a), HEADERS }));

router.get(['/', '/saude', '/profissionais', '/temas/:tema([a-z-]{1,60})'], wrap(async (req, res) => {
  const topic = req.params.tema || '';
  if (topic && !blog.TOPICS[topic]) return notFound(req, res);
  const line = { '/saude': 'saude', '/profissionais': 'profissional' }[req.path.replace(/(.)\/$/, '$1')] || '';
  const q = String(typeof req.query.q === 'string' ? req.query.q : '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const n = Math.min(500, Math.max(1, Number.parseInt(req.query.pagina, 10) || 1));
  const pid = req.blogProject.id;
  const home = !line && !topic && !q && n === 1;
  // na capa, a mais nova abre em destaque e não se repete na lista
  const lead = !line && !topic && !q ? (await blog.published(pid, { size: 1 })).rows[0] || null : null;
  const [data, ep, topics] = await Promise.all([blog.published(pid, { line, topic, q, page: n, except: lead ? lead.id : 0 }), lastEpisode(pid), blog.topics(pid)]);
  if ((n > 1 || (topic && !q)) && !data.rows.length) return notFound(req, res); // tema sem matéria não vira página vazia no Google
  const v = topic ? { path: `/temas/${topic}` } : VIEWS[line];
  const intro = topic ? { title: `${blog.TOPICS[topic].label}: notícias`, desc: blog.TOPICS[topic].desc } : seo.LISTS[line];
  const meta = seo.paged(intro, n); const name = topic || v.path.slice(1);
  const to = (p) => { const s = new URLSearchParams(); if (q) s.set('q', q); if (p > 1) s.set('pagina', p); return v.path + (String(s) ? `?${s}` : ''); };
  return page(req, res, 'home', { title: meta.title || 'pulso.news', desc: meta.desc, url: blog.base() + to(n), noindex: Boolean(q) || Boolean(line && !data.rows.length), current: 'noticias', lead: home ? lead : null, home, line, topic, topics, intro, q, path: v.path, posts: data.rows, ep, prev: n > 1 ? to(n - 1) : '', next: data.hasNext ? to(n + 1) : '',
    ...(name ? { image: seo.listCardUrl(name) } : {}), ld: home ? seo.homeLd() : q ? '' : seo.pageLd(to(n), meta.title ? meta : { ...meta, title: 'Notícias' }, { type: 'CollectionPage' }) });
}));

router.get('/:year(\\d{4})/:slug([a-z0-9-]{1,100})', wrap(async (req, res) => {
  const post = await blog.publicPost(req.blogProject.id, req.params.slug);
  if (!post) return notFound(req, res);
  if (blog.pathOf(post) !== req.path) return res.redirect(301, blog.pathOf(post));
  const more = await blog.related(post);
  return res.render('blog/public/post', { ...postLocals(req.blogProject, post, more, req.blogGoogle), photo: await blog.photoLinks(post) });
}));

router.get('/foto/:id(\\d{1,9})', wrap(async (req, res) => {
  const post = await blog.get(Number(req.params.id));
  if (!post || post.status !== 'no_ar' || !post.image_key || post.project_id !== req.blogProject.id) return notFound(req, res);
  return image(req, res, post.image_key, '', 60);
}));
// A foto da matéria sem texto, no formato que o Google pede (16:9, 4:3 e 1:1, com 1200 px ou mais).
const picture = (res, file) => { res.set({ ...HEADERS, 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" }); return res.type('image/jpeg').sendFile(file); };
router.get('/foto/:id(\\d{1,9})/:ratio(16x9|4x3|1x1).jpg', wrap(async (req, res) => {
  const post = await blog.get(Number(req.params.id));
  if (!post || post.status !== 'no_ar' || !post.image_key || post.project_id !== req.blogProject.id) return notFound(req, res);
  return picture(res, await shareCard.crop(post.image_key, req.params.ratio));
}));
// A capa de compartilhamento: a foto com o título por cima (matéria), ou só o título (listas e temas).
router.get('/compartilhar/:name([a-z0-9-]{1,60}).jpg', wrap(async (req, res) => {
  const { name } = req.params; let spec = seo.listCard(name);
  if (/^\d{1,9}$/.test(name)) { const post = await blog.get(Number(name)); spec = post && post.status === 'no_ar' && post.project_id === req.blogProject.id ? blog.cardOf(post) : null; }
  if (!spec) return notFound(req, res);
  const file = await shareCard.card(spec).catch((err) => { console.warn('[capa do blog]', err.message); return null; });
  return file ? picture(res, file) : res.set('Cache-Control', 'no-store').redirect(302, '/static/brand/pulso/news-share.png');
}));
router.get('/capa-do-episodio', wrap(async (req, res) => {
  const ep = await lastEpisode(req.blogProject.id);
  return ep && ep.storage_key ? image(req, res, ep.storage_key, String(new Date(ep.updated_at).getTime())) : notFound(req, res);
}));

for (const [path2, p] of Object.entries(seo.PAGES)) {
  router.get(path2, (req, res) => page(req, res, p.view, { title: p.title, desc: p.desc, ld: seo.pageLd(path2, p, { type: { '/sobre': 'AboutPage', '/contato': 'ContactPage' }[path2], extra: path2 === '/equipe' ? team.TEAM.map((x) => seo.person(blog.base(), x)) : [] }) }));
}
router.get('/equipe/:pessoa([a-z-]{1,60})', wrap(async (req, res) => {
  const p = team.get(req.params.pessoa);
  if (!p) return notFound(req, res);
  const { rows } = await blog.published(req.blogProject.id, { person: p.slug, size: 20 });
  const path2 = `/equipe/${p.slug}`; const meta = { title: p.name, desc: `${p.name}, da equipe do pulso.news. ${p.bio.replace(' Faz parte da equipe do Pulso.', '')} Veja as matérias que assina ou revisa.` };
  return page(req, res, 'person', { ...meta, person: p, posts: rows, ld: seo.pageLd(path2, meta, { type: 'ProfilePage', about: { '@id': `${blog.base()}${path2}#pessoa` }, trail: [['Equipe', '/equipe']], extra: [seo.person(blog.base(), p)] }) });
}));

const recent = (req, size) => blog.published(req.blogProject.id, { size }).then((r) => r.rows);
router.get('/sitemap.xml', wrap(async (req, res) => {
  const [rows, topics] = await Promise.all([recent(req, 5000), blog.topics(req.blogProject.id)]);
  const lines = [['/saude', 'saude'], ['/profissionais', 'profissional']].filter(([, l]) => rows.some((p) => p.line === l)).map(([p]) => p);
  const urls = [...['/', ...lines, ...topics.map((t) => `/temas/${t.slug}`), ...Object.keys(seo.PAGES), ...team.TEAM.map((p) => `/equipe/${p.slug}`)].map((p) => `<url><loc>${esc(blog.base() + p)}</loc></url>`),
    ...rows.map((p) => `<url><loc>${esc(blog.base() + blog.pathOf(p))}</loc><lastmod>${new Date(p.corrected_at || p.published_at).toISOString()}</lastmod></url>`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
}));
router.get('/news-sitemap.xml', wrap(async (req, res) => res.type('application/xml').send(seo.newsSitemap(await recent(req, 1000)))));
router.get('/feed.xml', wrap(async (req, res) => {
  const items = (await recent(req, 30)).map((p) => { const u = esc(blog.base() + blog.pathOf(p)); return `<item><title>${esc(p.title)}</title><link>${u}</link><guid>${u}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${esc(p.deck)}</description>${blog.TOPICS[p.topic] ? `<category>${esc(blog.TOPICS[p.topic].label)}</category>` : ''}</item>`; });
  res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>pulso.news</title><link>${esc(blog.base())}/</link><description>${esc(seo.SITE_DESC)}</description><language>pt-BR</language><atom:link href="${esc(blog.base())}/feed.xml" rel="self" type="application/rss+xml"/>\n${items.join('\n')}\n</channel></rss>\n`);
}));
router.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nAllow: /\nSitemap: ${blog.base()}/sitemap.xml\nSitemap: ${blog.base()}/news-sitemap.xml\n`));

router.use((req, res) => notFound(req, res));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err.status === 400 || err instanceof URIError) return notFound(req, res);
  console.error('blog:', err.message);
  if (res.headersSent) return res.end();
  res.set('Cache-Control', 'no-store').status(500);
  return page(req, res, 'message', { title: 'O blog não respondeu', noindex: true, text: 'Tente de novo em alguns minutos.' });
});

const middleware = (req, res, next) => (blog.host() && publicUrl.bare(req.hostname) === publicUrl.bare(blog.host()) ? router(req, res, next) : next());

module.exports = { middleware, postLocals, forgetNewsletter: () => { nlCache = { at: 0, pid: 0, data: null }; } };
