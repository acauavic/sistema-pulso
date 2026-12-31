// Studio > Blog: as matérias do pulso.news. Ver: quem vê o Social. Editar: quem pede publicação (social.request); a matéria entra
// no ar junto com o post. Publicar só no blog e tirar do ar: quem publica (social.publish).
const crypto = require('crypto');
const express = require('express');
const { loadImage } = require('@napi-rs/canvas');
const b2 = require('../services/b2');
const blog = require('../services/blog');
const seo = require('../services/blogSeo');
const settings = require('../services/settings');
const shareCard = require('../services/shareCard');
const team = require('../services/blogTeam');
const config = require('../config');
const news = require('../services/news');
const projects = require('../services/projects');
const scope = require('../services/scope');
const webImage = require('../services/webImage');
const { postLocals } = require('./blogPublic');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { can } = require('../permissions');
const { pageOf } = require('../utils/pager');
const { wrap, isIntId } = require('../utils/wrap');
const { userMessage } = require('../utils/userMessage');
const { parseInputDateTime, formatDateTime } = require('../utils/format');

const router = express.Router();
const MAX_IMG = 8 * 1024 * 1024;
const notFound = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'Matéria não encontrada.' });
const blogIds = (req) => scope.idsOf(req).filter((id) => projects.has(projects.get(id), 'blog'));
async function postOf(req, res) {
  const post = isIntId(req.params.id) ? await blog.full(Number(req.params.id)) : null;
  if (!post || !blogIds(req).includes(post.project_id)) { notFound(res); return null; }
  return post;
}
// Uma ação da tela: faz, registra, avisa e volta para a matéria.
const act = (perm, name, fn) => [requirePerm(perm), wrap(async (req, res) => {
  const post = await postOf(req, res);
  if (!post) return;
  try {
    const msg = await fn(post, req);
    await audit(req, `blog.${name}`, 'blog_post', post.id);
    await req.flash('ok', msg);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  res.redirect(`/blog/${post.id}`);
})];

router.get('/blog', requirePerm('social.read'), wrap(async (req, res) => {
  const ids = blogIds(req);
  if (!ids.length) return notFound(res);
  const q = String(typeof req.query.q === 'string' ? req.query.q : '').trim().slice(0, 80);
  const { page } = pageOf(req, 50);
  const { rows, hasNext } = await blog.list(ids, { q, page });
  res.render('blog/index', { title: 'Blog', posts: rows.map((p) => ({ ...p, sit: blog.situation(p), dates: blog.dates(p) })), q, LINES: blog.LINES, blogUrl: blog.base(), canWork: can(req.user, 'social.request'),
    google: can(req.user, 'social.publish') ? { code: await settings.get('blog_google_codigo'), favorites: await settings.get('blog_favoritos') === 'true', url: seo.favoritesUrl() } : null,
    pager: { page, hasNext, url: (n) => `/blog?${new URLSearchParams({ ...(q ? { q } : {}), pagina: n })}` } });
}));

// Search Console (o código que prova que o blog é nosso) e o convite para os favoritos do Google.
router.post('/blog/google', requirePerm('social.publish'), wrap(async (req, res) => {
  if (!blogIds(req).length) return notFound(res);
  const typed = String(req.body.codigo || '').trim(); const code = seo.verification(typed);
  if (typed && !code) { await req.flash('error', 'Código do Search Console inválido. Cole a etiqueta inteira que o Google mostra, ou só o código.'); return res.redirect('/blog'); }
  await settings.set('blog_google_codigo', code); await settings.set('blog_favoritos', req.body.favoritos ? 'true' : 'false');
  await audit(req, 'blog.google', 'blog_post', null, { codigo: Boolean(code), favoritos: Boolean(req.body.favoritos) });
  await req.flash('ok', 'Ajustes do Google salvos.');
  return res.redirect('/blog');
}));

router.post('/blog', requirePerm('social.request'), wrap(async (req, res) => {
  const ids = blogIds(req);
  if (!ids.length) return notFound(res);
  const pid = ids.includes(scope.target(req, req.body)) ? scope.target(req, req.body) : ids[0];
  try {
    const post = await blog.create({ projectId: pid, title: req.body.titulo, line: req.body.lista, userId: req.user.id });
    await audit(req, 'blog.criada', 'blog_post', post.id);
    return res.redirect(`/blog/${post.id}`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); return res.redirect('/blog'); }
}));

// Notícia aprovada antes de o blog existir: pede a matéria pela aba do carrossel.
router.post('/blog/noticia/:id', requirePerm('social.request'), wrap(async (req, res) => {
  const item = isIntId(req.params.id) ? await news.get(Number(req.params.id)) : null;
  if (!item || item.status !== 'aprovada' || !blogIds(req).includes(item.project_id)) return notFound(res);
  try {
    const post = await blog.request(item, { userId: req.user.id });
    await audit(req, 'blog.pedida', 'blog_post', post.id);
    return res.redirect(`/blog/${post.id}`);
  } catch (err) {
    await req.flash('error', userMessage(err, 'Não deu para pedir a matéria agora. Tente de novo.', { log: 'Blog' }));
    return res.redirect(item.request_id ? `/social/noticias/carrossel/${item.request_id}` : '/social/noticias');
  }
}));

// `typed`: o que a pessoa escreveu e não pôde ser salvo volta na tela, para nada se perder.
async function show(req, res, post, typed = null) {
  // o post das redes desta notícia está com a capa sem foto? A janela Foto já oferece a mesma nas duas peças
  const item = post.request_id ? (await news.carousel(post.request_id))?.item : null;
  res.render('blog/edit', { title: post.title, post: { ...post, ...typed }, typed: Boolean(typed), sit: blog.situation(post), dates: blog.dates(post), LINES: blog.LINES, blogUrl: blog.base(), publicPath: blog.pathOf(post), publicUrl: blog.urlOf(post), words: blog.words(`${post.body} ${post.practice}`),
    canWork: can(req.user, 'social.request'), canPublish: can(req.user, 'social.publish'), storageOn: config.storageConfigured, TOPICS: blog.TOPICS, TEAM: team.TEAM, SEO_TITLE: blog.SEO_TITLE, SEO_DESC: blog.SEO_DESC, seoDesc: seo.descOf(post), pages: can(req.user, 'social.request') ? await blog.linkable(post.project_id, post.id) : [], cardV: shareCard.version(blog.cardOf(post)), postNoPhoto: Boolean(item && !item.image_asset_id && !item.image_url) });
}
router.get('/blog/:id', requirePerm('social.read'), wrap(async (req, res) => { const post = await postOf(req, res); if (post) await show(req, res, post); }));

router.get('/blog/:id/previa', requirePerm('social.read'), wrap(async (req, res) => {
  const post = await postOf(req, res);
  if (post) res.render('blog/public/post', { ...postLocals(projects.get(post.project_id), post), photo: await blog.photoLinks(post), preview: true });
}));

router.post('/blog/:id', requirePerm('social.request'), wrap(async (req, res) => {
  const post = await postOf(req, res);
  if (!post) return;
  const b = req.body;
  const f = { title: b.titulo, deck: b.linha_fina, body: b.texto, practice: b.pratica, kicker: b.editoria, line: b.lista, source: b.fonte, source_url: b.link, note: b.nota, seo_title: b.titulo_google, seo_desc: b.descricao_google, topic: b.tema, author: b.assina, reviewer: b.revisou };
  try { await blog.save(post, f, req.user.id); } catch (err) {
    if (!err.expose) throw err;
    res.locals.flash = { type: 'error', message: err.message };
    const typed = Object.fromEntries(['title', 'deck', 'body', 'practice', 'kicker', 'line', 'source', 'source_url', 'note', 'seo_title', 'seo_desc', 'topic', 'author', 'reviewer'].map((k) => [k, String(f[k] ?? '')]));
    res.status(409); await show(req, res, (await blog.full(post.id)) || post, typed); return;
  }
  await audit(req, 'blog.editada', 'blog_post', post.id);
  await req.flash('ok', post.status === 'no_ar' ? 'Matéria atualizada no blog.' : 'Matéria salva.');
  res.redirect(`/blog/${post.id}`);
}));
router.post('/blog/:id/escrever', ...act('social.request', 'reescrita', async (post, req) => {
  if (!post.news_id) throw Object.assign(new Error('Esta matéria não veio de uma notícia.'), { expose: true });
  await blog.request(await news.get(post.news_id), { userId: req.user.id, force: true });
  return 'Escrevendo a matéria. Leva cerca de 1 minuto.';
}));
// Data própria publica sem o post aprovado, então marcar, trocar ou tirar a data é de quem publica (social.publish).
router.post('/blog/:id/quando', ...act('social.request', 'quando', async (post, req) => {
  const { quando } = req.body;
  if ((quando === 'data' || post.publish_at) && !can(req.user, 'social.publish')) throw Object.assign(new Error('A data própria da matéria é escolhida pela gestão.'), { expose: true });
  const at = quando === 'data' ? parseInputDateTime(/^\d{4}-\d{2}-\d{2}$/.test(req.body.data || '') ? `${req.body.data}T07:00` : req.body.data) : null; // o calendário deixa a hora em branco: vale 7h
  await blog.setWhen(post, quando, at);
  if (quando === 'data') return `A matéria entra no blog em ${formatDateTime(at)}${post.review ? ', se já estiver conferida' : ''}.`;
  if (quando === 'nao') return post.news_id ? 'Só o post sai. A matéria fica guardada.' : 'A matéria ficou sem data.';
  return 'A matéria entra no blog junto com o post.';
}));
router.post('/blog/:id/publicar', ...act('social.publish', 'publicada', async (post, req) => { await blog.publish(post, req.user.id); return 'Matéria no ar.'; }));
router.post('/blog/:id/tirar-do-ar', ...act('social.publish', 'tirada_do_ar', async (post, req) => { await blog.takeDown(post, req.user.id); return 'A matéria saiu do blog. O texto fica guardado aqui.'; }));

// ---------------------------------------------------------------- foto: só a que a equipe envia, com o crédito
function imageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  return null;
}
router.get('/blog/:id/foto', requirePerm('social.read'), wrap(async (req, res) => {
  const post = await postOf(req, res);
  if (!post) return;
  if (!post.image_key) return res.status(404).type('text').send('Sem foto.');
  const headers = { 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'; sandbox" };
  return webImage.send(req, res, { key: post.image_key, maxSide: 1600, headers, fallback: async () => {
    const obj = await b2.getObject(post.image_key).catch(() => null);
    if (!obj) return res.status(404).type('text').send('Sem foto.');
    return res.set({ ...headers, 'Content-Type': obj.headers.get('content-type') || 'image/jpeg' }).send(Buffer.from(await obj.arrayBuffer()));
  } });
}));
// A capa de compartilhamento como vai sair, para a equipe ver antes de publicar.
router.get('/blog/:id/capa.jpg', requirePerm('social.read'), wrap(async (req, res) => {
  const post = await postOf(req, res);
  if (!post) return undefined;
  const file = await shareCard.card(blog.cardOf(post)).catch((err) => { console.warn('[capa do blog]', err.message); return null; });
  if (!file) return res.status(404).type('text').send('A capa não saiu agora.');
  return res.set({ 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'; sandbox" }).type('image/jpeg').sendFile(file);
}));
router.post('/blog/:id/foto', requirePerm('social.request'), express.raw({ type: () => true, limit: MAX_IMG }), wrap(async (req, res) => {
  const post = isIntId(req.params.id) ? await blog.full(Number(req.params.id)) : null;
  if (!post || !blogIds(req).includes(post.project_id)) return res.status(404).json({ ok: false, error: 'Matéria não encontrada.' });
  if (!config.storageConfigured) return res.status(503).json({ ok: false, error: 'O armazenamento de arquivos não está configurado.' });
  const credit = String(req.query.credito || '').trim(); const alt = String(req.query.descricao || '').trim();
  if (!credit) return res.status(400).json({ ok: false, error: 'Escreva o crédito: de quem é a foto.' });
  const img = imageType(req.body);
  if (!img) return res.status(400).json({ ok: false, error: 'Envie a foto em JPEG, PNG ou WebP (até 8 MB).' });
  const size = await loadImage(req.body).catch(() => null);
  if (!size) return res.status(400).json({ ok: false, error: 'A foto não abriu. Exporte de novo em JPEG e envie.' });
  if (size.width < 1200) return res.status(400).json({ ok: false, error: `A foto tem ${size.width} px de largura. O Google pede 1200 ou mais: envie uma maior.` });
  const key = await b2.keyFor('blog', String(post.id), `foto-${crypto.randomBytes(8).toString('hex')}.${img.ext}`);
  await b2.putObject(key, req.body, img.type);
  await blog.setPhoto(post, { key, credit, alt });
  await audit(req, 'blog.foto', 'blog_post', post.id);
  await req.flash('ok', 'Foto na matéria.');
  return res.json({ ok: true });
}));
router.post('/blog/:id/foto/tirar', ...act('social.request', 'foto_tirada', async (post) => {
  await blog.setPhoto(post, {});
  return 'A matéria fica só com texto.';
}));

module.exports = router;
