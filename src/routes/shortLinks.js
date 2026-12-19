// Gestão > Ferramentas > QR Codes e links: criar o QR Code de um link curto, trocar o destino sem mudar o QR Code, baixar e dar
// destino ao endereço que chegou sem. Ferramenta nova entra no grupo Ferramentas de partials/gestao-nav.ejs.
const express = require('express');
const { requirePerm } = require('../middleware');
const { wrap } = require('../utils/wrap');
const { audit } = require('../services/audit');
const links = require('../services/shortLinks');

const router = express.Router();
const PATH = '/gestao/ferramentas/qr-codes';
const PERM = requirePerm('integrations.manage');

router.get(['/gestao/ferramentas', '/gestao/links'], PERM, (req, res) => res.redirect(PATH)); // a tela nasceu em /gestao/links

router.get(PATH, PERM, wrap(async (req, res) => {
  const shown = /^\d{1,9}$/.test(String(req.query.qr || '')) ? await links.byId(req.query.qr) : null; // ?qr=12 abre a janela daquele QR Code
  res.render('gestao/links', { title: 'QR Codes e links', path: PATH, shown, ...(await links.list()), active: links.active(), linkHost: links.host(), shortUrlOf: links.shortUrlOf, targetOf: links.targetOf });
}));

// A imagem: PNG para arte e vídeo, SVG para gráfica (e para as miniaturas da tela). ?baixar=1 salva o arquivo.
router.get(`${PATH}/:id(\\d+)/qr.:format(png|svg)`, PERM, wrap(async (req, res, next) => {
  const row = await links.byId(req.params.id);
  if (!row) return next();
  const svg = req.params.format === 'svg';
  res.set({ 'Content-Type': svg ? 'image/svg+xml' : 'image/png', 'Cache-Control': 'private, max-age=86400' });
  if (req.query.baixar) res.set('Content-Disposition', `attachment; filename="qr-${row.keyword}.${req.params.format}"`);
  return res.send(await (svg ? links.qrSvg(row.keyword) : links.qrPng(row.keyword)));
}));

const saveRoute = wrap(async (req, res) => {
  const r = await links.save(req.params.id || null, { keyword: req.body.nome, url: req.body.destino, title: req.body.titulo, userId: req.user.id });
  if (r.error) await req.flash('error', r.error);
  else {
    await audit(req, req.params.id ? 'link_curto.editado' : 'link_curto.criado', 'short_link', r.link.id, { nome: r.link.keyword, destino: r.link.url });
    if (!req.params.id) return res.redirect(`${PATH}?qr=${r.link.id}`); // nasce com o QR Code na tela, pronto para baixar
    await req.flash('ok', `Destino salvo. O QR Code de ${links.host()}/${r.link.keyword} continua o mesmo e já leva para lá.`);
  }
  return res.redirect(PATH);
});
router.post(PATH, PERM, saveRoute);
router.post(`${PATH}/:id(\\d+)`, PERM, saveRoute);

module.exports = router;
