// Gestão > Sistema > IA: que modelo atende cada função, a reserva, o que está ligado e o consumo. Ver services/ai.js e aiCatalog.js.
const express = require('express');
const { requirePerm } = require('../middleware');
const { wrap } = require('../utils/wrap');
const { audit } = require('../services/audit');
const ai = require('../services/ai');
const usage = require('../services/aiUsage');
const C = require('../services/aiCatalog');

const router = express.Router();
const PATH = '/gestao/ia';
const perm = requirePerm('integrations.manage');
const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');

router.get(PATH, perm, wrap(async (req, res) => {
  const [{ features, providers }, r, replies] = await Promise.all([ai.overview(), usage.report(30), require('../services/commentReplies').getConfig()]);
  const used = Object.fromEntries(r.features.map((f) => [f.feature, f]));
  const byProvider = {};
  for (const m of r.models) { const p = (byProvider[m.provider] ||= { calls: 0, cost: 0 }); p.calls += m.calls; p.cost += m.cost; }
  res.render('gestao/ia', {
    title: 'Inteligência artificial', features, groups: C.GROUPS, used, stopped: r.stopped, models: C.models(), priceOf: C.priceOf, groq: require('../config').groqConfigured,
    providers: providers.map((p) => ({ ...p, calls: 0, cost: 0, ...byProvider[p.key], stop: r.stopped.find((s) => s.provider === p.key) || null })),
    // a função pode estar ligada aqui e parada na tela dela: diz onde
    elsewhere: replies.on ? {} : { comentarios: 'As respostas estão desligadas em Social > Comentários.', comentarios_direct: 'As respostas estão desligadas em Social > Comentários.' },
  });
}));

// Uma mudança: salva, registra na auditoria e volta com a frase.
const change = (run) => wrap(async (req, res) => {
  const { error, action, target, data, ok } = await run(req);
  if (error) await req.flash('error', error);
  else { if (action) await audit(req, action, 'ai', target, data); await req.flash('ok', ok); }
  res.redirect(PATH);
});
// Sem a conta que só faz uma coisa: quem fica no lugar.
const without = (only) => (require('../config').groqConfigured ? `a ${only} passa para a Groq.` : `a ${only} para.`);
const nameOf = (id) => (id ? C.model(id).label : 'sem reserva');

router.post(`${PATH}/provedor/:key`, perm, change(async (req) => {
  const { key } = req.params; const on = req.body.ativo === '1';
  const r = await ai.setProvider(key, on);
  if (r.error) return r;
  const { label, only } = C.ACCOUNTS[key];
  if (only) return { action: 'ia.provedor', target: key, data: { ativo: on }, ok: on ? `${label} ativada: ela faz a ${only}.` : `${label} desativada: ${without(only)}` };
  return { action: 'ia.provedor', target: key, data: { ativo: on }, ok: on ? `${label} ativado.` : `${label} desativado. As funções dele passam para a reserva; as que não têm reserva param.` };
}));

// A chave da conta. Nunca volta para a tela nem para a auditoria: só o provedor e quem mudou.
router.post(`${PATH}/provedor/:key/chave`, perm, change(async (req) => {
  const { key } = req.params;
  const r = await ai.setKey(key, typeof req.body.chave === 'string' ? req.body.chave : '', req.user.id);
  if (r.error) return r;
  const { where } = C.ACCOUNTS[key];
  const tail = !r.problem ? `${r.model.label} respondeu ao teste.` : r.problem === 'credito' ? `Mas a conta está sem crédito: ponha crédito no ${where}.` : 'Mas não consegui confirmar se ela funciona agora: use Testar em alguns minutos.';
  return { action: 'ia.chave', target: key, data: {}, ok: `Chave ${C.ofThe(key)} salva. ${tail}` };
}));
router.post(`${PATH}/provedor/:key/chave/remover`, perm, change(async (req) => {
  const { key } = req.params; const r = await ai.removeKey(key, req.user.id);
  return r.error ? r : { action: 'ia.chave_removida', target: key, data: {}, ok: `Chave ${C.ofThe(key)} removida. ${C.ACCOUNTS[key].only ? `Sem ela, ${without(C.ACCOUNTS[key].only)}` : 'As funções dele passam para a outra conta; as que não têm reserva param.'}` };
}));
router.post(`${PATH}/provedor/:key/chave/servidor`, perm, change(async (req) => {
  const { key } = req.params; const r = await ai.useServerKey(key);
  return r.error ? r : { action: 'ia.chave_servidor', target: key, data: {}, ok: `${C.the(key)} voltou a usar a chave do servidor.` };
}));

router.post(`${PATH}/provedor/:key/testar`, perm, change(async (req) => {
  const r = await ai.test(req.params.key);
  return r.ok ? { ok: `${r.model.label} respondeu em ${(r.ms / 1000).toFixed(1).replace('.', ',')} s.` } : { error: `O teste não passou. ${r.error}` };
}));

router.post(`${PATH}/todas`, perm, change(async (req) => {
  const primary = text(req.body.principal); const backup = text(req.body.reserva);
  const r = await ai.setAll({ primary, backup });
  if (r.error) return r;
  return { action: 'ia.todas', target: null, data: { principal: nameOf(primary), reserva: nameOf(backup) },
    ok: `Todas as funções com ${nameOf(primary)}, ${backup ? `reserva ${nameOf(backup)}` : 'sem reserva'}.${r.skipped.length ? ` Ficou como estava, porque pede outro tipo de modelo: ${r.skipped.join(', ')}.` : ''}` };
}));

router.post(`${PATH}/recomendado`, perm, change(async () => {
  await ai.useRecommended();
  return { action: 'ia.recomendado', target: null, data: {}, ok: 'Todas as funções voltaram ao modelo recomendado. O que estava desligado continua desligado.' };
}));

router.post(`${PATH}/funcao/:key`, perm, change(async (req) => {
  const { key } = req.params; const f = C.FEATURES[key];
  if (!f) return { error: 'Função desconhecida.' };
  if (req.body.ativo !== undefined) {
    const on = req.body.ativo === '1';
    const r = await ai.setOn(key, on);
    return r.error ? r : { action: on ? 'ia.ligada' : 'ia.desligada', target: key, data: { funcao: f.label }, ok: on ? `${f.label}: ligada.` : `${f.label}: desligada. Nada do que já foi escrito muda.` };
  }
  const primary = text(req.body.principal); const backup = text(req.body.reserva);
  const r = await ai.setRoute(key, { primary, backup });
  return r.error ? r : { action: 'ia.modelo', target: key, data: { funcao: f.label, principal: nameOf(primary), reserva: nameOf(backup) }, ok: `${f.label}: ${nameOf(primary)}, ${backup ? `reserva ${nameOf(backup)}` : 'sem reserva'}. Vale em até 15 segundos.` };
}));

module.exports = router;
