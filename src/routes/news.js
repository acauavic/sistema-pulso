// Social > Notícias: as notícias da saúde do dia (pulso.news). Ver: quem vê o Social. Aprovar, descartar, buscar de novo e
// agendar o carrossel: quem pede publicação (social.request); sem social.publish o post vai para a revisão da gestão, como sempre.
const express = require('express');
const db = require('../db/pool');
const news = require('../services/news');
const blog = require('../services/blog');
const projects = require('../services/projects');
const scope = require('../services/scope');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { can } = require('../permissions');
const { wrap, isIntId } = require('../utils/wrap');
const { userMessage } = require('../utils/userMessage');

const router = express.Router();
const notFound = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'Notícia não encontrada.' });
// os projetos do recorte que usam as notícias
const newsIds = (req) => scope.idsOf(req).filter((id) => projects.has(projects.get(id), 'noticias'));
const validDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(d)) ? String(d) : null);
const shiftDay = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function itemOf(req, res) {
  if (!isIntId(req.params.id)) { notFound(res); return null; }
  const item = await news.get(Number(req.params.id));
  if (!item || !newsIds(req).includes(item.project_id)) { notFound(res); return null; }
  return item;
}

router.get('/social/noticias', requirePerm('social.read'), wrap(async (req, res) => {
  const ids = newsIds(req);
  if (!ids.length) return notFound(res);
  const today = news.dayBR();
  const day = validDay(req.query.dia) || today;
  const data = await news.day(ids, day);
  const dates = await blog.datesByNews(data.items.filter((n) => n.status === 'aprovada').map((n) => n.id));
  res.render('social/news', {
    dates,
    title: 'Notícias da saúde', tab: 'noticias', ...data, today, prev: shiftDay(day, -1), next: day < today ? shiftDay(day, 1) : null,
    canWork: can(req.user, 'social.request'), MODELS: news.MODELS, VERSIONS: news.VERSIONS, LINES: news.LINES, affectsText: news.affectsText, hour: require('../config').anthropic.hour,
  });
}));

// "Buscar agora" / "Buscar de novo": a busca leva um ou dois minutos, então vai para a fila e a tela se atualiza sozinha.
router.post('/social/noticias/buscar', requirePerm('social.request'), wrap(async (req, res) => {
  const ids = newsIds(req);
  const pid = ids.includes(scope.target(req, req.body)) ? scope.target(req, req.body) : ids[0];
  if (!pid) return notFound(res);
  if (!await news.aiOn()) { await req.flash('error', await news.offText()); return res.redirect('/social/noticias'); }
  if (await news.manualToday(pid) >= news.MANUAL_PER_DAY) { await req.flash('error', `Hoje já foram ${news.MANUAL_PER_DAY} buscas manuais. A próxima busca sai amanhã de manhã, sozinha.`); return res.redirect('/social/noticias'); }
  await require('../services/jobs').enqueue('noticia_busca', { refId: pid, payload: { userId: req.user.id }, createdBy: req.user.id, maxAttempts: 2 });
  await db.query(
    `INSERT INTO news_runs (project_id, day, status, trigger, started_by) VALUES ($1,$2,'buscando','manual',$3)
     ON CONFLICT (project_id, day) DO UPDATE SET status = 'buscando', trigger = 'manual', started_by = $3, started_at = now(), finished_at = NULL, error = NULL`,
    [pid, news.dayBR(), req.user.id]);
  await audit(req, 'noticias.buscar', 'project', pid);
  await req.flash('ok', 'Buscando as notícias de hoje. Leva até cinco minutos; a lista aparece sozinha.');
  res.redirect('/social/noticias');
}));

router.post('/social/noticias/:id/aprovar', requirePerm('social.request'), wrap(async (req, res) => {
  const item = await itemOf(req, res);
  if (!item) return;
  try {
    await news.approve(item, { model: String(req.body.modelo || ''), version: String(req.body.versao || ''), userId: req.user.id });
    await audit(req, 'noticias.aprovar', 'news', item.id);
    await req.flash('ok', 'Notícia aprovada. O carrossel fica pronto em cerca de 1 minuto.');
  } catch (err) { await req.flash('error', userMessage(err, 'Não deu para pedir o carrossel agora. Tente de novo.', { log: 'Notícias' })); }
  res.redirect(`/social/noticias?dia=${item.day}#n${item.id}`);
}));

// A notícia em cada modelo, para escolher vendo (janela de aprovar e refazer).
router.get('/social/noticias/:id/modelo/:modelo', requirePerm('social.read'), wrap(async (req, res) => {
  const item = await itemOf(req, res);
  if (!item) return undefined;
  const file = news.MODELS[req.params.modelo] ? await news.previewFile(item, req.params.modelo) : null;
  if (!file) return res.status(404).type('text').send('Sem prévia.');
  return res.set({ 'Cache-Control': 'private, max-age=600' }).type('image/webp').sendFile(file);
}));

router.post('/social/noticias/:id/descartar', requirePerm('social.request'), wrap(async (req, res) => {
  const item = await itemOf(req, res);
  if (!item) return;
  const undo = req.body.desfazer === '1';
  await news.discard(item, req.user.id, undo);
  res.redirect(`/social/noticias?dia=${item.day}#n${item.id}`);
}));

// ---------------------------------------------------------------- o carrossel de uma notícia
async function carouselOf(req, res) {
  if (!isIntId(req.params.rid)) { notFound(res); return null; }
  const c = await news.carousel(Number(req.params.rid));
  if (!c || !newsIds(req).includes(c.item.project_id)) { notFound(res); return null; }
  return c;
}

router.get('/social/noticias/carrossel/:rid', requirePerm('social.read'), wrap(async (req, res) => {
  const c = await carouselOf(req, res);
  if (!c) return;
  const blogOn = projects.has(projects.get(c.item.project_id), 'blog');
  const [cta, episodes, blogPost, dates] = await Promise.all([news.ctaOf(c.item), news.ctaEpisodes(c.item.project_id), blogOn ? blog.byNews(c.item.id) : null, blog.datesByNews([c.item.id])]);
  res.render('social/news-carousel', { title: 'Carrossel da notícia', tab: 'noticias', ...c, cta, episodes, dates: dates.get(c.item.id), blogOn, blogPost, storageOn: require('../config').storageConfigured, LINES: news.LINES, canWork: can(req.user, 'social.request'), canEdit: can(req.user, 'covers.edit'), MODELS: news.MODELS, VERSIONS: news.VERSIONS, day: c.item.day });
}));

router.post('/social/noticias/carrossel/:rid/legenda', requirePerm('social.request'), wrap(async (req, res) => {
  const c = await carouselOf(req, res);
  if (!c) return;
  const caption = String(req.body.legenda || '').replace(/\r/g, '').trim().slice(0, 2200);
  await db.query('UPDATE news_items SET caption = $2, updated_at = now() WHERE id = $1', [c.item.id, caption]);
  await req.flash('ok', 'Legenda salva.');
  res.redirect(`/social/noticias/carrossel/${req.params.rid}`);
}));

// "Trocar a chamada": newsletter, um episódio publicado ou o canal; refaz só o último slide.
router.post('/social/noticias/carrossel/:rid/chamada', requirePerm('social.request'), wrap(async (req, res) => {
  const c = await carouselOf(req, res);
  if (!c) return;
  try {
    await news.setCta(c.item, { kind: String(req.body.chamada || ''), episodeId: isIntId(String(req.body.episodio || '')) ? Number(req.body.episodio) : null, userId: req.user.id });
    await audit(req, 'noticias.chamada', 'news', c.item.id);
    await req.flash('ok', 'Chamada trocada.');
  } catch (err) { await req.flash('error', userMessage(err, 'Não deu para trocar a chamada agora. Tente de novo.', { log: 'Notícias' })); }
  res.redirect(`/social/noticias/carrossel/${req.params.rid}`);
}));

router.post('/social/noticias/carrossel/:rid/agendar', requirePerm('social.request'), wrap(async (req, res) => {
  const c = await carouselOf(req, res);
  if (!c) return;
  if (c.slides.length < ((news.MODELS[c.item.model] || {}).single ? 1 : 2)) { await req.flash('error', 'O post ainda não tem as imagens. Espere ficar pronto ou refaça.'); return res.redirect(`/social/noticias/carrossel/${req.params.rid}`); }
  if (c.item.gen_status === 'gerando') { await req.flash('error', 'O post está sendo refeito. Espere ficar pronto.'); return res.redirect(`/social/noticias/carrossel/${req.params.rid}`); }
  const url = await news.readyToPost(c.item.request_id);
  await audit(req, 'noticias.agendar', 'content_request', c.item.request_id);
  res.redirect(url);
}));

module.exports = router;
