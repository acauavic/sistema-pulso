// Gestão > Sistema > Categorias: tipos de vídeo e categorias de tarefa (criar, renomear, ativar e desativar). Ver services/catalog.js.
const express = require('express');
const { requirePerm } = require('../middleware');
const { wrap } = require('../utils/wrap');
const { audit } = require('../services/audit');
const catalog = require('../services/catalog');

const router = express.Router();
const PATH = '/gestao/categorias';
const TYPE = { video: 'video', tarefa: 'task' };
const back = (slug) => `${PATH}#${slug}`;

router.get(PATH, requirePerm('catalog.manage'), wrap(async (req, res) => {
  const [videos, tasks, vUse, tUse] = await Promise.all([catalog.list('video'), catalog.list('task'), catalog.usage('video'), catalog.usage('task')]);
  await catalog.refresh();
  const vf = require('../services/videoFormats'); const UP = require('../services/uploadPost').PLATFORMS;
  res.render('gestao/categorias', {
    title: 'Categorias', videos, tasks, vUse, tUse,
    rules: { summary: (k) => vf.summary(k), of: (k) => vf.rulesOf(k), FORMATS: vf.FORMATS, LABELS: vf.LABELS, SIZES: vf.SIZES, SIZE_LABELS: vf.SIZE_LABELS, SIZE_HINT: vf.SIZE_HINT,
      networks: Object.keys(UP).filter((p) => UP[p].clip).map((p) => ({ key: p, label: UP[p].label })), defaults: require('../services/uploadPost').DEFAULTS.clip },
  });
}));

router.post(`${PATH}/:slug`, requirePerm('catalog.manage'), wrap(async (req, res) => {
  const type = TYPE[req.params.slug];
  if (!type) return res.redirect(PATH);
  const r = await catalog.create(type, req.body.label);
  if (r.error) await req.flash('error', r.error);
  else {
    await audit(req, type === 'video' ? 'categoria.tipo_video_criado' : 'categoria.tarefa_criada', 'catalog', r.key, { nome: r.label });
    await req.flash('ok', `"${r.label}" criado. Já aparece nas listas de escolha.`);
  }
  return res.redirect(back(req.params.slug));
}));

// Regras do tipo de vídeo: formatos aceitos, capas que nascem, redes já marcadas ao publicar e Reel de teste (services/videoFormats).
router.post(`${PATH}/video/:key/regras`, requirePerm('catalog.manage'), wrap(async (req, res) => {
  if (!/^[a-z0-9_]{1,50}$/.test(req.params.key)) return res.redirect(PATH);
  const list = (v) => [].concat(v || []).map(String);
  const auto = { words: String(req.body.auto_palavras || ''), formats: list(req.body.auto_formatos), minSeconds: String(req.body.auto_minimo || '').trim() };
  const igTrial = String(req.body.reel_teste || '') === '1';
  const r = await catalog.setRules(req.params.key, { formats: list(req.body.formatos), sizes: list(req.body.capas), networks: list(req.body.redes), auto, igTrial });
  if (r.error) await req.flash('error', r.error);
  else {
    await audit(req, 'categoria.regras', 'catalog', req.params.key, { formatos: list(req.body.formatos), capas: list(req.body.capas), redes: list(req.body.redes), entra_sozinho: auto, reel_de_teste: igTrial });
    await req.flash('ok', 'Regras salvas. Valem para os próximos envios e para a janela de publicar; os cortes e as capas que já existem continuam.');
  }
  return res.redirect(back('video'));
}));

router.post(`${PATH}/:slug/:key`, requirePerm('catalog.manage'), wrap(async (req, res) => {
  const type = TYPE[req.params.slug];
  if (!type || !/^[a-z0-9_]{1,50}$/.test(req.params.key)) return res.redirect(PATH);
  const changes = {};
  if (req.body.label !== undefined) changes.label = req.body.label;
  if (req.body.ativo !== undefined) changes.active = req.body.ativo === '1';
  const r = await catalog.update(type, req.params.key, changes);
  if (r.error) await req.flash('error', r.error);
  else {
    await audit(req, 'categoria.editada', 'catalog', req.params.key, changes);
    await req.flash('ok', changes.active === false ? 'Desativado. Some das listas de escolha; o que já existe continua com o nome.' : 'Salvo.');
  }
  return res.redirect(back(req.params.slug));
}));

module.exports = router;
