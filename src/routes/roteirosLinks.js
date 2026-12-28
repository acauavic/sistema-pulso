// Roteiros > Links pessoais (equipe): criar o link de quem revisa ou acompanha, copiar a mensagem para o WhatsApp e revogar.
const express = require('express');
const { wrap, isIntId } = require('../utils/wrap');
const { can } = require('../permissions');
const projects = require('../services/projects');
const publicUrl = require('../services/publicUrl');
const links = require('../services/accessLinks');
const { audit } = require('../services/audit');

const router = express.Router();

function projectOf(req) {
  const list = ((req.scope && req.scope.projects) || []).filter((p) => projects.has(p, 'roteiros') && can(req.user, 'roteiros.links', p.id));
  const want = Number(req.body && req.body.projeto) || Number(req.query.projeto) || Number(req.scope && req.scope.current);
  const pick = list.find((p) => Number(p.id) === want) || list[0];
  return pick ? projects.get(pick.id) || pick : null;
}
const view = (res, project, extra = {}) => res.render('roteiros/links', {
  title: `Links pessoais · ${project.name}`, projeto: project, rt: { base: '/roteiros', papel: 'equipe' }, icon: require('../utils/icons').icon,
  logo: `${publicUrl.brandDirOf(project.id)}/favicon.svg`, csrf: res.locals.csrf, flash: res.locals.flash || null, ROLES: links.ROLES, ...extra,
});

router.get('/links', wrap(async (req, res) => {
  const project = projectOf(req);
  if (!project) return res.status(403).render('roteiros/aviso', { title: 'Sem permissão', message: 'Sua função não cria links de revisão.', rt: { base: '/roteiros' }, logo: '/static/favicon.svg', csrf: '', flash: null });
  return view(res, project, { lista: await links.listFor(project.id) });
}));

router.post('/links', wrap(async (req, res) => {
  const project = projectOf(req);
  if (!project) return res.status(403).render('roteiros/aviso', { title: 'Sem permissão', message: 'Sua função não cria links de revisão.', rt: { base: '/roteiros' }, logo: '/static/favicon.svg', csrf: '', flash: null });
  const out = await links.create({ projectId: project.id, name: req.body.nome, role: req.body.papel, user: req.user });
  if (out.error) { await req.flash('error', out.error); return res.redirect('/roteiros/links'); }
  await audit(req, 'roteiros.link_criado', 'project_access_link', out.link.id, { nome: out.link.name, papel: out.link.role });
  // A mensagem com o token aparece uma vez só, nesta resposta: depois o sistema só guarda o hash.
  return view(res, project, { lista: await links.listFor(project.id), novo: { link: out.link, mensagem: links.message(out.link, out.token, project) } });
}));

router.post('/links/:id/revogar', wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return res.redirect('/roteiros/links');
  const { rows: [l] } = await require('../db/pool').query('SELECT * FROM project_access_links WHERE id = $1', [req.params.id]);
  const pode = l && ((req.scope && req.scope.projects) || []).some((p) => Number(p.id) === Number(l.project_id)) && can(req.user, 'roteiros.links', l.project_id);
  if (!pode) { await req.flash('error', 'Link não encontrado nos seus projetos.'); return res.redirect('/roteiros/links'); }
  await links.revoke(l.id, req.user);
  await audit(req, 'roteiros.link_revogado', 'project_access_link', l.id, { nome: l.name });
  await req.flash('ok', `Link de ${l.name} revogado.`);
  return res.redirect(`/roteiros/links?projeto=${l.project_id}`);
}));

module.exports = router;
