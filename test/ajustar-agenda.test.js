// Calendário > Ajustar agenda: trocar e empurrar estreias (o plano do navegador, aqui no Node) e gravar tudo ou nada, sem mexer
// nos posts agendados. Ver docs/superpowers/specs/2026-12-16-ajustar-agenda-design.md.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const P = require('../src/public/agenda-estreias');
const premieres = require('../src/services/premieres');
const cal = require('../src/services/calendar');

const item = (key, extra = {}) => ({ key, label: key, title: key, project: 1, fixed: null, posts: null, sponsors: [], ...extra });
const F = ['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15'];

describe('plano da agenda', () => {
  const items = [item('a'), item('b'), item('c'), item('d')];
  it('empurrar: encaixa e leva os seguintes uma semana, até a primeira vaga', () => {
    const days = { a: F[0], b: F[1], c: F[2], d: F[4] };
    // d vem do dia 15 para o 25: b e c andam uma semana, e o dia 8 (vago) absorve
    assert.deepEqual(P.push(items, days, 'd', F[1]), { a: F[0], d: F[1], b: F[2], c: F[3] });
    // a lacuna que o próprio episódio deixou também absorve
    assert.deepEqual(P.push(items, { a: F[0], b: F[1], c: F[2], d: F[3] }, 'c', F[0]), { c: F[0], a: F[1], b: F[2], d: F[3] });
  });
  it('empurrar pula a semana de um publicado e não mexe em outro projeto', () => {
    const list = [item('a'), item('b'), item('p', { fixed: 'publicado' }), item('x', { project: 2 })];
    assert.deepEqual(P.push(list, { a: F[3], b: F[0], p: F[1], x: F[0] }, 'a', F[0]), { a: F[0], b: F[2], p: F[1], x: F[0] });
  });
  it('linhas: os dias de publicação com os vagos, mais o que está fora deles; vagos de cada projeto', () => {
    const days = { a: F[0], b: F[2], c: '2026-12-11', d: '2026-12-23' };
    const rows = P.rows(items, days, { 1: 5 }, '2026-12-16');
    assert.deepEqual(rows.slice(0, 6), ['2026-12-11', F[0], '2026-12-23', F[1], F[2], F[3]]);
    assert.deepEqual(P.free(items, days, 1, { 1: 5 }, '2026-12-16').slice(0, 2), [F[1], F[3]]);
  });
  it('alertas: posts agendados, patrocinador, portal fixo, gravação depois, dia fora do costume e dois no mesmo dia', () => {
    const a = item('a', { posts: { n: 14, first: '2026-12-16', last: '2026-12-18' }, sponsors: ['HealthScale'], portalFixed: F[0], recorded: '2027-02-01' });
    const list = [a, item('b')]; const kinds = P.alerts(a, list, { a: '2026-12-30', b: '2026-12-30' }, { 1: 5 }).map((x) => x.kind);
    assert.deepEqual(kinds, ['posts', 'patrocinador', 'portal', 'gravacao', 'dia', 'mesmo_dia']);
    assert.match(P.alerts(a, list, { a: F[1], b: F[0] }, { 1: 5 })[0].text, /14 posts agendados continuam de qua 16\/12 a sex 18\/12/);
    assert.deepEqual(P.alerts(item('c'), list, { a: F[0], b: F[0], c: F[1] }, { 1: 5 }), []);
  });
});

describe('ajustar agenda: salvar', () => {
  let app; const as = {}; const ids = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const today = cal.todayISO(); const fri = cal.addDays(today, ((5 - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7) + 7); const wk = (n) => cal.addDays(fri, n * 7);
  const dayOf = async (id) => (await q('SELECT aired_on::text AS d FROM episodes WHERE id = $1', [id]))[0].d;
  const save = (who, moves) => as[who].act('/calendario/estreias', { mudancas: JSON.stringify(moves) }, { from: '/calendario/estreias' });
  const read = async (who) => JSON.parse((await as[who].get('/calendario/estreias')).text.match(/data-estreias="([^"]*)"/)[1].replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    const mk = async (k, name, role, projects) => { ids[k] = (await h.createUser({ name, email: `${k}@t.com`, role, projects })).id; as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); };
    await mk('gil', 'Gil Gestão', 'gestao', [1, 2]); await mk('yas', 'Yas Produtora', 'produtora', [1]); await mk('edu', 'Edu Vídeo', 'editor_video', [1]);
    const ep = async (n, title, day, extra = {}) => (await q('INSERT INTO episodes (number, title, status, project_id, aired_on, guest_id, editor_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [n, title, extra.status || 'disponivel_edicao', extra.project || 1, day, extra.guest || null, extra.editor || null]))[0].id;
    const guest = async (name, status, day, rec = null) => (await q('INSERT INTO guests (name, status, project_id, premiere_on, proposed_at) VALUES ($1,$2,1,$3,$4) RETURNING id', [name, status, day, rec]))[0].id;
    ids.ana = await guest('Ana Gravada', 'gravado', wk(0));
    ids.a = await ep(26, 'Sandro', wk(0), { guest: ids.ana, editor: ids.edu }); ids.b = await ep(27, 'João', wk(1)); ids.p = await ep(24, 'Publicado', today, { status: 'publicado' });
    ids.x = await ep(3, 'Do outro projeto', wk(1), { project: 2 });
    ids.g = await guest('Pavoni', 'agendado', wk(2), `${wk(1)}T15:00:00-03:00`); ids.sem = await guest('Sem Data', 'agendado', null); await guest('Em conversa', 'em_agendamento', null);
    for (const i of [1, 2]) await q("INSERT INTO episode_publications (episode_id, platforms, title, status, scheduled_at) VALUES ($1, '{tiktok}', 'Corte', 'agendado', now() + make_interval(days => $2))", [ids.a, i]);
    await q("INSERT INTO episode_publications (episode_id, platforms, title, status, scheduled_at) VALUES ($1, '{tiktok}', 'Já saiu', 'publicado', now() - interval '2 days')", [ids.a]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('a tela traz episódios e convidados por estreia, com os posts agendados, e o botão fica no calendário', async () => {
    assert.match((await as.yas.get('/calendario')).text, /href="\/calendario\/estreias"/);
    const d = await read('yas'); const k = Object.fromEntries(d.items.map((i) => [i.key, i]));
    assert.deepEqual(Object.keys(k).sort(), [`e${ids.a}`, `e${ids.b}`, `e${ids.p}`, `g${ids.g}`, `g${ids.sem}`].sort());
    assert.equal(k[`e${ids.a}`].label, 'EP.026'); assert.equal(k[`e${ids.a}`].posts.n, 2); assert.equal(k[`e${ids.b}`].posts, null);
    assert.equal(k[`e${ids.p}`].fixed, 'publicado'); assert.equal(k[`g${ids.g}`].recorded, wk(1)); assert.equal(k[`g${ids.sem}`].day, null);
  });

  it('salva a troca de uma vez: datas, histórico, estreia no cadastro, um aviso só, e os posts ficam onde estão', async () => {
    const before = await q('SELECT id, scheduled_at, status FROM episode_publications ORDER BY id');
    const r = await save('yas', [{ key: `e${ids.a}`, from: wk(0), to: wk(1) }, { key: `e${ids.b}`, from: wk(1), to: wk(0) }, { key: `g${ids.g}`, from: wk(2), to: wk(3) }, { key: `g${ids.sem}`, from: null, to: wk(2) }]);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([await dayOf(ids.a), await dayOf(ids.b)], [wk(1), wk(0)]);
    assert.deepEqual((await q('SELECT premiere_on::text AS d FROM guests WHERE id = ANY($1) ORDER BY id', [[ids.ana, ids.g, ids.sem]])).map((x) => x.d), [wk(1), wk(3), wk(2)]);
    assert.deepEqual(await q('SELECT id, scheduled_at, status FROM episode_publications ORDER BY id'), before);
    assert.match((await q('SELECT message FROM episode_events WHERE episode_id = $1', [ids.a]))[0].message, /Estreia: sex .* → sex .*Ajustar agenda/);
    const notes = await q("SELECT user_id, title, body FROM notifications WHERE type = 'alteracao'");
    assert.deepEqual(notes.map((n) => n.user_id).sort(), [ids.gil, ids.edu].sort()); // a gestão e o editor do episódio; quem salvou, não
    assert.match(notes[0].title, /4 estreias mudaram/); assert.match(notes[0].body, /EP\.027 João/);
    assert.equal((await q("SELECT count(*)::int AS n FROM audit_log WHERE action = 'agenda.estreias'"))[0].n, 1);
  });

  it('se uma data mudou nesse meio-tempo, nada é salvo e a resposta diz qual', async () => {
    const r = await save('gil', [{ key: `e${ids.b}`, from: wk(0), to: wk(5) }, { key: `e${ids.a}`, from: wk(0), to: wk(6) }]);
    assert.equal(r.status, 409); assert.match(r.text, /EP\.026 Sandro: a data agora é/);
    assert.deepEqual([await dayOf(ids.a), await dayOf(ids.b)], [wk(1), wk(0)]);
  });

  it('recusa publicado, projeto alheio, dia que já passou e pedido torto', async () => {
    assert.equal((await save('yas', [{ key: `e${ids.p}`, from: today, to: wk(4) }])).status, 409);
    assert.equal((await save('yas', [{ key: `e${ids.x}`, from: wk(1), to: wk(4) }])).status, 409);
    assert.equal(await dayOf(ids.x), wk(1));
    for (const m of [[{ key: `e${ids.a}`, from: wk(1), to: cal.addDays(today, -1) }], [], [{ key: 'z1', from: null, to: wk(1) }], [{ key: `e${ids.a}`, from: wk(1), to: '2027-02-30' }], [{ key: `e${ids.a}`, from: wk(1), to: wk(1) }]]) assert.equal((await save('yas', m)).status, 400, JSON.stringify(m));
    assert.ok(premieres.parse('x').error);
  });

  it('quem não edita episódios nem convidados não vê o botão nem entra', async () => {
    assert.doesNotMatch((await as.edu.get('/calendario')).text, /calendario\/estreias/);
    assert.equal((await as.edu.get('/calendario/estreias')).location, '/calendario');
    assert.equal((await save('edu', [{ key: `e${ids.a}`, from: wk(1), to: wk(4) }])).status, 403);
  });
});
