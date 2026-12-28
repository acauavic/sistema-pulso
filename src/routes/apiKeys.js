// Gestão > Sistema > Chaves de API. A chave age como quem a criou, dentro do que foi marcado.
const express = require('express');
const { requirePerm } = require('../middleware');
const { AREAS, PERM_LABELS } = require('../permissions');
const { wrap, isIntId } = require('../utils/wrap');
const { audit } = require('../services/audit');
const keys = require('../services/apiKeys');
const roles = require('../services/roles');
const monitor = require('../services/apiAudit');
const { pageOf, paginate } = require('../utils/pager');

const router = express.Router();
const PATH = '/gestao/api';
const manage = requirePerm('api.manage');

async function page(req, res, extra = {}) {
  res.render('gestao/chaves', {
    title: 'Chaves de API', list: await keys.list(), AREAS, PERM_LABELS, R: roles, EXPIRY_DAYS: keys.EXPIRY_DAYS,
    projects: req.scope.projects, created: null, ...extra,
  });
}

router.get(PATH, manage, wrap((req, res) => page(req, res)));

// Chamadas de todas as chaves, o que mudou e alertas. Filtros: chave, tipo (acoes|recusas), ip, pagina.
router.get(`${PATH}/auditoria`, manage, wrap(async (req, res) => {
  const filter = { key: isIntId(req.query.chave) ? Number(req.query.chave) : null, kind: ['acoes', 'recusas'].includes(req.query.tipo) ? req.query.tipo : '', ip: String(req.query.ip || '').trim().slice(0, 60) };
  const at = pageOf(req, 100);
  const [alerts, all, list, changes] = await Promise.all([monitor.alerts(), monitor.hits(filter, at), keys.list(), monitor.changes(filter.key)]);
  const { rows: hits, pager } = paginate(req, all, at);
  res.render('gestao/api-auditoria', { title: 'Auditoria da API', alerts, hits, pager, keys: list, changes: at.page === 1 ? changes : [], filter, labels: require('../utils/auditLabels') });
}));

router.post(PATH, manage, wrap(async (req, res) => {
  const out = await keys.create(req.user, req.body, req.scope.projects.map((p) => p.id));
  if (out.error) { await req.flash('error', out.error); return res.redirect(PATH); }
  await audit(req, 'api.chave_criada', 'api_key', out.id, { nome: out.name });
  return page(req, res, { created: out }); // a chave aparece só nesta resposta: não é guardada nem vai em aviso
}));

router.get(`${PATH}/:id`, manage, wrap(async (req, res, next) => {
  const found = isIntId(req.params.id) && await keys.detail(req.params.id);
  if (!found) return next();
  return res.render('gestao/chave', { title: found.key.name, ...found, PERM_LABELS, projects: req.scope.projects });
}));

router.post(`${PATH}/:id/revogar`, manage, wrap(async (req, res) => {
  const gone = isIntId(req.params.id) && await keys.revoke(req.params.id, req.user.id);
  if (gone) await audit(req, 'api.chave_revogada', 'api_key', req.params.id, { nome: gone.name });
  await req.flash(gone ? 'ok' : 'error', gone ? `Chave ${gone.name} revogada. Ela parou de funcionar.` : 'Essa chave já não está ativa.');
  return res.redirect(PATH);
}));

module.exports = router;
