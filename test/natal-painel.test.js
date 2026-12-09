const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const natal = require('../src/services/natal');

const q = (sql, p) => h.db.query(sql, p);
const PAINEL = '/campanhas/natal';
const doador = { nome: 'Maria Souza', whatsapp: '11912345678', email: 'maria@x.com', aparecer: true };

describe('Natal que Pulsa: painel da equipe', () => {
  let app; let prod; let editor;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Paula Produtora', email: 'p@t.com', role: 'produtora' });
    await h.createUser({ name: 'Edu Editor', email: 'e@t.com', role: 'editor_video' });
    prod = h.client(app.base); await prod.login('p@t.com');
    editor = h.client(app.base); await editor.login('e@t.com');
  });
  beforeEach(async () => {
    await q('TRUNCATE natal_doacoes, natal_cartinhas, natal_linha_manual, natal_apoiadoras RESTART IDENTITY CASCADE');
    await q("DELETE FROM app_settings WHERE key LIKE 'natal_%'");
    h.mailer.outbox.length = 0;
  });
  after(async () => { await app.close(); await h.db.close(); });
  const act = (path, form) => prod.act(path, form, { from: PAINEL });

  it('quem não cuida da campanha não entra; a produtora vê o painel e o item no menu', async () => {
    assert.equal((await editor.get(PAINEL)).status, 403);
    const r = await prod.get(PAINEL);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('Natal que Pulsa'));
    assert.ok((await prod.get('/')).text.includes('href="/campanhas/natal"'));
    assert.ok(!(await editor.get('/')).text.includes('href="/campanhas/natal"'));
  });

  it('quem não participa do Pulso não vê o item nem entra no painel', async () => {
    await h.createUser({ name: 'Pri Projeto 100', email: 'p100@t.com', role: 'produtora', projects: [2] });
    const p100 = h.client(app.base); await p100.login('p100@t.com');
    assert.ok(!(await p100.get('/')).text.includes('href="/campanhas/natal"'));
    assert.equal((await p100.get(PAINEL)).status, 404);
  });

  it('as formas de criar cartinha ficam num botão só', async () => {
    const r = await prod.get(PAINEL);
    assert.ok(r.text.includes('Nova cartinha'));
    for (const m of ['natal-gerar', 'natal-lote', 'natal-cartinha-nova']) assert.ok(r.text.includes(`data-modal-open="${m}"`), m);
    assert.ok(!r.text.includes('class="card-head"'));
  });

  it('confirmar fecha a cartinha, põe o nome na linha e manda o e-mail', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Boneca', valorCents: 12000 });
    await natal.draw('tok');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok', ...doador });
    const page = await prod.get(PAINEL);
    assert.ok(page.text.includes('Maria Souza')); assert.ok(page.text.includes('NATAL0001'));
    const r = await act(`${PAINEL}/doacoes/${d.id}/confirmar`);
    assert.equal(r.status, 302);
    const { rows: [c] } = await q('SELECT status FROM natal_cartinhas');
    assert.equal(c.status, 'doada');
    assert.deepEqual(await natal.lineNames(), ['Maria Souza']);
    assert.equal(h.mailer.outbox.length, 1);
    assert.equal(h.mailer.outbox[0].to, 'maria@x.com');
    assert.match(h.mailer.outbox[0].subject, /doação/i);
    const { rows: [dd] } = await q('SELECT email_enviado_em FROM natal_doacoes');
    assert.ok(dd.email_enviado_em);
  });

  it('revisão: quando o e-mail falha, o aviso diz que não saiu', async () => {
    const d = await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 5000, ...doador });
    const real = h.mailer.sendNatalThanks;
    h.mailer.sendNatalThanks = async () => { throw new Error('smtp fora'); };
    try { await act(`${PAINEL}/doacoes/${d.id}/confirmar`); } finally { h.mailer.sendNatalThanks = real; }
    const page = await prod.get(PAINEL);
    assert.ok(page.text.includes('O e-mail não saiu'));
    const { rows: [dd] } = await q('SELECT status, email_enviado_em FROM natal_doacoes');
    assert.equal(dd.status, 'confirmada'); assert.equal(dd.email_enviado_em, null);
  });

  it('cancelar devolve a cartinha; corrigir o nome muda o que aparece na linha', async () => {
    await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Boneca', valorCents: 12000 });
    await natal.draw('tok');
    const d = await natal.createDonation({ tipo: 'cartinha', token: 'tok', ...doador });
    await act(`${PAINEL}/doacoes/${d.id}/nome`, { nome: 'Maria S.' });
    await act(`${PAINEL}/doacoes/${d.id}/cancelar`);
    const { rows: [c] } = await q('SELECT status FROM natal_cartinhas');
    assert.equal(c.status, 'disponivel');
    const { rows: [dd] } = await q('SELECT nome, status FROM natal_doacoes');
    assert.equal(dd.nome, 'Maria S.'); assert.equal(dd.status, 'cancelada');
  });

  it('lote cria as linhas boas e mostra a ruim; gerar cria com o presente padrão', async () => {
    await act(`${PAINEL}/cartinhas/lote`, { texto: '6 a 8 anos; menina; ; 120\n9 a 11 anos; menino; Bola; 110\nlinha ruim' });
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_cartinhas')).rows[0].n, 0); // com erro, nada entra
    const page = await prod.get(PAINEL);
    assert.ok(page.text.includes('linha 3'));
    await act(`${PAINEL}/cartinhas/lote`, { texto: '6 a 8 anos; menina; ; 120\n9 a 11 anos; menino; Bola; 110' });
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_cartinhas')).rows[0].n, 2);
    await act(`${PAINEL}/cartinhas/gerar`, { faixa: ['6 a 8 anos', '9 a 11 anos'], qtd_menino: ['3', '0'], qtd_menina: ['0', '1'], presente: '', valor: '150' });
    const { rows } = await q("SELECT genero, presente, valor FROM natal_cartinhas WHERE numero > 2");
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.presente === natal.PRESENTE_PADRAO && r.valor === 15000));
  });

  it('editar e excluir só valem com a cartinha disponível; liberar devolve a reservada', async () => {
    const c = await natal.createCartinha({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Boneca', valorCents: 12000 });
    await act(`${PAINEL}/cartinhas/${c.id}`, { genero: 'menino', faixa: '9 a 11 anos', presente: 'Bola', valor: '99,90', nome: 'Davi' });
    let { rows: [r] } = await q('SELECT * FROM natal_cartinhas');
    assert.equal(r.presente, 'Bola'); assert.equal(r.valor, 9990); assert.equal(r.nome, 'Davi');
    await natal.draw('tok');
    await act(`${PAINEL}/cartinhas/${c.id}/excluir`);
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_cartinhas')).rows[0].n, 1);
    await act(`${PAINEL}/cartinhas/${c.id}/liberar`);
    ({ rows: [r] } = await q('SELECT status FROM natal_cartinhas'));
    assert.equal(r.status, 'disponivel');
    await act(`${PAINEL}/cartinhas/${c.id}/excluir`);
    assert.equal((await q('SELECT count(*)::int AS n FROM natal_cartinhas')).rows[0].n, 0);
  });

  it('nomes à mão entram na linha pública e podem sair', async () => {
    await act(`${PAINEL}/linha`, { nomes: 'Ana\nJoão Pedro' });
    const linha = JSON.parse((await h.client(app.base).get('/natal/linha.json')).text);
    assert.deepEqual(linha.nomes, ['Ana', 'João Pedro']);
    const { rows: [m] } = await q("SELECT id FROM natal_linha_manual WHERE nome = 'Ana'");
    await act(`${PAINEL}/linha/${m.id}/tirar`);
    assert.deepEqual(await natal.lineNames(), ['João Pedro']);
  });

  it('apoiadora sem logo não aparece; com logo aparece na página', async () => {
    await act(`${PAINEL}/apoiadoras`, { nome: 'Clínica Exemplo', link: 'exemplo.com.br' });
    const { rows: [a] } = await q('SELECT * FROM natal_apoiadoras');
    assert.equal(a.link, 'https://exemplo.com.br');
    assert.ok(!(await h.client(app.base).get('/natal')).text.includes('Clínica Exemplo'));
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
    const csrf = await prod.csrf(PAINEL);
    const up = await fetch(`${app.base}${PAINEL}/apoiadoras/${a.id}/logo`, { method: 'POST', headers: { cookie: prod.cookie(), 'x-csrf-token': csrf, 'content-type': 'image/png', origin: app.base }, body: png });
    assert.equal(up.status, 200, await up.clone().text());
    assert.ok((await h.client(app.base).get('/natal')).text.includes('Clínica Exemplo'));
  });

  it('links dos ingressos e a campanha fechada saem do painel para a página', async () => {
    await act(`${PAINEL}/pagina`, { ingressoEstudio: 'https://pay.exemplo.com/estudio', ingressoSocial: '', endereco: 'Rua das Flores, 100', pixNome: 'CEPAC BARUERI', pixCidade: 'BARUERI',
      linkHealthscale: 'healthscale.example', linkIgreja640: '', linkBlackhouse: 'https://blackhouse.example', linkCepac: 'https://www.cepacbarueri.org.br/' });
    let page = await h.client(app.base).get('/natal');
    assert.ok(page.text.includes('https://pay.exemplo.com/estudio'));
    assert.ok(page.text.includes('href="https://healthscale.example/"'));
    assert.ok(page.text.includes('href="https://blackhouse.example/"'));
    assert.ok(page.text.includes('Rua das Flores, 100'));
    await act(`${PAINEL}/pagina/aberta`, { aberta: 'false' });
    page = await h.client(app.base).get('/natal');
    assert.ok(page.text.includes('encerrada'));
  });

  describe('cartinha para embaixador', () => {
    const emb = { nome: 'Ana Paula Lima', whatsapp: '(11) 98888-7777', email: '', cartinha: '' };
    const nova = (n = 1) => natal.createMany(Array.from({ length: n }, () => ({ genero: 'menina', faixa: '6 a 8 anos', presente: 'Kit de roupa', valorCents: 15000 })));
    const doacoes = async () => (await q('SELECT * FROM natal_doacoes ORDER BY id')).rows;

    it('guarda a cartinha escolhida, fora do sorteio, com a mensagem, o PIX e o PDF', async () => {
      await nova(2);
      const r = await act(`${PAINEL}/embaixadores`, { ...emb, cartinha: '2' });
      assert.equal(r.location, `${PAINEL}/doacoes/1/embaixador`);
      const [d] = await doacoes();
      assert.equal(d.cartinha_id, 2); assert.equal(d.valor, 15033); assert.equal(d.pix_txid, 'NATAL0001');
      assert.equal(d.aceite_lgpd_em, null); assert.equal(d.aparecer_na_linha, false);
      assert.equal((await natal.draw('a')).id, 1);
      assert.equal(await natal.draw('b'), null);
      const page = await prod.get(r.location);
      assert.ok(page.text.includes('https://wa.me/5511988887777?text='));
      const { copiaECola } = await natal.pixFor(d);
      assert.ok(copiaECola.includes('65698052000129') && copiaECola.includes('5406150.33'));
      assert.ok(page.text.includes(`data-copy="${copiaECola}"`));
      const pdf = await prod.get(`${PAINEL}/doacoes/1/cartinha.pdf`);
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.ok(pdf.text.startsWith('%PDF-'));
      assert.ok((await prod.get(PAINEL)).text.includes('guardada para Ana Paula Lima'));
      assert.equal((await editor.get(`${PAINEL}/doacoes/1/cartinha.pdf`)).status, 403);
    });

    it('não pede de novo a quem já tem doação, com ou sem o 55 no número', async () => {
      await nova(2);
      await natal.createDonation({ tipo: 'pix', token: 't', valorCents: 5000, ...doador });
      await act(`${PAINEL}/embaixadores`, { ...emb, whatsapp: '+55 11 91234-5678' });
      await act(`${PAINEL}/embaixadores`, { ...emb, email: 'MARIA@x.com' });
      assert.equal((await doacoes()).length, 1);
      assert.equal(await natal.availableCount(), 2);
    });

    it('avisa quando o nome já está na linha de batimento', async () => {
      await nova(); await natal.addLineNames('ana paula lima');
      const r = await act(`${PAINEL}/embaixadores`, emb);
      assert.ok((await prod.get(r.location)).text.includes('Confira se é a mesma pessoa'));
    });

    it('confirmar sem e-mail fecha a cartinha e não tenta enviar; cancelar devolve ao sorteio', async () => {
      await nova(2);
      await act(`${PAINEL}/embaixadores`, emb);
      await act(`${PAINEL}/doacoes/1/confirmar`);
      assert.ok((await prod.get(PAINEL)).text.includes('Sem e-mail cadastrado'));
      assert.equal(h.mailer.outbox.length, 0);
      assert.equal((await doacoes())[0].status, 'confirmada');
      assert.equal((await natal.summary()).doadas, 1);
      await act(`${PAINEL}/embaixadores`, { ...emb, nome: 'Beto', whatsapp: '11977776666' });
      assert.equal(await natal.availableCount(), 0);
      await act(`${PAINEL}/doacoes/2/cancelar`);
      assert.equal(await natal.availableCount(), 1);
      assert.equal((await prod.get(`${PAINEL}/doacoes/2/cartinha.pdf`)).status, 302);
    });

    it('cartinha liberada ou campanha encerrada: nada para enviar', async () => {
      await nova();
      await act(`${PAINEL}/embaixadores`, emb);
      await act(`${PAINEL}/cartinhas/1/liberar`);
      assert.equal((await prod.get(`${PAINEL}/doacoes/1/embaixador`)).status, 302);
      await natal.saveSettings({ aberta: false });
      await act(`${PAINEL}/embaixadores`, { ...emb, nome: 'Beto', whatsapp: '11977776666' });
      assert.equal((await doacoes()).length, 1);
    });
  });
});
