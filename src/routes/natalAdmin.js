// Natal que Pulsa — painel da equipe (/campanhas/natal): confirmar as doações (o PIX cai direto no CEPAC, então a equipe confere
// o extrato e confirma aqui), cartinhas, nomes da linha de batimento, empresas apoiadoras e os ajustes da página pública.
// Fica fora de /natal de propósito: o podcastpulso.com só manda /natal para o sistema, e telas da equipe nunca chegam lá.
const express = require('express');
const crypto = require('crypto');
const natal = require('../services/natal');
const cartaPdf = require('../services/natalCartaPdf');
const mailer = require('../services/mailer');
const b2 = require('../services/b2');
const config = require('../config');
const { audit } = require('../services/audit');
const { requirePerm } = require('../middleware');
const { wrap, isIntId } = require('../utils/wrap');
const fmt = require('../utils/format');

const router = express.Router();
const BASE = '/campanhas/natal';
// A campanha é do Pulso (projeto 1): quem só trabalha em outro projeto não vê o painel, mesmo com a permissão.
const inPulso = (req) => !req.scope || (req.scope.ids || []).map(Number).includes(1);
const PERM = [requirePerm('natal.manage'), (req, res, next) => (inPulso(req) ? next() : next(Object.assign(new Error('fora do Pulso'), { status: 404 })))];
const PAGE_URL = config.isProd ? `${config.siteBaseUrl}/natal` : '/natal';
const MAX_IMG = 3 * 1024 * 1024;
const back = (res, aba) => res.redirect(`${BASE}#${aba}`);
const brl = (c) => (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function imageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  return null;
}

// Mensagem pronta para avisar o doador no WhatsApp (a confirmação por e-mail sai sozinha).
const waConfirm = (d) => `${fmt.waLink(d.whatsapp)}?text=${encodeURIComponent(
  `Oi, ${fmt.firstName(d.nome)}! Aqui é do Pulso Podcast. Confirmamos sua doação de ${brl(d.valor)} para o CEPAC Barueri no Natal que Pulsa. Obrigado por fazer um Natal pulsar.`)}`;

router.get(BASE, PERM, wrap(async (req, res) => {
  const [summary, doacoes, cartinhas, linha, apoiadoras, s] = await Promise.all([
    natal.summary(), natal.listDonations(), natal.listCartinhas(), natal.lineEntries(), natal.apoiadoras(), natal.settings()]);
  res.render('natal/admin', {
    title: 'Natal que Pulsa', summary, doacoes, cartinhas, linha, apoiadoras, s, brl, waConfirm, fmt, pageUrl: PAGE_URL,
    PRESENTE_PADRAO: natal.PRESENTE_PADRAO, storageReady: config.storageConfigured,
  });
}));

// ---------------------------------------------------------------- doações
router.post(`${BASE}/doacoes/:id/confirmar`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'doacoes');
  const r = await natal.confirm(Number(req.params.id), req.user.id);
  if (!r) { await req.flash('error', 'Esta doação já foi confirmada ou cancelada.'); return back(res, 'doacoes'); }
  const d = r.doacao;
  let cartinha = null;
  if (d.cartinha_id) cartinha = (await natal.listCartinhas()).find((c) => c.id === d.cartinha_id) || null;
  let mailed = false;
  if (d.email) try {
    await mailer.sendNatalThanks({ to: d.email, nome: d.nome, tipo: d.tipo, valorCents: d.valor, cartinha, aparecer: d.aparecer_na_linha });
    await natal.markEmailed(d.id);
    mailed = true;
  } catch (err) { console.error('[natal] e-mail de agradecimento:', err.message); }
  const mail = mailed ? ' O e-mail de agradecimento foi enviado.' : !d.email ? ' Sem e-mail cadastrado: agradeça pelo WhatsApp.' : ' O e-mail não saiu: avise pelo WhatsApp.';
  await audit(req, 'natal.doacao_confirmada', 'natal_doacao', d.id, { valor: d.valor, virouLivre: r.virouLivre });
  const nome = fmt.firstName(d.nome);
  await req.flash(mailed || !d.email ? 'ok' : 'error', r.virouLivre
    ? `Doação de ${nome} confirmada como PIX livre: a cartinha já estava com outra pessoa.${mail}`
    : `Doação de ${nome} confirmada.${d.aparecer_na_linha ? ' O nome entrou na linha de batimento.' : ''}${mail}`);
  back(res, 'doacoes');
}));

router.post(`${BASE}/doacoes/:id/cancelar`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'doacoes');
  const d = await natal.cancel(Number(req.params.id));
  if (d) await audit(req, 'natal.doacao_cancelada', 'natal_doacao', d.id, { valor: d.valor });
  await req.flash('ok', d ? `Doação de ${fmt.firstName(d.nome)} cancelada.${d.cartinha_id ? ' A cartinha voltou a ficar disponível.' : ''}` : 'Esta doação já estava cancelada.');
  back(res, 'doacoes');
}));

router.post(`${BASE}/doacoes/:id/nome`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'doacoes');
  try {
    const d = await natal.renameDonor(Number(req.params.id), req.body.nome);
    if (d) await req.flash('ok', `Nome salvo: ${d.nome}.`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'doacoes');
}));

// ---------------------------------------------------------------- embaixadores
const refuse = (message) => Object.assign(new Error(message), { expose: true });
const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const ambassadorMessage = (d, c) => `Oi, ${fmt.firstName(d.nome)}! Que bom ter você no Natal que Pulsa. Separamos uma cartinha para você adotar: ${c.presente}, faixa de ${c.faixa_etaria}. `
  + `O valor é ${brl(d.valor)} e o PIX cai direto na conta do CEPAC Barueri. Vou mandar a cartinha em PDF e, na mensagem seguinte, o código do PIX. A campanha vai até 15/12.`;

router.post(`${BASE}/embaixadores`, PERM, wrap(async (req, res) => {
  const { nome, whatsapp, email, cartinha, aparecer } = req.body;
  let d;
  try {
    if (!(await natal.settings()).aberta) throw refuse('A campanha está encerrada. Reabra em Página para guardar cartinhas.');
    if (cartinha && !isIntId(cartinha)) throw refuse('Escolha uma cartinha da lista.');
    d = await natal.createAmbassador({ nome, whatsapp, email, cartinhaId: cartinha ? Number(cartinha) : null, aparecer: aparecer === '1' });
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); return back(res, 'cartinhas'); }
  await audit(req, 'natal.embaixador', 'natal_doacao', d.id, { cartinha: d.cartinha_id });
  // Quem doou por fora só tem o nome na linha: avisa em vez de recusar, porque pode ser homônimo.
  const naLinha = (await natal.lineNames()).find((n) => semAcento(n) === semAcento(d.nome));
  if (naLinha) await req.flash('error', `${naLinha} já está na linha de batimento. Confira se é a mesma pessoa antes de enviar.`);
  else await req.flash('ok', `Cartinha guardada para ${d.nome}.`);
  return res.redirect(`${BASE}/doacoes/${d.id}/embaixador`);
}));

const loadAmbassador = wrap(async (req, res, next) => {
  req.emb = isIntId(req.params.id) ? await natal.ambassador(Number(req.params.id)) : null;
  if (req.emb) return next();
  await req.flash('error', 'Esta cartinha não está mais guardada: a doação foi confirmada, cancelada ou a cartinha foi liberada.');
  return back(res, 'doacoes');
});

router.get(`${BASE}/doacoes/:id/embaixador`, PERM, loadAmbassador, wrap(async (req, res) => {
  const { doacao: d, cartinha: c } = req.emb;
  const { copiaECola } = await natal.pixFor(d);
  res.render('natal/embaixador', { title: `Cartinha de ${d.nome}`, d, c, brl, pix: copiaECola, mensagem: ambassadorMessage(d, c), wa: fmt.waLink(d.whatsapp) });
}));

router.get(`${BASE}/doacoes/:id/cartinha.pdf`, PERM, loadAmbassador, wrap(async (req, res) => {
  const { doacao: d, cartinha: c } = req.emb;
  const { copiaECola } = await natal.pixFor(d);
  const pdf = cartaPdf.render({ donor: fmt.firstName(d.nome), cartinha: c, valor: brl(d.valor), txid: d.pix_txid, copiaECola });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="cartinha-${String(c.numero).padStart(3, '0')}-${fmt.slugify(d.nome) || 'embaixador'}.pdf"`, 'Cache-Control': 'no-store' });
  res.send(pdf);
}));

// ---------------------------------------------------------------- cartinhas
const cartinhaInput = (b) => ({ genero: b.genero, faixa: b.faixa, presente: b.presente, valorCents: b.valor, nome: b.nome });

router.post(`${BASE}/cartinhas`, PERM, wrap(async (req, res) => {
  try {
    const c = await natal.createCartinha(cartinhaInput(req.body));
    await req.flash('ok', `Cartinha ${String(c.numero).padStart(3, '0')} criada: ${c.presente}, para ${c.nome}.`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'cartinhas');
}));

// Lote: tudo ou nada (uma linha com erro não deixa entrar as outras, para ninguém cadastrar duas vezes ao corrigir).
router.post(`${BASE}/cartinhas/lote`, PERM, wrap(async (req, res) => {
  const { items, errors } = natal.parseLote(req.body.texto);
  if (errors.length) {
    await req.flash('error', `Nada foi cadastrado. Corrija e envie de novo: ${errors.slice(0, 5).map((e) => `linha ${e.linha} (${e.motivo})`).join('; ')}${errors.length > 5 ? '…' : ''}.`);
    return back(res, 'cartinhas');
  }
  if (!items.length) { await req.flash('error', 'Cole pelo menos uma cartinha, uma por linha.'); return back(res, 'cartinhas'); }
  const n = await natal.createMany(items);
  await audit(req, 'natal.cartinhas_lote', 'natal_cartinha', null, { n });
  await req.flash('ok', `${fmt.plural(n, 'cartinha criada', 'cartinhas criadas')}.`);
  back(res, 'cartinhas');
}));

router.post(`${BASE}/cartinhas/gerar`, PERM, wrap(async (req, res) => {
  const faixas = [].concat(req.body.faixa || []);
  const meninos = [].concat(req.body.qtd_menino || []);
  const meninas = [].concat(req.body.qtd_menina || []);
  const grupos = [];
  faixas.forEach((faixa, i) => {
    if (!String(faixa || '').trim()) return;
    grupos.push({ faixa, genero: 'menino', qtd: meninos[i] }, { faixa, genero: 'menina', qtd: meninas[i] });
  });
  try {
    const n = await natal.generate({ grupos, presente: req.body.presente, valorCents: req.body.valor });
    await audit(req, 'natal.cartinhas_geradas', 'natal_cartinha', null, { n });
    await req.flash('ok', `${fmt.plural(n, 'cartinha criada', 'cartinhas criadas')}, com nomes inventados.`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'cartinhas');
}));

router.post(`${BASE}/cartinhas/:id`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'cartinhas');
  try {
    const c = await natal.updateCartinha(Number(req.params.id), cartinhaInput(req.body));
    await req.flash(c ? 'ok' : 'error', c ? `Cartinha ${String(c.numero).padStart(3, '0')} salva.` : 'Só dá para editar cartinha disponível.');
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'cartinhas');
}));

router.post(`${BASE}/cartinhas/:id/excluir`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'cartinhas');
  const c = await natal.removeCartinha(Number(req.params.id));
  if (c) await audit(req, 'natal.cartinha_excluida', 'natal_cartinha', c.id, { numero: c.numero });
  await req.flash(c ? 'ok' : 'error', c ? `Cartinha ${String(c.numero).padStart(3, '0')} apagada.` : 'Só dá para apagar cartinha disponível.');
  back(res, 'cartinhas');
}));

router.post(`${BASE}/cartinhas/:id/liberar`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'cartinhas');
  const c = await natal.releaseCartinha(Number(req.params.id));
  await req.flash(c ? 'ok' : 'error', c ? `Cartinha ${String(c.numero).padStart(3, '0')} voltou a ficar disponível.` : 'Esta cartinha já estava disponível ou foi doada.');
  back(res, 'cartinhas');
}));

// ---------------------------------------------------------------- linha de batimento
router.post(`${BASE}/linha`, PERM, wrap(async (req, res) => {
  const n = await natal.addLineNames(req.body.nomes);
  await req.flash(n ? 'ok' : 'error', n ? `${fmt.plural(n, 'nome entrou', 'nomes entraram')} na linha de batimento.` : 'Escreva pelo menos um nome, um por linha.');
  back(res, 'linha');
}));

router.post(`${BASE}/linha/:id/tirar`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'linha');
  const r = await natal.removeLineName(Number(req.params.id));
  await req.flash('ok', r ? `${r.nome} saiu da linha de batimento.` : 'Este nome já tinha saído.');
  back(res, 'linha');
}));

// ---------------------------------------------------------------- apoiadoras
router.post(`${BASE}/apoiadoras`, PERM, wrap(async (req, res) => {
  try {
    const a = await natal.saveApoiadora(null, { nome: req.body.nome, link: req.body.link });
    await req.flash('ok', `${a.nome} entrou nas apoiadoras. Envie a logo para ela aparecer na página.`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'apoiadoras');
}));

router.post(`${BASE}/apoiadoras/:id`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'apoiadoras');
  try {
    const a = await natal.saveApoiadora(Number(req.params.id), { nome: req.body.nome, link: req.body.link, ativa: req.body.ativa !== 'false' });
    if (a) await req.flash('ok', `${a.nome} salva.`);
  } catch (err) { if (!err.expose) throw err; await req.flash('error', err.message); }
  back(res, 'apoiadoras');
}));

router.post(`${BASE}/apoiadoras/:id/logo`, PERM, express.raw({ type: () => true, limit: MAX_IMG }), wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
  if (!config.storageConfigured) return res.status(503).json({ ok: false, error: 'O armazenamento de arquivos não está configurado.' });
  const img = imageType(req.body);
  if (!img) return res.status(400).json({ ok: false, error: 'Envie a logo em PNG, JPEG ou WebP (até 3 MB).' });
  const key = await b2.keyFor('natal', req.params.id, `logo-${crypto.randomBytes(8).toString('hex')}.${img.ext}`);
  await b2.putObject(key, req.body, img.type);
  const r = await natal.setApoiadoraLogo(Number(req.params.id), key);
  if (!r) { await b2.deleteObject(key).catch(() => {}); return res.status(404).json({ ok: false, error: 'Empresa não encontrada.' }); }
  if (r.oldKey) await b2.deleteObject(r.oldKey).catch(() => {});
  await audit(req, 'natal.apoiadora_logo', 'natal_apoiadora', Number(req.params.id), null);
  res.json({ ok: true });
}));

router.post(`${BASE}/apoiadoras/:id/mover`, PERM, wrap(async (req, res) => {
  if (isIntId(req.params.id)) await natal.moveApoiadora(Number(req.params.id), req.body.dir === 'cima' ? 'cima' : 'baixo');
  back(res, 'apoiadoras');
}));

router.post(`${BASE}/apoiadoras/:id/tirar`, PERM, wrap(async (req, res) => {
  if (!isIntId(req.params.id)) return back(res, 'apoiadoras');
  const a = await natal.removeApoiadora(Number(req.params.id));
  if (a && a.logo_key) await b2.deleteObject(a.logo_key).catch(() => {});
  await req.flash('ok', a ? `${a.nome} saiu das apoiadoras.` : 'Esta empresa já tinha saído.');
  back(res, 'apoiadoras');
}));

// ---------------------------------------------------------------- página
const cleanUrl = (v) => {
  const s = String(v || '').trim();
  if (!s) return '';
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); return u.protocol.startsWith('http') ? u.href : null; } catch { return null; }
};
router.post(`${BASE}/pagina`, PERM, wrap(async (req, res) => {
  const estudio = cleanUrl(req.body.ingressoEstudio); const social = cleanUrl(req.body.ingressoSocial);
  if (estudio === null || social === null) { await req.flash('error', 'Link do ingresso inválido. Cole o endereço completo, como https://…'); return back(res, 'pagina'); }
  const links = {};
  for (const k of ['linkCepac', 'linkHealthscale', 'linkIgreja640', 'linkBlackhouse']) {
    if (req.body[k] === undefined) continue; // formulário antigo sem o campo: mantém
    const v = cleanUrl(req.body[k]);
    if (v === null) { await req.flash('error', 'Link de logo inválido. Cole o endereço completo, como https://…'); return back(res, 'pagina'); }
    links[k] = v;
  }
  await natal.saveSettings({
    ingressoEstudio: estudio, ingressoSocial: social, endereco: String(req.body.endereco || '').slice(0, 200),
    pixNome: String(req.body.pixNome || '').trim() || 'CEPAC BARUERI', pixCidade: String(req.body.pixCidade || '').trim() || 'BARUERI',
    ...links,
  });
  await audit(req, 'natal.pagina', 'settings', null, null);
  await req.flash('ok', 'Página salva. O que mudou já aparece em podcastpulso.com/natal.');
  back(res, 'pagina');
}));

router.post(`${BASE}/pagina/aberta`, PERM, wrap(async (req, res) => {
  const aberta = req.body.aberta === 'true';
  await natal.saveSettings({ aberta });
  await audit(req, 'natal.campanha', 'settings', null, { aberta });
  await req.flash('ok', aberta ? 'Campanha aberta: a página volta a receber doações.' : 'Campanha encerrada: a página para de receber doações.');
  back(res, 'pagina');
}));

module.exports = router;
