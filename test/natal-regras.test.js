const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const natal = require('../src/services/natal');

const q = (sql, p) => h.db.query(sql, p);
const doador = { nome: 'Maria Souza', whatsapp: '11912345678', email: 'maria@x.com', aparecer: true, ip: '1.2.3.4' };

describe('Natal que Pulsa: cartinhas, doações e linha de batimento', () => {
  before(async () => { await h.resetDb(); });
  beforeEach(async () => { await q('TRUNCATE natal_doacoes, natal_cartinhas, natal_linha_manual, natal_apoiadoras RESTART IDENTITY CASCADE'); });
  after(async () => { await h.db.close(); });

  it('cartinha nova ganha número, nome do gênero e o presente padrão quando vazio', async () => {
    const a = await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: '', valorCents: 12000 });
    const b = await natal.createCartinha({ genero: 'menino', faixa: '9 a 11 anos', presente: 'Bola', valorCents: 11000 });
    assert.equal(a.numero, 1); assert.equal(b.numero, 2);
    assert.equal(a.presente, natal.PRESENTE_PADRAO);
    assert.ok(natal.NOMES.menina.includes(a.nome));
    assert.ok(natal.NOMES.menino.includes(b.nome));
    assert.equal(a.status, 'disponivel');
  });

  it('cartinhas cadastradas ao mesmo tempo não repetem número', async () => {
    const rows = await Promise.all(Array.from({ length: 6 }, () => natal.createCartinha({ genero: 'menino', faixa: '6 a 8', presente: '', valorCents: 1000 })));
    assert.deepEqual(rows.map((r) => r.numero).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  });

  it('lote: uma por linha, mostra a linha com erro', () => {
    const r = natal.parseLote('6 a 8 anos; menina; ; 120\n9 a 11 anos; menino; Bola de futebol; 110,50\nsem campos\n12 a 14; outro; X; 10');
    assert.equal(r.items.length, 2);
    assert.equal(r.items[0].presente, natal.PRESENTE_PADRAO);
    assert.equal(r.items[1].valorCents, 11050);
    assert.deepEqual(r.errors.map((e) => e.linha), [3, 4]);
  });

  it('gerar cria a quantidade por faixa e sexo', async () => {
    const n = await natal.generate({ grupos: [{ faixa: '6 a 8 anos', genero: 'menino', qtd: 3 }, { faixa: '9 a 11 anos', genero: 'menina', qtd: 2 }], presente: '', valorCents: 15000 });
    assert.equal(n, 5);
    const { rows } = await q("SELECT genero, presente FROM natal_cartinhas ORDER BY numero");
    assert.equal(rows.filter((r) => r.genero === 'menino').length, 3);
    assert.ok(rows.every((r) => r.presente === natal.PRESENTE_PADRAO));
  });

  it('sorteio reserva por 30 minutos para o token', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    const c = await natal.draw('tok-a');
    assert.equal(c.status, 'reservada');
    const { rows: [r] } = await q("SELECT reserva_token, reservada_ate > now() + interval '29 minutes' AS ok FROM natal_cartinhas");
    assert.equal(r.reserva_token, 'tok-a'); assert.ok(r.ok);
    assert.equal(await natal.availableCount(), 0);
  });

  it('duas pessoas ao mesmo tempo com uma cartinha sobrando: só uma leva', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    const [a, b] = await Promise.all([natal.draw('tok-a'), natal.draw('tok-b')]);
    assert.equal([a, b].filter(Boolean).length, 1);
  });

  it('reserva vencida volta a ser sorteável', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    await q("UPDATE natal_cartinhas SET reservada_ate = now() - interval '1 minute'");
    const c = await natal.draw('tok-b');
    assert.ok(c);
    assert.equal(await natal.availableCount(), 0);
  });

  it('pegar outra libera a atual e sorteia outra; sobrando só ela, volta a mesma', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    const c1 = await natal.draw('tok-a');
    assert.equal((await natal.another('tok-a')).id, c1.id);
    await natal.createCartinha({ genero: 'menino', faixa: '6 a 8', presente: 'Bola', valorCents: 9000 });
    const c2 = await natal.another('tok-a');
    assert.notEqual(c2.id, c1.id);
    const { rows } = await q("SELECT id, status FROM natal_cartinhas ORDER BY id");
    assert.equal(rows.find((r) => r.id === c1.id).status, 'disponivel');
  });

  it('doação de cartinha exige a reserva do token, usa o valor dela e renova a reserva', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await assert.rejects(natal.createDonation({ tipo: 'cartinha', token: 'tok-x', ...doador }), /cartinha/i);
    const c = await natal.draw('tok-a');
    await q("UPDATE natal_cartinhas SET reservada_ate = now() + interval '1 minute'");
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', valorCents: 1, ...doador });
    assert.equal(d.valor, 9033); assert.equal(d.cartinha_id, c.id); assert.equal(d.status, 'pendente'); // + R$ 0,33 que identificam a campanha
    assert.equal(d.pix_txid, `NATAL${String(d.id).padStart(4, '0')}`);
    assert.ok(d.token && d.token.length >= 20);
    const { rows: [r] } = await q("SELECT reservada_ate > now() + interval '29 minutes' AS ok FROM natal_cartinhas");
    assert.ok(r.ok);
  });

  it('PIX livre fora da faixa é recusado; dentro, aceito', async () => {
    await assert.rejects(natal.createDonation({ tipo: 'pix', token: 't', valorCents: 500, ...doador }), /valor/i);
    await assert.rejects(natal.createDonation({ tipo: 'pix', token: 't', valorCents: 5000001, ...doador }), /valor/i);
    const d = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 1000, ...doador });
    assert.equal(d.tipo, 'pix'); assert.equal(d.cartinha_id, null); assert.equal(d.valor, 1033);
  });

  it('PIX livre aceita só reais inteiros: os centavos de identificação entram sozinhos', async () => {
    await assert.rejects(natal.createDonation({ tipo: 'pix', token: 't', valorCents: 7550, ...doador }), /reais/i);
    const d = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 7500, ...doador });
    assert.equal(d.valor, 7533);
    assert.equal(natal.CENTAVOS_CAMPANHA, 33);
  });

  it('"Já fiz o PIX" com token alheio não mexe; com o certo, a cartinha aguarda', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    assert.equal(await natal.informPaid(d.token, 'tok-b'), null);
    const ok = await natal.informPaid(d.token, 'tok-a');
    assert.ok(ok.informou_pix_em);
    const { rows: [c] } = await q('SELECT status FROM natal_cartinhas');
    assert.equal(c.status, 'aguardando');
  });

  it('confirmar fecha a cartinha e põe o nome na linha (sem valor)', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    await natal.informPaid(d.token, 'tok-a');
    const r = await natal.confirm(d.id, null);
    assert.equal(r.virouLivre, false); assert.equal(r.doacao.status, 'confirmada');
    const { rows: [c] } = await q('SELECT status, doacao_id FROM natal_cartinhas');
    assert.equal(c.status, 'doada'); assert.equal(c.doacao_id, d.id);
    assert.deepEqual(await natal.lineNames(), ['Maria Souza']);
  });

  it('quem não quis aparecer não entra na linha; nomes manuais entram', async () => {
    const d = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 5000, ...doador, aparecer: false });
    await natal.confirm(d.id, null);
    await natal.addLineNames('Ana\n\nJoão Pedro');
    assert.deepEqual(await natal.lineNames(), ['Ana', 'João Pedro']);
  });

  it('confirmar quando a cartinha já é de outra pessoa vira doação livre com o mesmo valor', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    await q("UPDATE natal_cartinhas SET reservada_ate = now() - interval '1 minute'");
    await natal.draw('tok-b');
    const d2 = await natal.createDonation({ tipo: 'cartinha', token: 'tok-b', ...doador, nome: 'Outra' });
    const r = await natal.confirm(d.id, null);
    assert.equal(r.virouLivre, true);
    assert.equal(r.doacao.tipo, 'pix'); assert.equal(r.doacao.valor, 9033); assert.equal(r.doacao.cartinha_id, null);
    const { rows: [c] } = await q('SELECT status, reserva_token FROM natal_cartinhas');
    assert.equal(c.reserva_token, 'tok-b'); assert.notEqual(c.status, 'doada');
    assert.ok(d2);
  });

  it('cancelar devolve a cartinha', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    await natal.informPaid(d.token, 'tok-a');
    const c = await natal.cancel(d.id);
    assert.equal(c.status, 'cancelada');
    assert.equal(await natal.availableCount(), 1);
  });

  it('revisão: o mesmo IP segura no máximo 5 cartinhas ao mesmo tempo', async () => {
    for (let i = 0; i < 8; i++) await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    for (let i = 0; i < 5; i++) assert.ok(await natal.draw(`t${i}`, { ip: '9.9.9.9' }));
    await assert.rejects(natal.draw('t9', { ip: '9.9.9.9' }), /reservadas/);
    assert.ok(await natal.draw('outro', { ip: '8.8.8.8' }));
    assert.ok(await natal.draw('t0', { ip: '9.9.9.9' })); // quem já tem a sua continua com ela
  });

  it('revisão: enviar o formulário de novo para a mesma cartinha não cria outra doação', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.draw('tok-a');
    const d1 = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    const d2 = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador, nome: 'Maria S.' });
    assert.equal(d2.id, d1.id); assert.equal(d2.nome, 'Maria S.'); assert.equal(d2.pix_txid, d1.pix_txid);
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_doacoes')).rows[0].n, 1);
  });

  it('revisão: pegar outra não solta a cartinha que já tem doação pendente', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    await natal.createCartinha({ genero: 'menino', faixa: '6 a 8', presente: 'Bola', valorCents: 9000 });
    const c1 = await natal.draw('tok-a');
    await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    const c2 = await natal.another('tok-a');
    assert.notEqual(c2.id, c1.id);
    const { rows: [r] } = await q('SELECT status, reserva_token FROM natal_cartinhas WHERE id = $1', [c1.id]);
    assert.equal(r.status, 'reservada'); assert.equal(r.reserva_token, 'tok-a');
  });

  it('revisão: cancelar uma doação não solta a cartinha de outra doação pendente', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8', presente: 'Boneca', valorCents: 9000 });
    const c = await natal.draw('tok-a');
    const d1 = await natal.createDonation({ tipo: 'cartinha', token: 'tok-a', ...doador });
    // segunda doação para a mesma cartinha (ex.: criada antes da correção, ou por outro caminho)
    const { rows: [d2] } = await q("INSERT INTO natal_doacoes (token, tipo, cartinha_id, reserva_token, valor, nome, whatsapp, email) VALUES ('x2', 'cartinha', $1, 'tok-a', 9000, 'Dup', '11912345678', 'd@x.com') RETURNING id", [c.id]);
    await natal.cancel(d2.id);
    const { rows: [r] } = await q('SELECT status FROM natal_cartinhas');
    assert.equal(r.status, 'reservada');
    assert.ok(d1);
  });

  it('ajustes nunca salvos usam o padrão; salvo em branco, fica em branco', async () => {
    await q("DELETE FROM app_settings WHERE key LIKE 'natal_%'");
    let s = await natal.settings();
    assert.equal(s.pixNome, 'CEPAC BARUERI'); assert.equal(s.pixCidade, 'BARUERI');
    assert.equal(s.linkCepac, 'https://www.cepacbarueri.org.br/'); assert.equal(s.aberta, true);
    assert.equal(s.linkHealthscale, 'https://healthscale.com.br/');
    assert.equal(s.linkIgreja640, 'https://igreja640.com.br/');
    assert.equal(s.linkBlackhouse, 'https://www.instagram.com/estudioblackhouse.alpha/');
    await natal.saveSettings({ linkCepac: '' });
    s = await natal.settings();
    assert.equal(s.linkCepac, '');
    await q("DELETE FROM app_settings WHERE key LIKE 'natal_%'");
  });

  it('resumo conta as doações e o total confirmado', async () => {
    const a = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 5000, ...doador });
    await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 7000, ...doador });
    await natal.confirm(a.id, null);
    const s = await natal.summary();
    assert.equal(s.confirmadas, 1); assert.equal(s.pendentes, 1); assert.equal(s.totalConfirmadoCents, 5033);
  });
});
