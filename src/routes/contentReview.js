// Revisão de cortes e posts (services/contentReview.js): mandar para revisão com o comentário, devolver e marcar como revisado.
// O projeto do item é conferido pela guarda do endereço (services/scope.js, ITEMS); a permissão, no serviço, no projeto do item.
const express = require('express');
const review = require('../services/contentReview');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { wrap, isIntId } = require('../utils/wrap');
const fmt = require('../utils/format');

const router = express.Router();
const KIND = { cortes: 'clip', capas: 'cover' };
const PATHS = (action) => [`/cortes/:id/revisao/${action}`, `/capas/:id/revisao/${action}`];
const kindOf = (req) => KIND[req.path.split('/')[1]];
// de onde a pessoa veio: a página do corte, ou a lista de posts com os filtros dela
const backTo = (req, kind, item) => {
  const v = String(req.body.voltar || '');
  if (/^\/conteudo\?[\w\-~|%=&.+]*(#[\w-]+)?$/.test(v) && v.length < 1500) return v;
  return review.KINDS[kind].url(item);
};
const notFound = (res) => res.status(404).render('error', { title: 'Não encontrado', message: 'Este conteúdo não existe mais. Se foi apagado, pode estar na lixeira.' });

router.post(PATHS('mandar'), requirePerm('episodes.read'), wrap(async (req, res) => {
  const kind = kindOf(req);
  const [item] = isIntId(req.params.id) ? await review.load(kind, [Number(req.params.id)]) : [];
  if (!item) return notFound(res);
  const out = await review.send(kind, [item.id], { user: req.user, to: req.body.com || null, body: req.body.texto, html: req.body.texto_html, attachmentIds: [].concat(req.body.anexos || []) });
  const why = out.error || (out.skipped.length ? out.skipped[0].why : null);
  if (why) await req.flash('error', why);
  else {
    await audit(req, `${kind === 'clip' ? 'corte' : 'capas'}.para_revisao`, kind, item.id, { com: out.person?.name || null });
    const held = item.queued ? ' A publicação agendada espera até você marcar como revisado.' : '';
    await req.flash('ok', `Mandado para revisão${out.person ? ` com ${out.person.name.split(' ')[0]}` : ''}.${held}`);
  }
  return res.redirect(backTo(req, kind, item));
}));

router.post(PATHS('voltou'), requirePerm('episodes.read'), wrap(async (req, res) => {
  const kind = kindOf(req);
  if (!isIntId(req.params.id)) return notFound(res);
  const out = await review.giveBack(kind, req.params.id, req.user);
  if (out.status === 404) return notFound(res);
  if (out.error) await req.flash('error', out.error);
  else {
    await audit(req, `${kind === 'clip' ? 'corte' : 'capas'}.voltou_da_revisao`, kind, out.item.id);
    await req.flash('ok', 'Devolvido para conferir. Quem pediu recebeu o aviso.');
  }
  return res.redirect(backTo(req, kind, out.item || { id: Number(req.params.id) }));
}));

router.post(PATHS('revisado'), requirePerm('episodes.read'), wrap(async (req, res) => {
  const kind = kindOf(req);
  const [item] = isIntId(req.params.id) ? await review.load(kind, [Number(req.params.id)]) : [];
  if (!item) return notFound(res);
  const out = await review.approve(kind, [item.id], req.user);
  if (out.skipped.length) await req.flash('error', out.skipped[0].why);
  else {
    await audit(req, `${kind === 'clip' ? 'corte' : 'capas'}.revisado`, kind, item.id);
    await req.flash('ok', `Marcado como revisado.${out.queued ? ' A publicação que esperava sai no horário marcado ou, se ele já passou, em seguida.' : ''}`);
  }
  return res.redirect(backTo(req, kind, item));
}));

// Várias de uma vez (barra de seleção de Conteúdo). Usada por routes/contentBulk.js. Devolve a mensagem para a pessoa.
async function bulk(req, kind, ids) {
  const K = review.KINDS[kind]; const n = (list) => fmt.plural(list.length, K.one, K.many);
  const left = (out) => (out.skipped.length ? ` ${n(out.skipped)} de fora: ${out.skipped[0].why}` : '');
  if (req.body.acao === 'revisao') {
    const out = await review.send(kind, ids, { user: req.user, to: req.body.com || null, body: req.body.texto });
    if (out.error) return { error: out.error };
    if (!out.ok.length) return { error: out.skipped[0]?.why || 'Nada foi mandado para revisão.' };
    await audit(req, `${kind === 'clip' ? 'corte' : 'capas'}.para_revisao`, kind, null, { ids: out.ok.map((x) => x.id), com: out.person?.name || null, em_massa: true });
    return { ok: `${n(out.ok)} em revisão${out.person ? ` com ${out.person.name.split(' ')[0]}` : ''}.${left(out)}` };
  }
  const out = await review.approve(kind, ids, req.user);
  if (!out.ok.length) return { error: out.skipped[0]?.why || 'Nada foi marcado.' };
  await audit(req, `${kind === 'clip' ? 'corte' : 'capas'}.revisado`, kind, null, { ids: out.ok.map((x) => x.id), em_massa: true });
  return { ok: `${n(out.ok)} como ${out.ok.length === 1 ? 'revisado' : 'revisados'}.${out.queued ? ' As publicações que esperavam saem no horário marcado ou, se ele já passou, em seguida.' : ''}${left(out)}` };
}

module.exports = router;
module.exports.bulk = bulk;
