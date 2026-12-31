// Revisão de cortes e posts (services/contentReview.js): mandar com comentário, com quem fica, voltar, marcar como revisado, os
// filtros de Conteúdo e o que para de poder sair enquanto está em revisão.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Revisão de cortes e posts', () => {
  let app; const u = {}; const as = {}; const id = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = (sql, p) => q(sql, p).then((r) => r[0]);
  const clipRow = (cid) => one('SELECT * FROM episode_clips WHERE id = $1', [cid]);
  const listed = (html) => [...html.matchAll(/<article class="clip-card[^"]*" data-clip="(\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
  const cuts = async (who, qs) => listed((await as[who].get(`/conteudo?vista=cortes${qs}`)).text);
  const bell = (user) => q('SELECT type, title, url, read_at, topic FROM notifications WHERE user_id = $1 ORDER BY id', [u[user].id]);
  const newClip = (title, extra = {}) => one(
    `INSERT INTO episode_clips (title, post_title, source, status, episode_id, storage_key, size_bytes, content_type, created_by, project_id, version)
     VALUES ($1, $1, 'upload', $2, $3, $4, 10, 'video/mp4', $5, $6, 1) RETURNING id`,
    [title, extra.status || 'pronto', extra.episode === undefined ? id.ep : extra.episode, `k/${title}.mp4`, u.editor.id, extra.project || 1]).then((r) => r.id);

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, name, role] of [['gestao', 'Gestora Um', 'gestao'], ['prod', 'Produtora Um', 'produtora'], ['editor', 'Editor Alfa', 'editor_video'], ['editor2', 'Montador Beta', 'editor_video']]) {
      u[k] = await h.createUser({ name, email: `${k}@t.com`, role });
      as[k] = h.client(app.base); await as[k].login(`${k}@t.com`);
    }
    id.ep = (await one("INSERT INTO episodes (number, title, status) VALUES (7, 'Sete', 'em_finalizacao') RETURNING id")).id;
    id.a = await newClip('Corte A'); id.b = await newClip('Corte B'); id.c = await newClip('Corte C');
    id.out = await newClip('Corte no ar'); id.lendo = await newClip('Corte lendo', { status: 'processando' });
    await q("INSERT INTO episode_publications (episode_id, clip_id, platforms, title, status) VALUES ($1, $2, '{instagram}', 'No ar', 'publicado')", [id.ep, id.out]);
    const cover = (label, g) => one(`INSERT INTO episode_covers (episode_id, kind, group_key, position, label, spec, storage_key, mime, width, height, size_bytes, auto)
      VALUES ($1, 'post_quote', $2, 1, $3, '{}', $4, 'image/jpeg', 1080, 1350, 4, true) RETURNING id`, [id.ep, g, label, `pp/${g}.jpg`]).then((r) => r.id);
    id.p1 = await cover('Frase um', 'a'); id.p2 = await cover('Frase dois', 'b');
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('começa em "A revisar"; o que já saiu e o que ainda está sendo lido não entram', async () => {
    assert.deepEqual(await cuts('gestao', '&situacao=a_revisar'), [id.a, id.b, id.c]);
    assert.deepEqual(await cuts('gestao', '&situacao=em_revisao'), []);
    const page = (await as.gestao.get(`/cortes/${id.a}`)).text;
    assert.match(page, /id="revisao"/); assert.match(page, /Mandar para revisão/);
    assert.doesNotMatch((await as.gestao.get(`/cortes/${id.out}`)).text, /id="revisao"/);
  });

  it('mandar exige o comentário; com ele, o corte muda de lista, a conversa guarda e só o editor escolhido é avisado, uma vez', async () => {
    await as.gestao.act(`/cortes/${id.a}/revisao/mandar`, { texto_html: '<p> </p>', com: u.editor.id }, { from: `/cortes/${id.a}` });
    assert.equal((await clipRow(id.a)).review_state, null);
    await as.gestao.act(`/cortes/${id.a}/revisao/mandar`, { texto_html: '<p>@Editor tirar a pausa em 0:12</p>', com: u.editor.id }, { from: `/cortes/${id.a}` });
    const c = await clipRow(id.a);
    assert.equal(c.review_state, 'ajustes'); assert.equal(c.review_to, u.editor.id); assert.equal(c.review_by, u.gestao.id); assert.equal(c.review_round, 1);
    assert.match(c.review_note, /tirar a pausa em 0:12/);
    const talk = await q("SELECT body FROM comments WHERE entity_type = 'clip' AND entity_id = $1", [id.a]);
    assert.equal(talk.length, 1);
    const mine = await bell('editor');
    assert.equal(mine.length, 1, 'mencionado e escolhido: um aviso só'); assert.match(mine[0].title, /mandou para revisão o corte: Corte A/);
    assert.equal((await bell('editor2')).length, 0);
    assert.match((await as.editor.get(`/cortes/${id.a}`)).text, /Já ajustei/);
    assert.doesNotMatch((await as.gestao.get(`/cortes/${id.a}`)).text, /Já ajustei/, 'quem revisa não devolve para si');
    assert.deepEqual(await cuts('gestao', '&situacao=a_revisar'), [id.b, id.c]);
    assert.deepEqual(await cuts('gestao', '&situacao=em_revisao'), [id.a]);
    assert.deepEqual(await cuts('gestao', '&situacao=pronto'), [id.b, id.c]);
    assert.deepEqual(await cuts('gestao', '&f=revisao~em~ajustes'), [id.a]);
    assert.deepEqual(await cuts('gestao', `&f=revisao_com~em~${u.editor.id}`), [id.a]);
  });

  it('no quadro, vai para a coluna Em revisão; no Início, aparece só para o editor escolhido', async () => {
    const board = (await as.gestao.get('/conteudo?vista=quadro')).text;
    const col = board.split('data-stage="revisao"')[1].split('data-stage=')[0];
    assert.match(col, new RegExp(`/cortes/${id.a}"`)); assert.match(col, /com Editor/);
    assert.match((await as.editor.get('/')).text, /Em revisão com você[\s\S]*Corte A[\s\S]*tirar a pausa/);
    assert.doesNotMatch((await as.editor2.get('/')).text, /Em revisão com você/);
  });

  it('em revisão não publica: nem na hora, nem em massa, nem na semana, nem no Novo post', async () => {
    const publishing = require('../src/services/publishing');
    await assert.rejects(publishing.create({ episodeId: id.ep, clipId: id.a, platforms: ['instagram'], title: 'x', userId: u.gestao.id }), /em revisão/);
    const bulk = require('../src/services/bulkPublish');
    const el = await bulk.eligible([id.a, id.b]);
    assert.deepEqual(el.ok.map((c) => c.id), [id.b]); assert.match(el.skipped[0].why, /em revisão/);
    assert.ok(!(await bulk.weekPicks(20)).includes(id.a));
    assert.ok(!(await require('../src/services/social').availableClips()).some((c) => c.id === id.a));
    assert.match((await as.gestao.get(`/cortes/${id.a}`)).text, /Publica depois de marcado como revisado/);
  });

  it('no portal do convidado, o corte exclusivo só aparece fora da revisão', async () => {
    const g = await one("INSERT INTO guests (name, profile, status) VALUES ('Dra. Portal', 'medico', 'gravado') RETURNING id");
    await q('UPDATE episodes SET guest_id = $2 WHERE id = $1', [id.ep, g.id]);
    const portal = require('../src/services/guestPortal');
    const c = await portal.content(await portal.byId(g.id));
    assert.deepEqual(c.exclusive.map((x) => x.id), [id.b, id.c], 'o corte A está em revisão');
  });

  it('o que já estava agendado espera, e sai depois de revisado', async () => {
    const pub = (await one("INSERT INTO episode_publications (episode_id, clip_id, platforms, title, status, scheduled_at) VALUES ($1, $2, '{instagram}', 'Agendado', 'agendado', now() - interval '1 minute') RETURNING id", [id.ep, id.c])).id;
    await as.gestao.act(`/cortes/${id.c}/revisao/mandar`, { texto_html: '<p>Trocar a trilha</p>', com: u.editor.id }, { from: `/cortes/${id.c}` });
    const publishing = require('../src/services/publishing');
    const status = async () => (await one('SELECT status FROM episode_publications WHERE id = $1', [pub])).status;
    await publishing.tick();
    assert.equal(await status(), 'agendado');
    assert.match((await as.gestao.get(`/cortes/${id.c}`)).text, /Ela espera até o corte ser marcado como revisado/);
    await as.gestao.act(`/cortes/${id.c}/revisao/revisado`, {}, { from: `/cortes/${id.c}` });
    await publishing.tick();
    assert.notEqual(await status(), 'agendado');
  });

  it('o editor devolve: volta para "A revisar" na frente, avisa quem pediu e some do sino dele', async () => {
    await as.editor.act(`/cortes/${id.a}/revisao/voltou`, {}, { from: `/cortes/${id.a}` });
    assert.equal((await clipRow(id.a)).review_state, 'conferir');
    assert.ok((await bell('editor')).every((n) => n.topic !== 'revisao' || n.read_at));
    assert.ok((await bell('gestao')).some((n) => /Voltou da revisão: Corte A/.test(n.title) && !n.read_at));
    const page = (await as.gestao.get('/conteudo?vista=cortes&situacao=a_revisar')).text;
    assert.ok(page.indexOf(`data-clip="${id.a}"`) < page.indexOf(`data-clip="${id.b}"`));
    assert.match((await as.gestao.get('/conteudo?vista=quadro')).text, /Voltou da revisão: falta conferir/);
  });

  it('revisado: volta a "Prontos para postar" e o aviso sai do sino', async () => {
    await as.prod.act(`/cortes/${id.a}/revisao/revisado`, {}, { from: `/cortes/${id.a}` });
    assert.equal((await clipRow(id.a)).review_state, 'revisado');
    assert.ok((await cuts('gestao', '&situacao=pronto')).includes(id.a));
    assert.ok(!(await cuts('gestao', '&situacao=a_revisar')).includes(id.a));
    assert.ok((await bell('gestao')).filter((n) => n.topic === 'revisao-voltou').every((n) => n.read_at));
  });

  it('quem não revisa não manda nem aprova; o que já saiu não vai para revisão', async () => {
    await as.editor.act(`/cortes/${id.b}/revisao/mandar`, { texto_html: '<p>x</p>' }, { from: `/cortes/${id.b}` });
    await as.editor.act(`/cortes/${id.b}/revisao/revisado`, {}, { from: `/cortes/${id.b}` });
    await as.editor.act('/conteudo/em-massa/cortes', { acao: 'revisado', ids: [id.b] }, { from: '/conteudo?vista=cortes' });
    assert.equal((await clipRow(id.b)).review_state, null);
    await as.gestao.act(`/cortes/${id.out}/revisao/mandar`, { texto_html: '<p>x</p>' }, { from: `/cortes/${id.b}` });
    assert.equal((await clipRow(id.out)).review_state, null);
  });

  it('em massa: um comentário para todos e um aviso só; sem pessoa escolhida, todos os editores', async () => {
    const before2 = (await bell('editor2')).length;
    await as.gestao.act('/conteudo/em-massa/cortes', { acao: 'revisao', ids: [id.a, id.b, id.out], texto: 'Aumentar a legenda', com: '' }, { from: '/conteudo?vista=cortes' });
    assert.deepEqual(await cuts('gestao', '&situacao=em_revisao'), [id.a, id.b]);
    const news = (await bell('editor2')).slice(before2);
    assert.equal(news.length, 1); assert.match(news[0].title, /mandou para revisão 2 cortes/); assert.match(news[0].url, /situacao=em_revisao/);
    await as.gestao.act('/conteudo/em-massa/cortes', { acao: 'revisado', ids: [id.a, id.b] }, { from: '/conteudo?vista=cortes' });
    assert.deepEqual(await cuts('gestao', '&situacao=em_revisao'), []);
  });

  it('posts: mandar tira a aprovação e segura; aprovar fecha a revisão; em massa também', async () => {
    const cover = (cid) => one('SELECT * FROM episode_covers WHERE id = $1', [cid]);
    await as.gestao.act(`/capas/${id.p1}/revisao/mandar`, { texto: 'Trocar a foto', com: u.editor.id }, { from: '/conteudo?vista=posts' });
    let p = await cover(id.p1);
    assert.equal(p.review_state, 'ajustes'); assert.equal(p.approved, false); assert.equal(p.review_note, 'Trocar a foto');
    const page = (await as.gestao.get('/conteudo?vista=posts&f=revisao~em~ajustes')).text;
    assert.ok(page.includes(`id="post-${id.p1}"`)); assert.ok(!page.includes(`id="post-${id.p2}"`)); assert.match(page, /Trocar a foto/);
    assert.ok(!(await require('../src/services/social').availableImages()).posts.some((x) => x.id === id.p1));
    assert.match((await as.editor.get('/')).text, /Frase um/);
    await as.editor.act(`/capas/${id.p1}/revisao/voltou`, {}, { from: '/conteudo?vista=posts' });
    assert.equal((await cover(id.p1)).review_state, 'conferir');
    await as.gestao.act(`/capas/${id.p1}/aprovar`, { aprovar: '1' }, { from: '/conteudo?vista=posts' });
    p = await cover(id.p1);
    assert.equal(p.approved, true); assert.equal(p.review_state, 'revisado');
    await as.gestao.act('/conteudo/em-massa/posts', { acao: 'revisao', ids: [id.p1, id.p2], texto: 'Encurtar a frase' }, { from: '/conteudo?vista=posts' });
    assert.equal((await cover(id.p2)).review_state, 'ajustes');
  });

  it('a entrega de um pedido segue a revisão do próprio pedido', async () => {
    const r = await one("INSERT INTO content_requests (kind, title, created_by, status) VALUES ('trailer', 'Trailer', $1, 'revisao') RETURNING id", [u.gestao.id]);
    const cid = await newClip('Trailer v1', { episode: null });
    await q('UPDATE episode_clips SET request_id = $2 WHERE id = $1', [cid, r.id]);
    await as.gestao.act(`/cortes/${cid}/revisao/mandar`, { texto_html: '<p>x</p>' }, { from: `/cortes/${id.b}` });
    assert.equal((await clipRow(cid)).review_state, null);
    assert.doesNotMatch((await as.gestao.get(`/cortes/${cid}`)).text, /id="modal-revisao"/);
    await q("UPDATE content_requests SET status = 'aprovado' WHERE id = $1", [r.id]);
    assert.ok(!(await cuts('gestao', '&situacao=a_revisar')).includes(cid), 'já aprovado no pedido');
  });

  it('corte de projeto de que a pessoa não participa: 404', async () => {
    const other = await newClip('Do outro projeto', { episode: null, project: 2 });
    await q('DELETE FROM project_members WHERE project_id = 2 AND user_id = $1', [u.gestao.id]);
    const res = await as.gestao.act(`/cortes/${other}/revisao/revisado`, {}, { from: `/cortes/${id.b}` });
    assert.equal(res.status, 404);
    await as.gestao.act('/conteudo/em-massa/cortes', { acao: 'revisado', ids: [other] }, { from: '/conteudo?vista=cortes' });
    assert.equal((await clipRow(other)).review_state, null);
  });
});
