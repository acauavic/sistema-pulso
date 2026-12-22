const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const outreach = require('../src/services/outreach');
const cal = require('../src/services/calendar');

describe('follow-up marcado à mão (Em negociação, Em agendamento) e motivo de perda do patrocinador', () => {
  // "Hoje" fixo numa quarta: o resultado não depende do dia em que a suíte roda.
  let wed = cal.todayISO(); while (new Date(`${wed}T12:00:00Z`).getUTCDay() !== 3) wed = cal.addDays(wed, -1);
  const day = (n) => cal.addDays(wed, n);
  const q = (sql, p) => h.db.query(sql, p);
  let app; let prod; let gestao; let editor;
  const sponsor = async (company, stage = 'negociacao', follow = null) => (await q(
    "INSERT INTO sponsors (company, contact_email, stage, owner_id, follow_up_on) VALUES ($1, 'c@x.com', $2, $3, $4) RETURNING id", [company, stage, prod.id, follow])).rows[0].id;
  const guest = async (name, status = 'em_agendamento', follow = null) => (await q(
    "INSERT INTO guests (name, instagram, email, phone, profile, status, owner_id, follow_up_on) VALUES ($1, 'insta.x', 'x@ex.com', '+5511999990000', 'medico', $2, $3, $4) RETURNING id", [name, status, prod.id, follow])).rows[0].id;
  const evalOne = async (kind, id) => (await outreach.evaluateAll(kind, { ids: [id] })).get(id);
  const sponsorRow = async (id) => (await q('SELECT stage, loss_reason, loss_note, to_char(follow_up_on, \'YYYY-MM-DD\') AS follow_up_on FROM sponsors WHERE id = $1', [id])).rows[0];
  let asProd; let asEditor;
  const post = (who, path, body, from) => who.act(path, body, { from });

  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    prod = await h.createUser({ name: 'Paula Produtora', email: 'prod@t.com', role: 'produtora' });
    gestao = await h.createUser({ name: 'Gil Gestão', email: 'gestao@t.com', role: 'gestao' });
    editor = await h.createUser({ name: 'Edu Editor', email: 'editor@t.com', role: 'editor_video' });
    asProd = h.client(app.base); assert.equal((await asProd.login('prod@t.com')).status, 302);
    asEditor = h.client(app.base); assert.equal((await asEditor.login('editor@t.com')).status, 302);
    require('../src/services/googleCalendar').kickDelay.ms = 600_000;
    outreach.clock.today = () => wed;
  });
  after(async () => { outreach.clock.today = () => cal.todayISO(); await app.close(); await h.db.close(); });

  it('avalia a data marcada: sem data, em dia, hoje, atrasado e possível perdido (sem pular fim de semana)', async () => {
    const a = await sponsor('Sem Data'); assert.equal((await evalOne('sponsor', a)).state, 'sem_data');
    const b = await sponsor('Em Dia', 'negociacao', day(3)); let e = await evalOne('sponsor', b); assert.deepEqual([e.state, e.daysTo, e.manual], ['em_dia', 3, true]);
    const c = await sponsor('Hoje', 'negociacao', day(0)); assert.equal((await evalOne('sponsor', c)).state, 'hoje');
    const d = await sponsor('Atrasado', 'negociacao', day(-2)); e = await evalOne('sponsor', d); assert.deepEqual([e.state, e.daysTo], ['atrasado', -2]);
    const f = await sponsor('Sumiu', 'negociacao', day(-9)); assert.equal((await evalOne('sponsor', f)).state, 'possivel_perdido');
    const sat = await sponsor('Sábado', 'negociacao', day(3)); // quarta + 3 = sábado: a data é a escolhida, não vira segunda
    assert.equal((await evalOne('sponsor', sat)).due, day(3));
    const g = await guest('Em Agendamento', 'em_agendamento', day(-1)); e = await evalOne('guest', g); assert.deepEqual([e.state, e.manual], ['atrasado', true]);
    assert.equal(outreach.describe(await evalOne('sponsor', a)).short, 'sem follow-up');
    assert.ok(outreach.NEEDS.has('atrasado') && !outreach.NEEDS.has('sem_data'), 'sem data aparece na tela, mas o aviso diário não cobra');
  });

  it('só as etapas certas entram: outras etapas ficam fora e a cadência de abordagens segue como antes', async () => {
    const ganho = await sponsor('Fechado', 'ganho', day(1)); assert.equal(await evalOne('sponsor', ganho), undefined);
    const prospect = await sponsor('Prospecto', 'prospect'); assert.equal((await evalOne('sponsor', prospect)).state, 'a_abordar');
    const convite = await guest('Convidado Convite', 'convite_enviado'); assert.equal((await evalOne('guest', convite)).manual, undefined);
  });

  it('mudar de etapa limpa a data; a gravação que já traz data nova mantém', async () => {
    const id = await sponsor('Troca', 'negociacao', day(5));
    await q("UPDATE sponsors SET stage = 'ganho' WHERE id = $1", [id]); assert.equal((await sponsorRow(id)).follow_up_on, null);
    const id2 = await sponsor('Troca 2', 'negociacao', day(5));
    await q("UPDATE sponsors SET stage = 'prospect', follow_up_on = $2 WHERE id = $1", [id2, day(8)]); assert.equal((await sponsorRow(id2)).follow_up_on, day(8));
    const g = await guest('Troca G', 'em_agendamento', day(4));
    await q("UPDATE guests SET status = 'agendado' WHERE id = $1", [g]); assert.equal((await q("SELECT follow_up_on FROM guests WHERE id = $1", [g])).rows[0].follow_up_on, null);
  });

  it('marcar pela tela: data rápida, outra data (vence a rápida), validações, remover e permissão', async () => {
    const day = (n) => cal.addDays(cal.todayISO(), n); // a tela recusa data passada pelo dia de verdade, e não pela quarta fixa
    const id = await sponsor('Tela Patrocinador'); const url = `/patrocinadores/${id}/follow-up`; const from = `/patrocinadores/${id}`;
    let r = await post(asProd, url, { quando: day(3) }, from); assert.equal(r.status, 302);
    assert.equal((await sponsorRow(id)).follow_up_on, day(3));
    r = await post(asProd, url, { quando: day(3), outra: day(10), feito: '1' }, from); assert.equal((await sponsorRow(id)).follow_up_on, day(10), 'a data escolhida vence a rápida');
    const { rows: ev } = await q("SELECT message FROM sponsor_events WHERE sponsor_id = $1 AND type = 'followup' ORDER BY id", [id]);
    assert.deepEqual(ev.map((x) => x.message), ['Follow-up marcado para ' + day(3).split('-').reverse().slice(0, 2).join('/'), 'Contato feito', 'Follow-up marcado para ' + day(10).split('-').reverse().slice(0, 2).join('/')]);
    r = await post(asProd, url, { outra: day(-1) }, from); assert.equal((await sponsorRow(id)).follow_up_on, day(10), 'data no passado é recusada');
    r = await post(asProd, url, { outra: '2020-02-30' }, from); assert.equal((await sponsorRow(id)).follow_up_on, day(10), 'data inexistente é recusada');
    r = await post(asProd, url, {}, from); assert.equal((await sponsorRow(id)).follow_up_on, day(10), 'sem data não apaga');
    r = await post(asProd, url, { remover: '1' }, from); assert.equal((await sponsorRow(id)).follow_up_on, null);
    r = await post(asEditor, url, { quando: day(2) }, from); assert.equal(r.status, 403); assert.equal((await sponsorRow(id)).follow_up_on, null, 'quem só lê/edita outra área não marca');
    const out = await sponsor('Fora da Etapa', 'ganho'); r = await post(asProd, `/patrocinadores/${out}/follow-up`, { quando: day(2) }, `/patrocinadores/${out}`);
    assert.equal((await sponsorRow(out)).follow_up_on, null, 'fora de Em negociação não grava');
    const g = await guest('Tela Convidado'); r = await post(asProd, `/convidados/${g}/follow-up`, { quando: day(4) }, `/convidados/${g}`);
    assert.equal((await q("SELECT to_char(follow_up_on, 'YYYY-MM-DD') AS d FROM guests WHERE id = $1", [g])).rows[0].d, day(4));
  });

  it('entrar em Em negociação / Em agendamento pelo quadro devolve o passo de marcar o follow-up', async () => {
    const id = await sponsor('Quadro', 'prospect');
    const r = await asProd.req('POST', `/patrocinadores/${id}/etapa`, { form: { _csrf: await asProd.csrf('/patrocinadores'), status: 'negociacao' }, headers: { accept: 'application/json' } });
    assert.equal(r.status, 200); assert.equal(JSON.parse(r.text).goto, `/patrocinadores/${id}?abrir=followup`);
    const again = await asProd.req('POST', `/patrocinadores/${id}/etapa`, { form: { _csrf: await asProd.csrf('/patrocinadores'), status: 'negociacao' }, headers: { accept: 'application/json' } });
    assert.equal(JSON.parse(again.text).goto, undefined, 'já estava na etapa: não pergunta de novo');
    const gid = await guest('Quadro G', 'convite_enviado');
    const rg = await asProd.req('POST', `/convidados/${gid}/status`, { form: { _csrf: await asProd.csrf('/convidados'), status: 'em_agendamento' }, headers: { accept: 'application/json' } });
    assert.equal(rg.status, 200); assert.equal(JSON.parse(rg.text).goto, `/convidados/${gid}?abrir=followup`);
  });

  it('Perdido do patrocinador exige motivo ("Outros" pede descrição), registra no histórico e some ao reabrir', async () => {
    const id = await sponsor('Perda', 'negociacao', day(2));
    let r = await asProd.req('POST', `/patrocinadores/${id}/etapa`, { form: { _csrf: await asProd.csrf('/patrocinadores'), status: 'perdido' }, headers: { accept: 'application/json' } });
    assert.equal(r.status, 422); assert.equal(JSON.parse(r.text).editUrl, `/patrocinadores/${id}?abrir=perda`);
    assert.equal((await sponsorRow(id)).stage, 'negociacao', 'sem motivo não muda a etapa');
    r = await post(asProd, `/patrocinadores/${id}/avancar`, { para: 'perdido', loss_reason: 'outros' }, `/patrocinadores/${id}`);
    assert.equal((await sponsorRow(id)).stage, 'negociacao', '"Outros" sem descrição é recusado');
    r = await post(asProd, `/patrocinadores/${id}/avancar`, { para: 'perdido', loss_reason: 'inexistente' }, `/patrocinadores/${id}`);
    assert.equal((await sponsorRow(id)).stage, 'negociacao', 'motivo inválido é recusado');
    r = await post(asProd, `/patrocinadores/${id}/avancar`, { para: 'perdido', loss_reason: 'sem_orcamento', loss_note: 'Retomar em março' }, `/patrocinadores/${id}`);
    let row = await sponsorRow(id); assert.deepEqual([row.stage, row.loss_reason, row.loss_note, row.follow_up_on], ['perdido', 'sem_orcamento', 'Retomar em março', null]);
    const { rows: [ev] } = await q("SELECT message FROM sponsor_events WHERE sponsor_id = $1 AND type = 'etapa' ORDER BY id DESC LIMIT 1", [id]);
    assert.match(ev.message, /Perdido \(motivo: Sem orçamento: Retomar em março\)/);
    // pela rota do quadro, já com o motivo
    const id2 = await sponsor('Perda Quadro', 'negociacao');
    await asProd.req('POST', `/patrocinadores/${id2}/etapa`, { form: { _csrf: await asProd.csrf('/patrocinadores'), status: 'perdido', loss_reason: 'adiou' }, headers: { accept: 'application/json' } });
    assert.equal((await sponsorRow(id2)).loss_reason, 'adiou');
    // reabrir apaga o motivo
    await q("UPDATE sponsors SET stage = 'prospect' WHERE id = $1", [id]); row = await sponsorRow(id); assert.deepEqual([row.loss_reason, row.loss_note], [null, null]);
  });

  it('as telas mostram o chip, o bloco de follow-up e as janelas', async () => {
    const id = await sponsor('Visível', 'negociacao', day(-9));
    let r = await asProd.get('/patrocinadores'); assert.equal(r.status, 200);
    assert.match(r.text, /possível perdido 9d/, 'cartão do quadro mostra o chip');
    r = await asProd.get(`/patrocinadores/${id}?abrir=followup`); assert.equal(r.status, 200);
    assert.match(r.text, /id="follow-up"/); assert.match(r.text, /id="modal-followup"[^>]*data-open-on-load/); assert.match(r.text, /id="modal-followup-feito"/);
    assert.match(r.text, /id="modal-perda"/); assert.match(r.text, /Sem orçamento/); assert.match(r.text, /name="loss_reason" value="parou_de_responder" required checked/, 'atrasado demais sugere "Parou de responder"');
    const g = await guest('Visível G', 'em_agendamento'); r = await asProd.get('/convidados'); assert.match(r.text, /sem follow-up/);
    r = await asProd.get(`/convidados/${g}`); assert.match(r.text, /id="follow-up"/); assert.match(r.text, /Marcar follow-up/);
  });

  it('aviso diário e "hoje" da pessoa incluem o follow-up marcado à mão, sem cobrar quem não tem data', async () => {
    await q('DELETE FROM sponsors'); await q('DELETE FROM guests');
    await sponsor('Cobra Atrasado', 'negociacao', day(-2)); await sponsor('Não Cobra', 'negociacao'); await guest('Cobra Hoje', 'em_agendamento', day(0));
    const t = await outreach.todayFor({ id: prod.id, role: 'produtora' });
    assert.deepEqual(t.items.map((x) => x.name).sort(), ['Cobra Atrasado', 'Cobra Hoje']);
    const rep = await outreach.report(30); assert.equal(rep.states.atrasado, 1); assert.equal(rep.states.hoje, 1);
    assert.equal(rep.fill.guestsInStage, 0, 'o painel de abordagem continua contando só quem está em Convite enviado');
  });
});
