// Quem sou eu, o que dá para chamar e a documentação (tela e texto puro, para IA ler com a chave).
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { routes } = require('../services/apiAccess');

const router = express.Router();
const doc = (name) => fs.readFileSync(path.join(__dirname, '../../docs', name), 'utf8');
const url = (p) => `${String(config.appBaseUrl || '').replace(/\/$/, '')}${p}`;
const prompt = () => `Leia ${url('/api/docs.md')} com o cabeçalho "Authorization: Bearer $HSS_API_KEY" e use essa API para o que eu pedir.`;
const markdown = (res, text) => res.type('text/markdown; charset=utf-8').send(text);

// Documentação da API na tela, com a frase pronta para colar numa IA.
router.get('/api/docs', (req, res) => res.render('api-docs', { title: 'Documentação da API', guide: doc('api.md'), prompt: prompt() }));
// Guia em texto puro (Markdown), para uma IA ou outro sistema ler.
router.get('/api/docs.md', (req, res) => markdown(res, doc('api.md').replaceAll('](api-referencia.md)', `](${url('/api/docs/referencia.md')})`)));
// Referência de todas as rotas em texto puro.
router.get('/api/docs/referencia.md', (req, res) => markdown(res, doc('api-referencia.md')));
router.get('/api/studio/eu', (req, res) => res.json({
  ok: true,
  user: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
  key: req.apiKey?.name || null,
  docs: url('/api/docs.md'),
  projects: req.scope.projects.map((p) => ({ id: p.id, name: p.name, sigla: p.sigla, slug: p.slug })),
}));
router.get('/api/studio/rotas', (req, res) => res.json({ ok: true, routes: routes(req.app) }));

module.exports = router;
