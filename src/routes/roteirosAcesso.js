// Roteiros por link pessoal (/acesso): quem revisa ou acompanha entra sem senha. Antes da sessão do painel: o cookie daqui
// (Path=/acesso) não abre nada do painel, e o do painel não é usado aqui. As telas são as mesmas da equipe (routes/roteiros.js).
const express = require('express');
const links = require('../services/accessLinks');
const projects = require('../services/projects');
const { createLimiter } = require('../auth/rateLimit');
const { wrap } = require('../utils/wrap');
const { build } = require('./roteiros');

const router = express.Router();
const BOT_RE = /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|linkedin|skype|embedly|curl|wget/i;
const viewLimiter = createLimiter({ name: 'roteiros_ver', max: 300, windowMs: 10 * 60_000 });
const writeLimiter = createLimiter({ name: 'roteiros_escrita', max: 60, windowMs: 10 * 60_000 });

const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store',
};
const aviso = (res, status, title, message) => res.status(status).render('roteiros/aviso', { title, message, rt: { base: '' }, logo: '/static/favicon.svg', csrf: '', flash: null });

router.use('/acesso', (req, res, next) => { res.set(HEADERS); next(); });

// O link do WhatsApp: cria a sessão e vai para a lista (endereço limpo, sem o token).
router.get('/acesso/:token', wrap(async (req, res, next) => {
  if (req.params.token === 'roteiros') return next();
  if (!(await viewLimiter.hit(req.ip))) return aviso(res, 429, 'Muitas tentativas', 'Espere alguns minutos e abra o link de novo.');
  const link = await links.byToken(req.params.token);
  if (!link) return aviso(res, 404, 'Link encerrado', 'Este link não vale mais. Peça um novo à equipe.');
  const certo = require('../services/hostContext').wrongHost(req, link.project_id);
  if (certo) return res.redirect(302, certo); // o cookie nasce no domínio do projeto
  if (BOT_RE.test(req.get('user-agent') || '')) return aviso(res, 200, 'Roteiros', 'Abra este link no navegador do celular ou do computador.');
  await links.startSession(res, link, req);
  return res.redirect('/acesso/roteiros');
}));

// Daqui em diante, só com a sessão do link. POST confere o token do formulário e o limite de escrita.
router.use('/acesso/roteiros', wrap(async (req, res, next) => {
  const s = await links.load(req);
  if (!s) { links.clear(res); return aviso(res, 401, 'Link encerrado', 'Seu acesso terminou ou foi trocado. Peça um novo link à equipe.'); }
  if (req.method === 'POST') {
    if (!links.csrfOk(s, req.body && req.body._csrf)) return aviso(res, 403, 'Página vencida', 'Volte, recarregue a página e tente de novo.');
    if (!(await writeLimiter.hit(`l${s.link.id}`))) return aviso(res, 429, 'Muitas ações seguidas', 'Espere alguns minutos e tente de novo.');
  } else if (!(await viewLimiter.hit(`l${s.link.id}`))) return aviso(res, 429, 'Muitas páginas seguidas', 'Espere alguns minutos e tente de novo.');
  await projects.refresh();
  req.rt = { base: '/acesso/roteiros', papel: s.link.role, link: s.link, actor: { link: s.link }, csrf: s.csrf };
  return next();
}));
router.use('/acesso/roteiros', build());

module.exports = router;
