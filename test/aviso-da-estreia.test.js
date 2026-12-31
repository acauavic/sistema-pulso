const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const P = require('../src/services/premiereNotice');
const A = require('../src/services/commentAutomation');

describe('Aviso da estreia: links e finalização no dia, meia hora depois da hora marcada', () => {
  let app; const u = {}; const ep = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + n * 86400_000));
  const at = (hhmm, n = 0) => new Date(`${day(n)}T${hhmm}:00-03:00`);
  const notes = (id) => q("SELECT n.*, us.name FROM notifications n JOIN users us ON us.id = n.user_id WHERE n.entity_type = 'episode' AND n.entity_id = $1 AND n.topic = 'estreia' ORDER BY us.name", [id]);
  const mk = async (number, cols) => {
    const keys = Object.keys(cols);
    return (await q(`INSERT INTO episodes (number, title, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`, [number, `Conversa ${number}`, ...Object.values(cols)]))[0];
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['gestao2', 'gestao'], ['prod', 'produtora'], ['editor', 'editor_video']]) u[k] = await h.createUser({ name: k, email: `${k}@t.com`, role });
    u.fora = await h.createUser({ name: 'fora', email: 'fora@t.com', role: 'gestao', projects: [] });
    ep.aberto = await mk(34, { status: 'em_revisao', aired_on: day(0) });
    ep.pronto = await mk(35, { status: 'publicado', aired_on: day(0), youtube_url: 'https://youtu.be/a', spotify_url: 'https://open.spotify.com/episode/a' });
    ep.semSpotify = await mk(36, { status: 'publicado', aired_on: day(0), youtube_url: 'https://youtu.be/b' });
    ep.video = await mk(37, { status: 'publicado', aired_on: day(0), youtube_url: 'https://youtu.be/c', format: 'video' });
    ep.amanha = await mk(38, { status: 'em_edicao', aired_on: day(1) });
    ep.semData = await mk(39, { status: 'em_edicao' });
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('antes das 9h30 ninguém é avisado; às 9h30 a gestão e a produtora do projeto são, uma vez só', async () => {
    assert.equal(await P.tick(at('09:29')), 0);
    assert.equal((await notes(ep.aberto.id)).length, 0);
    assert.equal(await P.tick(at('09:30')), 6, 'dois episódios × três pessoas');
    const open = await notes(ep.aberto.id);
    assert.deepEqual(open.map((n) => n.name), ['gestao', 'gestao2', 'prod'], 'editor e quem não é do projeto ficam de fora');
    assert.equal(open[0].title, 'EP.034 estreia hoje, às 9h, e ainda não foi finalizado');
    assert.equal(open[0].body, 'Etapa atual: Em revisão. Coloque os links do YouTube e do Spotify e finalize o episódio.');
    assert.equal(open[0].url, `/episodios/${ep.aberto.id}`); assert.equal(open[0].type, 'episodio'); assert.equal(open[0].read_at, null);
    const noSp = await notes(ep.semSpotify.id);
    assert.equal(noSp[0].title, 'EP.036 está publicado sem o link do Spotify');
    for (const k of ['pronto', 'video', 'amanha', 'semData']) assert.equal((await notes(ep[k].id)).length, 0, k);
    assert.equal(await P.tick(at('09:31')), 0); assert.equal(await P.tick(at('15:00')), 0);
    assert.equal((await notes(ep.aberto.id)).length, 3, 'não repete');
  });

  it('com os links no episódio, o aviso pede só a finalização', () => {
    const m = P.message({ ...ep.aberto, youtube_url: 'https://youtu.be/x', spotify_url: 'https://open.spotify.com/episode/x' }, '09:00');
    assert.equal(m.body, 'Etapa atual: Em revisão. Os links já estão no episódio: falta finalizar.');
    assert.match(P.message({ ...ep.aberto, youtube_url: 'https://youtu.be/x' }, '10:30').title, /às 10h30/);
  });

  it('finalizado e com os links, o aviso sai do sino sozinho', async () => {
    await q("UPDATE episodes SET status = 'publicado', youtube_url = 'https://youtu.be/z', spotify_url = 'https://open.spotify.com/episode/z' WHERE id = $1", [ep.aberto.id]);
    assert.equal(await P.tick(at('10:00')), 0);
    assert.ok((await notes(ep.aberto.id)).every((n) => n.read_at), 'marcado como lido');
    assert.ok((await notes(ep.semSpotify.id)).every((n) => !n.read_at), 'o outro continua valendo');
  });

  it('segue a hora de estreia do projeto', async () => {
    await A.setLinks({ premiere_time: '11:00' }, { projectId: 1 });
    const late = await mk(40, { status: 'em_finalizacao', aired_on: day(0) });
    assert.equal(await P.tick(at('11:29')), 0);
    assert.equal(await P.tick(at('11:30')), 3);
    assert.match((await notes(late.id))[0].title, /às 11h,/);
  });
});
