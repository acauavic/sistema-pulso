// Só para quem chama com chave de API: quem sou eu e o que dá para chamar.
const express = require('express');
const { routes } = require('../services/apiAccess');

const router = express.Router();
router.get('/api/studio/eu', (req, res) => res.json({
  ok: true,
  user: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
  key: req.apiKey?.name || null,
  projects: req.scope.projects.map((p) => ({ id: p.id, name: p.name, sigla: p.sigla, slug: p.slug })),
}));
router.get('/api/studio/rotas', (req, res) => res.json({ ok: true, routes: routes(req.app) }));

module.exports = router;
