// Roteiros: lista do dia de gravação, roteiro (texto e produção), Shorts, edição e teleprompter. As mesmas telas servem a
// equipe (/roteiros, com login) e quem entra pelo link pessoal (/acesso/roteiros, ver roteirosAcesso.js): `req.rt` diz quem é
// (papel e ator), o projeto e o endereço base. Spec: docs/superpowers/specs/2026-12-10-roteiros-design.md
const express = require('express');
const { wrap, isIntId } = require('../utils/wrap');
const { can } = require('../permissions');
const scope = require('../services/scope');
const projects = require('../services/projects');
const publicUrl = require('../services/publicUrl');
const rt = require('../services/roteiros');
const { render } = require('../services/roteiroRender');
const { COLEGA } = require('../scripts/importRoteiros');

const PARTES = { titulos: 'Títulos', miniaturas: 'Miniaturas', shorts: 'Shorts', telao: 'Números do telão', descricao: 'Descrição e capítulos' };

// O que cada papel pode. Equipe segue a função dela no projeto.
function allowed(req, action, projectId) {
  const { papel } = req.rt;
  if (papel === 'leitor') return action === 'read';
  if (papel === 'revisor') return ['read', 'write', 'answer', 'comment', 'revisar'].includes(action);
  const perm = { read: 'pautas.read', gravado: 'production.manage', links: 'roteiros.links' }[action] || 'pautas.write';
  return can(req.user, perm, projectId);
}
const deny = (res) => res.status(403).render('roteiros/aviso', { title: 'Sem permissão', message: 'Seu acesso não permite esta ação.' });
const notFound = (res) => res.status(404).render('roteiros/aviso', { title: 'Não encontrado', message: 'Este roteiro não existe ou não é deste projeto.' });

// Confere o projeto do item: equipe pelo recorte dela; link só o projeto dele.
function inProject(req, projectId) {
  if (req.rt.link) return Number(projectId) === Number(req.rt.link.project_id);
  try { scope.assert(req, projectId); return true; } catch { return false; }
}

// Projeto da lista: o do link, ou o escolhido no menu (se usa roteiros), ou o primeiro da pessoa que usa.
function listProject(req) {
  if (req.rt.link) return projects.get(req.rt.link.project_id);
  const list = ((req.scope && req.scope.projects) || []).filter((p) => projects.has(p, 'roteiros'));
  const cur = req.scope && req.scope.current && list.find((p) => Number(p.id) === Number(req.scope.current));
  const pick = cur || list.find((p) => Number(p.id) === Number(req.query.projeto)) || list[0];
  return pick ? projects.get(pick.id) || pick : null;
}

function locals(req, project, extra = {}) {
  const speakers = (project && project.speakers) || [];
  return {
    rt: req.rt, projeto: project, icon: require('../utils/icons').icon, flash: req.res.locals.flash || null, logo: `${publicUrl.brandDirOf(project && project.id)}/favicon.svg`,
    LABELS: rt.LABELS, PARTES, pode: (a) => allowed(req, a, project && project.id),
    texto: (html) => render(html, speakers), csrf: req.rt.csrf != null ? req.rt.csrf : (req.res.locals.csrf || ''),
    ...extra,
  };
}

// Texto do roteiro separado do bloco opcional "Para o colega".
function splitColega(html) {
  const i = String(html || '').indexOf(COLEGA);
  return i < 0 ? { roteiro: html || '', colega: '' } : { roteiro: html.slice(0, i), colega: html.slice(i + COLEGA.length) };
}

const back = (req, fallback) => { const v = String(req.body.voltar || ''); return v.startsWith(req.rt.base) && !v.includes('//') ? v : fallback; };
async function done(req, res, out, to, okMsg) {
  if (req.get('accept') === 'application/json') return res.status(out.error ? 400 : out.conflict ? 409 : 200).json(out.conflict ? { conflict: true } : out);
  if (out.error && req.flash) await req.flash('error', out.error);
  else if (okMsg && req.flash) await req.flash('ok', okMsg);
  return res.redirect(to);
}

function build() {
  const r = express.Router();

  // Lista: vídeos da sessão (na ordem) e Shorts.
  r.get('/', wrap(async (req, res) => {
    const project = listProject(req);
    if (!project) return res.render('roteiros/aviso', { title: 'Roteiros', message: 'Nenhum projeto seu usa Roteiros. Ligue o módulo em Gestão > Projetos.' });
    if (!allowed(req, 'read', project.id)) return deny(res);
    const data = await rt.listFor({ projectId: project.id, sessionId: isIntId(req.query.sessao) ? Number(req.query.sessao) : null, forLink: Boolean(req.rt.link) });
    const shortsList = req.rt.link ? data.shorts.filter((s) => !['ideia', 'escrita'].includes(s.status)) : data.shorts;
    const next = data.videos.find((v) => v.pauta_id && v.status !== 'gravado' && v.status !== 'descartado');
    res.render('roteiros/lista', locals(req, project, { title: `Roteiros · ${project.name}`, ...data, shorts: shortsList, next, aba: req.query.aba === 'shorts' ? 'shorts' : 'videos' }));
  }));

  // Roteiro novo (equipe): vídeo com o próximo número, na gravação mostrada.
  r.get('/novo', wrap(async (req, res) => {
    const project = listProject(req);
    if (req.rt.link || !project || !allowed(req, 'state', project.id)) return deny(res);
    const session = await rt.currentSession(project.id, isIntId(req.query.sessao) ? Number(req.query.sessao) : null);
    res.render('roteiros/novo', locals(req, project, { title: 'Novo roteiro', session }));
  }));
  r.post('/novo', wrap(async (req, res) => {
    const project = listProject(req);
    if (req.rt.link || !project || !allowed(req, 'state', project.id)) return deny(res);
    let sessionId = isIntId(req.body.sessao) ? Number(req.body.sessao) : null;
    if (sessionId && !(await rt.currentSession(project.id, sessionId))) sessionId = null; // sessão de outro projeto não vale
    const out = await rt.createRoteiro({ projectId: project.id, title: req.body.titulo, sessionId, formato: req.body.formato, actor: req.rt.actor });
    if (out.error) return done(req, res, out, `${req.rt.base}/novo`);
    return res.redirect(`${req.rt.base}/${out.pauta.id}?editar=1`);
  }));

  // Lista lateral (gaveta do PC): só o miolo, pedido pelo navegador.
  r.get('/lista-lateral', wrap(async (req, res) => {
    const project = listProject(req);
    if (!project || !allowed(req, 'read', project.id)) return res.status(204).end();
    const data = await rt.listFor({ projectId: project.id, forLink: Boolean(req.rt.link) });
    res.render('roteiros/_lista', locals(req, project, { ...data, aba: 'videos', atual: req.query.atual || '', lateral: true }));
  }));

  async function loadItem(req, res) {
    if (!isIntId(req.params.id)) { notFound(res); return null; }
    const item = await rt.getItem(Number(req.params.id));
    if (!item || !inProject(req, item.project_id)) { notFound(res); return null; }
    if (!allowed(req, 'read', item.project_id)) { deny(res); return null; }
    if (req.rt.link && ['ideia', 'escrita'].includes(item.status)) { notFound(res); return null; }
    return item;
  }
  async function loadShort(req, res) {
    if (!isIntId(req.params.id)) { notFound(res); return null; }
    const s = await rt.getShort(Number(req.params.id));
    if (!s || !inProject(req, s.project_id)) { notFound(res); return null; }
    if (!allowed(req, 'read', s.project_id)) { deny(res); return null; }
    if (req.rt.link) { // quem entra por link só vê Short de vídeo cujo roteiro já foi para revisão
      const { rows: [p] } = await require('../db/pool').query('SELECT state FROM pautas WHERE id = $1', [s.pauta_id]);
      if (!p || ['a_fazer', 'elaboracao'].includes(p.state)) { notFound(res); return null; }
    }
    return s;
  }

  r.get('/shorts/:id', wrap(async (req, res) => {
    const s = await loadShort(req, res); if (!s) return;
    const project = projects.get(s.project_id);
    res.render('roteiros/short', locals(req, project, { title: `Short ${s.position + 1} · ${s.episode_title}`, s, aba: req.query.aba === 'producao' && !req.rt.link ? 'producao' : 'roteiro', editar: req.query.editar }));
  }));

  r.get('/:id', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    const project = projects.get(item.project_id);
    const editar = req.query.editar === '1' && allowed(req, 'write', item.project_id);
    res.render('roteiros/item', locals(req, project, { title: `${item.title} · Roteiro`, item, partes: splitColega(item.body_html), aba: req.query.aba === 'producao' && !req.rt.link ? 'producao' : 'roteiro', editar }));
  }));

  r.get('/:id/producao/:parte', wrap(async (req, res) => {
    if (!PARTES[req.params.parte] || req.rt.link) return notFound(res); // produção é da equipe
    const item = await loadItem(req, res); if (!item) return;
    const project = projects.get(item.project_id);
    res.render('roteiros/parte', locals(req, project, { title: `${PARTES[req.params.parte]} · ${item.title}`, item, parte: req.params.parte, editar: req.query.editar === '1' && allowed(req, 'production', item.project_id) }));
  }));

  r.get('/:id/teleprompter', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    const project = projects.get(item.project_id);
    const data = await rt.listFor({ projectId: project.id, forLink: Boolean(req.rt.link) });
    const lista = data.videos.filter((v) => v.pauta_id && v.status !== 'descartado');
    const idx = lista.findIndex((v) => v.pauta_id === item.id);
    res.render('roteiros/teleprompter', locals(req, project, { title: `Teleprompter · ${item.title}`, item, partes: splitColega(item.body_html), lista, proximo: idx >= 0 ? lista[idx + 1] : null }));
  }));

  r.get('/shorts/:id/teleprompter', wrap(async (req, res) => {
    const s = await loadShort(req, res); if (!s) return;
    if (s.origem !== 'a_parte') return notFound(res);
    const project = projects.get(s.project_id);
    res.render('roteiros/teleprompter', locals(req, project, { title: `Teleprompter · Short ${s.position + 1}`, item: { id: s.pauta_id, title: `Short ${s.position + 1} · ${s.episode_title}`, status: s.status }, short: s, partes: { roteiro: `<p>${require('../services/richText').esc(s.trecho)}</p>`, colega: '' }, lista: [], proximo: null }));
  }));

  // ---- ações (POST): sem JS, formulário e redirect; com JS, JSON ----
  r.post('/:id/texto', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (!allowed(req, 'write', item.project_id)) return deny(res);
    const out = await rt.saveText({ pautaId: item.id, html: req.body.body_html, baseUpdatedAt: req.body.base, actor: req.rt.actor });
    if (out.conflict) {
      if (req.get('accept') === 'application/json') return res.status(409).json({ conflict: true });
      const project = projects.get(item.project_id);
      return res.status(409).render('roteiros/item', locals(req, project, { title: item.title, item: out.current, partes: splitColega(out.current.body_html), aba: 'roteiro', editar: true, rascunho: require('../services/richText').sanitize(String(req.body.body_html || '')).html, conflito: true }));
    }
    return done(req, res, out, `${req.rt.base}/${item.id}`, 'Texto salvo.');
  }));

  r.post('/:id/resposta', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (!allowed(req, 'answer', item.project_id)) return deny(res);
    const out = await rt.answer({ pautaId: item.id, approved: req.body.resposta === 'aprovar', note: req.body.recado, actor: req.rt.actor });
    return done(req, res, out, `${req.rt.base}/${item.id}`, req.body.resposta === 'aprovar' ? 'Roteiro aprovado.' : 'Ajuste pedido.');
  }));

  r.post('/:id/comentario', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (!allowed(req, 'comment', item.project_id)) return deny(res);
    const html = `<p>${require('../services/richText').esc(String(req.body.texto || '').trim()).replace(/\n+/g, '</p><p>')}</p>`;
    const out = await rt.comment({ pautaId: item.id, html, actor: req.rt.actor });
    return done(req, res, out, `${req.rt.base}/${item.id}#comentarios`, 'Comentário enviado.');
  }));

  r.post('/:id/estado', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    const move = req.body.mover;
    if (move === 'enviar' && (req.rt.link || !['ideia', 'escrita', 'ajustar'].includes(item.status))) return deny(res);
    // revisor devolve para revisão o que estava aprovado ou com ajuste; recuperar descartado é só da equipe
    if (!allowed(req, move === 'revisar' && item.status !== 'descartado' ? 'revisar' : 'state', item.project_id)) return deny(res);
    const out = await rt.setState({ pautaId: item.id, move, actor: req.rt.actor });
    return done(req, res, out, `${req.rt.base}/${item.id}`, { descartar: 'Roteiro descartado.', enviar: 'Enviado para revisão.' }[move] || 'Voltou para revisar.');
  }));

  r.post('/:id/producao', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (!allowed(req, 'production', item.project_id)) return deny(res);
    const f = {};
    for (const k of ['title_options', 'thumb_briefs', 'yt_description', 'keyword', 'chapters', 'pinned_comment', 'formato']) if (k in req.body) f[k] = req.body[k];
    if ('telao' in req.body) f.telao = String(req.body.telao || '').split('\n').map((l) => { const [dado, ...fonte] = l.split('|'); return { dado, fonte: fonte.join('|') }; });
    const out = await rt.saveProduction({ episodeId: item.episode_id, fields: f });
    return done(req, res, out, `${req.rt.base}/${item.id}/producao/${PARTES[req.body.parte] ? req.body.parte : 'titulos'}`, 'Salvo.');
  }));

  r.post('/:id/shorts', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (!allowed(req, 'production', item.project_id)) return deny(res);
    const out = await rt.addShort({ episodeId: item.episode_id, projectId: item.project_id, trecho: req.body.trecho, origem: req.body.origem, actor: req.rt.actor });
    return done(req, res, out, `${req.rt.base}/${item.id}/producao/shorts`, 'Short criado.');
  }));

  // Gravado: só a equipe com a permissão da produção. O vídeo precisa estar na sessão (é ela que dá a data e a parte do estúdio).
  r.post('/:id/gravado', wrap(async (req, res) => {
    const item = await loadItem(req, res); if (!item) return;
    if (req.rt.link || !allowed(req, 'gravado', item.project_id)) return deny(res);
    if (!item.session_id) return done(req, res, { error: 'Coloque o vídeo numa sessão de gravação antes de marcar gravado.' }, back(req, req.rt.base));
    const session = (await require('../db/pool').query('SELECT * FROM recording_sessions WHERE id = $1 AND project_id = $2', [item.session_id, item.project_id])).rows[0];
    if (!session) return done(req, res, { error: 'A sessão deste vídeo não foi encontrada.' }, back(req, req.rt.base));
    const out = await require('../services/sessions').markRecorded(session, item.episode_id, req.user);
    return done(req, res, out, back(req, req.rt.base), 'Marcado como gravado.');
  }));

  r.post('/shorts/:id', wrap(async (req, res) => {
    const s = await loadShort(req, res); if (!s) return;
    const acao = req.body.acao;
    const to = `${req.rt.base}/shorts/${s.id}${acao === 'producao' ? '?aba=producao' : ''}`;
    if (acao === 'aprovar' || acao === 'ajuste') {
      if (!allowed(req, 'answer', s.project_id)) return deny(res);
      return done(req, res, await rt.answer({ shortId: s.id, approved: acao === 'aprovar', note: req.body.recado, actor: req.rt.actor }), to, acao === 'aprovar' ? 'Short aprovado.' : 'Ajuste pedido.');
    }
    if (acao === 'comentario') {
      if (!allowed(req, 'comment', s.project_id)) return deny(res);
      const html = `<p>${require('../services/richText').esc(String(req.body.texto || '').trim())}</p>`;
      return done(req, res, await rt.comment({ shortId: s.id, html, actor: req.rt.actor }), to, 'Comentário enviado.');
    }
    if (acao === 'gravado') {
      if (req.rt.link || !allowed(req, 'gravado', s.project_id)) return deny(res);
      return done(req, res, await rt.setShortRecorded({ shortId: s.id, recorded: req.body.feito !== '0', actor: req.rt.actor }), back(req, to), 'Short marcado.');
    }
    if (acao === 'descartar' || acao === 'revisar') {
      if (!allowed(req, acao === 'revisar' && s.status !== 'descartado' ? 'revisar' : 'state', s.project_id)) return deny(res);
      return done(req, res, await rt.setState({ shortId: s.id, move: acao, actor: req.rt.actor }), to, 'Feito.');
    }
    if (!allowed(req, 'production', s.project_id)) return deny(res);
    return done(req, res, await rt.saveShort({ shortId: s.id, fields: req.body }), to, 'Salvo.');
  }));

  return r;
}

// "Voltar ao Studio": a tela do Studio de onde a pessoa entrou no app. Vem do Referer (mesmo endereço, fora do app) e fica num
// cookie só de /roteiros; navegar dentro do app não troca. Sem nada guardado, volta para o Início.
const VOLTA = 'rt_volta';
const volta = (v) => { const s = String(v || ''); return /^\/(?!\/)[^\s]*$/.test(s) && !/^\/(roteiros|acesso|login)(\/|\?|$)/.test(s) ? s.slice(0, 300) : null; };
function guardarVolta(req, res) {
  const ref = req.get('referer'); if (!ref) return;
  let u; try { u = new URL(ref); } catch { return; }
  if (u.host !== req.get('host')) return;
  const alvo = volta(u.pathname + u.search);
  if (alvo) res.append('Set-Cookie', `${VOLTA}=${encodeURIComponent(alvo)}; Path=/roteiros; HttpOnly; SameSite=Lax; Max-Age=86400`);
}

// Equipe: /roteiros, depois do login.
const team = express.Router();
team.use('/roteiros', (req, res, next) => { req.rt = { base: '/roteiros', papel: 'equipe', actor: { user: req.user } }; if (req.method === 'GET') guardarVolta(req, res); next(); });
team.get('/roteiros/voltar', (req, res) => {
  const { parseCookies } = require('../auth/sessions');
  res.redirect(volta(decodeURIComponent(parseCookies(req.headers.cookie)[VOLTA] || '')) || '/');
});
team.use('/roteiros', require('./roteirosLinks'));
team.use('/roteiros', build());

module.exports = team;
module.exports.build = build;
module.exports.allowed = allowed;
