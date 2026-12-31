// Janela "Foto" (partials/image-picker.ejs, public/imagens.js): buscar foto com licença ou gerar com IA, para três lugares:
//   blog:<id>     a foto da matéria          noticia:<pedido>  a capa do carrossel da notícia          capa:<id>  o editor de capas
// O alvo é conferido aqui (permissão e projeto) em toda chamada. Ver services/imageAssets.js.
const express = require('express');
const db = require('../db/pool');
const config = require('../config');
const blog = require('../services/blog');
const news = require('../services/news');
const images = require('../services/imageAssets');
const webImage = require('../services/webImage');
const projects = require('../services/projects');
const scope = require('../services/scope');
const { audit } = require('../services/audit');
const { can } = require('../permissions');
const { userMessage } = require('../utils/userMessage');
const { wrap, isIntId } = require('../utils/wrap');

const router = express.Router();
const limiter = (name, max) => require('../auth/rateLimit').createLimiter({ name, max, windowMs: 10 * 60_000 });
const searchLimit = limiter('imagens-busca', 60); const makeLimit = limiter('imagens-ia', 12);

// O lugar que vai receber a foto: { kind, where, projectId, title, text, pair } ou null. `pair`: a outra peça da mesma notícia que está sem foto.
async function targetOf(req) {
  const [kind, id] = String(req.body?.alvo || req.query.alvo || '').split(':');
  if (!isIntId(id)) return null;
  const mine = (pid) => scope.idsOf(req).includes(pid);
  const on = (pid, mod) => mine(pid) && projects.has(projects.get(pid), mod);
  if (kind === 'blog' && can(req.user, 'social.request')) {
    const post = await blog.full(Number(id));
    if (!post || !on(post.project_id, 'blog')) return null;
    return { kind, where: 'blog', projectId: post.project_id, title: post.title, text: [post.deck, post.body].filter(Boolean).join('\n'), post, entity: ['blog_post', post.id] };
  }
  if (kind === 'noticia' && can(req.user, 'social.request')) {
    const c = await news.carousel(Number(id));
    if (!c || !on(c.item.project_id, 'noticias')) return null;
    return { kind, where: 'social', projectId: c.item.project_id, title: c.item.title, text: [c.item.summary, c.item.caption].filter(Boolean).join('\n'), item: c.item, entity: ['news', c.item.id] };
  }
  if (kind === 'capa' && can(req.user, 'covers.edit')) {
    const { rows: [c] } = await db.query(
      `SELECT c.*, coalesce(cl.project_id, e.project_id, r.project_id) AS project_id, coalesce(cl.post_title, cl.title, r.title, e.title) AS about, coalesce(cl.transcript, m.yt_description, r.briefing) AS about_text
         FROM episode_covers c LEFT JOIN episode_clips cl ON cl.id = c.clip_id LEFT JOIN episodes e ON e.id = c.episode_id LEFT JOIN episode_metadata m ON m.episode_id = c.episode_id LEFT JOIN content_requests r ON r.id = c.request_id WHERE c.id = $1`, [id]);
    if (!c || !mine(c.project_id)) return null;
    const words = (c.spec?.layers || []).filter((l) => l.type === 'text' && (l.role || 'main') === 'main').map((l) => l.text).join(' ');
    return { kind, where: 'social', projectId: c.project_id, title: words || c.about || 'Post', text: [c.about, c.about_text].filter(Boolean).join('\n'), cover: c, entity: ['cover', c.id] };
  }
  return null;
}
const json = (fn) => wrap(async (req, res) => {
  if (!config.storageConfigured) return res.status(503).json({ ok: false, error: 'O armazenamento de arquivos não está configurado.' });
  const target = await targetOf(req);
  if (!target) return res.status(404).json({ ok: false, error: 'Não encontrei a peça, ou sua função não troca a foto dela.' });
  try { return res.json({ ok: true, ...(await fn(req, target)) }); } catch (err) {
    return res.status(err.status || (err.expose ? 400 : 500)).json({ ok: false, error: userMessage(err, 'Não deu certo agora. Tente de novo.', { log: 'imagens' }) });
  }
});
const tooMany = () => Object.assign(new Error('Muitos pedidos seguidos. Espere alguns minutos.'), { expose: true, status: 429 });

router.post('/imagens/sugestao', json(async (req, t) => {
  if (!await searchLimit.hit(req.user.id)) throw tooMany();
  const off = await require('../services/ai').whyOff('imagem');
  return { ...(await images.suggest(t)), iaOff: off };
}));
router.get('/imagens/buscar', json(async (req, t) => {
  if (!await searchLimit.hit(req.user.id)) throw tooMany();
  return { results: await images.search(req.query.q, { where: t.where }) };
}));
router.get('/imagens/previa', wrap(async (req, res) => {
  if (!req.user) return res.status(403).end();
  const img = await images.thumb(req.query.t);
  if (!img) return res.status(404).type('text').send('Sem miniatura.');
  return res.set({ 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' }).type(img.type).send(img.body);
}));
router.post('/imagens/gerar', json(async (req, t) => {
  if (!await makeLimit.hit(req.user.id)) throw tooMany();
  const a = await images.generate({ scene: req.body.cena, style: req.body.estilo, where: t.where, projectId: t.projectId, userId: req.user.id });
  await audit(req, 'imagem.gerada', t.entity[0], t.entity[1], { imagem: a.id, estilo: a.style });
  return { id: a.id, src: `/imagens/${a.id}`, credit: images.creditOf(a), w: a.width, h: a.height };
}));
router.get('/imagens/:id', wrap(async (req, res) => {
  const a = req.user && isIntId(req.params.id) ? await images.get(Number(req.params.id)) : null;
  if (!a || !scope.idsOf(req).includes(a.project_id)) return res.status(404).type('text').send('Imagem não encontrada.');
  const headers = { 'Cache-Control': 'private, max-age=86400' };
  return webImage.send(req, res, { key: a.storage_key, maxSide: 1200, headers, fallback: async () => res.set(headers).type('image/jpeg').send(await images.buffer(a)) });
}));

// Usa a foto: `t` (resultado da busca) ou `imagem` (gerada). `tambem=1`: põe também na outra peça da mesma notícia.
router.post('/imagens/usar', json(async (req, t) => {
  const opts = { projectId: t.projectId, userId: req.user.id, where: t.where };
  const asset = isIntId(String(req.body.imagem || '')) ? await images.get(Number(req.body.imagem)) : await images.fromBank(req.body.t, opts);
  if (!asset || asset.project_id !== t.projectId || (asset.kind === 'banco' && !images.okFor(asset.license, t.where))) throw Object.assign(new Error('Esta foto não vale mais. Escolha de novo.'), { expose: true });
  const alt = String(req.body.descricao || '').trim();
  const out = {}; const said = [];
  if (t.kind === 'capa') {
    const c = t.cover;
    const frame = await require('../services/coverStore').addCustomImage(c.episode_id, { buffer: await images.buffer(asset), clipId: c.clip_id || null, requestId: !c.episode_id && !c.clip_id ? c.request_id : null, analyze: 'later' });
    if (frame.error) throw Object.assign(new Error(frame.error), { expose: true });
    out.frame = { id: frame.id, ref: `f${frame.id}`, width: frame.width, height: frame.height, at_ms: 0, score: null, analysis: { rostos: [], caixas_de_texto: [], custom: true, unchecked: true, from_file: null } };
    out.credit = images.creditOf(asset);
  } else {
    if (t.kind === 'blog') { await blog.setAsset(t.post, asset, alt); said.push('Foto na matéria.'); } else { await news.setPhoto(t.item, asset, req.user.id); said.push('Foto na capa do post.'); }
    if (req.body.tambem === '1') { // a outra peça é um extra: se não der, a primeira fica e a tela diz o motivo
      try {
        if (t.kind === 'noticia') {
          const post = await blog.byNews(t.item.id);
          if (post) { await blog.setAsset(post, asset, alt); said.push('E na matéria do blog.'); }
        } else if (t.post.request_id) {
          if (asset.kind === 'banco' && !images.okFor(asset.license, 'social')) said.push('A capa do post ficou como estava: a licença desta foto (CC BY-SA) não combina com texto por cima.');
          else { await news.setPhoto((await news.carousel(t.post.request_id)).item, asset, req.user.id); said.push('E na capa do post.'); }
        }
      } catch (err) { said.push(`Na outra peça não deu: ${userMessage(err, 'tente por lá.', { log: 'imagens' })}`); }
    }
    await req.flash('ok', said.join(' '));
  }
  await audit(req, 'imagem.usada', t.entity[0], t.entity[1], { imagem: asset.id, origem: asset.kind === 'ia' ? 'IA' : asset.source, licenca: asset.license_label });
  return out;
}));

module.exports = router;
