// Novidades: histórico de versões do sistema e o aviso de atualização (visto uma vez por versão, por pessoa).
const express = require('express');
const releases = require('../services/releases');
const { requireAuth } = require('../middleware');
const { wrap } = require('../utils/wrap');
const { pageOf, paginate } = require('../utils/pager');

const PAGE = 10; // versões por página: a lista inteira passava de 200 e a página ficava com 60 mil pixels

const router = express.Router();

router.get('/novidades', requireAuth, wrap(async (req, res) => {
  await releases.markSeen(req.user.id);
  const pg = pageOf(req, PAGE);
  const { rows, pager } = paginate(req, releases.list.slice(pg.offset, pg.offset + pg.limit), pg);
  res.render('releases/index', { title: 'Novidades', releases: rows, pager, kinds: releases.KINDS });
}));

// Dispensar o aviso sem abrir a página. Volta para onde a pessoa estava (só caminhos do próprio painel).
router.post('/novidades/visto', requireAuth, wrap(async (req, res) => {
  await releases.markSeen(req.user.id);
  const back = String(req.body.voltar || '/');
  res.redirect(/^\/(?![\/\\])/.test(back) ? back : '/'); // "/\\evil.com" o navegador lê como //evil.com
}));

module.exports = router;
