// Gestão > Convites e parcerias > Links curtos: criar, mudar o destino, baixar o QR Code e dar destino ao que chegou sem.
const express = require('express');
const { requirePerm } = require('../middleware');
const { wrap } = require('../utils/wrap');
const { audit } = require('../services/audit');
const links = require('../services/shortLinks');

const router = express.Router();
const PATH = '/gestao/links';
const PERM = requirePerm('integrations.manage');

router.get(PATH, PERM, wrap(async (req, res) => {
  res.render('gestao/links', { title: 'Links curtos', ...(await links.list()), active: links.active(), linkHost: links.host(), shortUrlOf: links.shortUrlOf, targetOf: links.targetOf });
}));

router.get(`${PATH}/:id(\\d+)/qr.png`, PERM, wrap(async (req, res, next) => {
  const { rows: [row] } = await require('../db/pool').query('SELECT keyword FROM short_links WHERE id = $1', [req.params.id]);
  if (!row) return next();
  return res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="qr-${row.keyword}.png"` }).send(await links.qrPng(row.keyword));
}));

const saveRoute = wrap(async (req, res) => {
  const r = await links.save(req.params.id || null, { keyword: req.body.nome, url: req.body.destino, title: req.body.titulo, userId: req.user.id });
  if (r.error) await req.flash('error', r.error);
  else {
    await audit(req, req.params.id ? 'link_curto.editado' : 'link_curto.criado', 'short_link', r.link.id, { nome: r.link.keyword, destino: r.link.url });
    await req.flash('ok', req.params.id ? `Destino salvo. ${links.host()}/${r.link.keyword} e o QR Code dele já levam para lá.` : `Link criado: ${links.shortUrlOf(r.link.keyword)}`);
  }
  return res.redirect(PATH);
});
router.post(PATH, PERM, saveRoute);
router.post(`${PATH}/:id(\\d+)`, PERM, saveRoute);

module.exports = router;
