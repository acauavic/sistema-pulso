// O blog pulso.news para o público, no endereço de BLOG_HOST (blog.podcastpulso.com). Entra antes do painel em app.js: nesse
// domínio não existe tela, sessão nem cookie do sistema, só o que está no ar. Funciona sem JavaScript.
const path = require('path');
const express = require('express');
const db = require('../db/pool');
const b2 = require('../services/b2');
const blog = require('../services/blog');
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
const DESC = 'Notícias da saúde no Brasil, escritas pela equipe do Pulso com o link da fonte.';
const VIEWS = { '': { path: '/', label: 'Todas' }, saude: { path: '/saude', label: 'Saúde', title: 'Notícias da saúde' }, profissional: { path: '/profissionais', label: 'Profissionais', title: 'Notícias para profissionais da saúde' } };

const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=60',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

// O que toda página do blog usa. A prévia do Studio (routes/blog.js) monta a mesma página com isto.
const jsonLd = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
function common(project) {
  const base = blog.base();
  const mail = String((project && project.mail_from_address) || config.brevo.from || '').match(/[^\s<>]+@[^\s<>]+/);
  return { assetV: ASSET_VERSION, base, icon, day, shortDay, pathOf: blog.pathOf, minutes: blog.minutes, LINES: blog.LINES, VIEWS, contact: mail ? mail[0] : '', preview: false, noindex: false, current: '', image: `${base}/static/brand/pulso/news-share.png`, desc: DESC, ld: '' };
}
function postLocals(project, post, more = []) {
  const c = common(project);
  const url = c.base + blog.pathOf(post);
  const image = post.image_key ? `${c.base}/foto/${post.id}` : c.image;
  return { ...c, post, more, image, url, title: post.title, desc: post.deck || DESC, bodyHtml: blog.bodyHtml(post.body), practice: blog.lines(post.practice), sourceUrl: blog.httpUrl(post.source_url),
    ld: jsonLd({ '@context': 'https://schema.org', '@type': 'NewsArticle', headline: post.title.slice(0, 110), description: post.deck, inLanguage: 'pt-BR', image: [image], mainEntityOfPage: url,
      datePublished: post.published_at ? new Date(post.published_at).toISOString() : undefined, dateModified: new Date(post.corrected_at || post.published_at || Date.now()).toISOString(),
      author: { '@type': 'Organization', name: 'Redação pulso.news', url: `${c.base}/sobre` }, publisher: { '@type': 'Organization', name: 'pulso.news', url: `${c.base}/` }, isBasedOn: blog.httpUrl(post.source_url) || undefined }) };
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
const page = (req, res, view, locals) => res.render(`blog/public/${view}`, { ...common(req.blogProject), url: blog.base() + req.path, ...locals });
const notFound = (req, res) => { res.status(404); return page(req, res, 'message', { title: 'Página não encontrada', noindex: true, text: 'O endereço pode ter mudado ou a matéria saiu do ar.' }); };

router.use((req, res, next) => {
  res.set(HEADERS);
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=31536000');
  if (!['GET', 'HEAD'].includes(req.method)) return res.set('Allow', 'GET, HEAD').status(405).type('text').send('Só leitura.');
  return next();
});
for (const f of ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png']) router.get(`/${f}`, (req, res) => res.sendFile(path.join(staticDir, 'brand', 'pulso', f), { maxAge: '7d' }));
router.use(wrap(async (req, res, next) => {
  await projects.refresh();
  req.blogProject = blog.project();
  return req.blogProject ? next() : notFound(req, res);
}));

router.get(['/', '/saude', '/profissionais'], wrap(async (req, res) => {
  const line = { '/saude': 'saude', '/profissionais': 'profissional' }[req.path.replace(/(.)\/$/, '$1')] || '';
  const q = String(typeof req.query.q === 'string' ? req.query.q : '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const n = Math.min(500, Math.max(1, Number.parseInt(req.query.pagina, 10) || 1));
  const pid = req.blogProject.id;
  const home = !line && !q && n === 1;
  // na capa, a mais nova abre em destaque e não se repete na lista
  const lead = !line && !q ? (await blog.published(pid, { size: 1 })).rows[0] || null : null;
  const [data, ep] = await Promise.all([blog.published(pid, { line, q, page: n, except: lead ? lead.id : 0 }), lastEpisode(pid)]);
  if (n > 1 && !data.rows.length) return notFound(req, res);
  const v = VIEWS[line];
  const to = (p) => { const s = new URLSearchParams(); if (q) s.set('q', q); if (p > 1) s.set('pagina', p); return v.path + (String(s) ? `?${s}` : ''); };
  return page(req, res, 'home', { title: v.title || 'pulso.news', url: blog.base() + to(n), noindex: Boolean(q), current: 'noticias', lead: home ? lead : null, home, line, q, posts: data.rows, ep, prev: n > 1 ? to(n - 1) : '', next: data.hasNext ? to(n + 1) : '' });
}));

router.get('/:year(\\d{4})/:slug([a-z0-9-]{1,100})', wrap(async (req, res) => {
  const post = await blog.publicPost(req.blogProject.id, req.params.slug);
  if (!post) return notFound(req, res);
  if (blog.pathOf(post) !== req.path) return res.redirect(301, blog.pathOf(post));
  const more = (await blog.published(req.blogProject.id, { size: 3, except: post.id })).rows;
  return res.render('blog/public/post', { ...postLocals(req.blogProject, post, more), photo: await blog.photoLinks(post) });
}));

router.get('/foto/:id(\\d{1,9})', wrap(async (req, res) => {
  const post = await blog.get(Number(req.params.id));
  if (!post || post.status !== 'no_ar' || !post.image_key || post.project_id !== req.blogProject.id) return notFound(req, res);
  return image(req, res, post.image_key, '', 60);
}));
router.get('/capa-do-episodio', wrap(async (req, res) => {
  const ep = await lastEpisode(req.blogProject.id);
  return ep && ep.storage_key ? image(req, res, ep.storage_key, String(new Date(ep.updated_at).getTime())) : notFound(req, res);
}));

router.get('/sobre', (req, res) => page(req, res, 'about', { title: 'Sobre o pulso.news' }));

const recent = (req, size) => blog.published(req.blogProject.id, { size }).then((r) => r.rows);
router.get('/sitemap.xml', wrap(async (req, res) => {
  const rows = await recent(req, 5000);
  const urls = [...['/', '/saude', '/profissionais', '/sobre'].map((p) => `<url><loc>${esc(blog.base() + p)}</loc></url>`),
    ...rows.map((p) => `<url><loc>${esc(blog.base() + blog.pathOf(p))}</loc><lastmod>${new Date(p.corrected_at || p.published_at).toISOString()}</lastmod></url>`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
}));
router.get('/feed.xml', wrap(async (req, res) => {
  const items = (await recent(req, 30)).map((p) => { const u = esc(blog.base() + blog.pathOf(p)); return `<item><title>${esc(p.title)}</title><link>${u}</link><guid>${u}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${esc(p.deck)}</description></item>`; });
  res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>pulso.news</title><link>${esc(blog.base())}/</link><description>${esc(DESC)}</description><language>pt-BR</language><atom:link href="${esc(blog.base())}/feed.xml" rel="self" type="application/rss+xml"/>\n${items.join('\n')}\n</channel></rss>\n`);
}));
router.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nAllow: /\nSitemap: ${blog.base()}/sitemap.xml\n`));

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

module.exports = { middleware, postLocals };
