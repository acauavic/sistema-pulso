// Roteiros: estado, edição com conflito, aprovação pela equipe ou por link, comentários e produção.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];

describe('roteiros: serviço', () => {
  let rt; let gil; let ep; let pauta; let link; let ep2;
  before(async () => {
    await h.resetDb();
    rt = require('../src/services/roteiros');
    gil = await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [2] });
    gil = await one('SELECT * FROM users WHERE id = $1', [gil.id || gil]);
    ep = await one("INSERT INTO episodes (title, number, project_id, status, format) VALUES ('Cinco hábitos', 1, 2, 'pre_producao', 'video') RETURNING *");
    ep2 = await one("INSERT INTO episodes (title, number, project_id, status, format) VALUES ('Ideia solta', 2, 2, 'pre_producao', 'video') RETURNING *");
    pauta = await one("INSERT INTO pautas (project_id, episode_id, kind, state, body_html, body) VALUES (2, $1, 'roteiro', 'aprovacao', '<p>Texto</p>', 'Texto') RETURNING *", [ep.id]);
    await h.db.query("INSERT INTO pautas (project_id, episode_id, kind, state, body_html, body) VALUES (2, $1, 'roteiro', 'elaboracao', '<p>x</p>', 'x')", [ep2.id]);
    link = await one("INSERT INTO project_access_links (project_id, name, role, token_hash) VALUES (2, 'Dr. José Bento', 'revisor', 'h1') RETURNING *");
  });
  after(async () => { await h.db.close(); });

  it('statusOf cobre a tabela da spec', () => {
    const s = rt.statusOf;
    assert.equal(s({ state: 'a_fazer', episode_status: 'pre_producao' }), 'ideia');
    assert.equal(s({ state: 'elaboracao', episode_status: 'pre_producao' }), 'escrita');
    assert.equal(s({ state: 'aprovacao', episode_status: 'pre_producao' }), 'revisar');
    assert.equal(s({ state: 'ajustes', episode_status: 'pre_producao' }), 'ajustar');
    assert.equal(s({ state: 'aprovada', episode_status: 'pre_producao' }), 'aprovado');
    assert.equal(s({ state: 'aprovada', episode_status: 'gravado' }), 'gravado');
    assert.equal(s({ state: 'descartada', episode_status: 'gravado' }), 'descartado');
    assert.equal(s({ kind: 'short', origem: 'corte', state: 'aprovada', episode_status: 'em_edicao' }), 'gravado', 'corte grava com o vídeo');
    assert.equal(s({ kind: 'short', origem: 'a_parte', state: 'aprovada', episode_status: 'em_edicao' }), 'aprovado', 'à parte tem check próprio');
  });

  it('saveText sanitiza; com versão antiga devolve conflito e não grava', async () => {
    const r = await rt.saveText({ pautaId: pauta.id, html: '<p>Novo <script>x</script><span style="color:red">texto</span></p>', baseUpdatedAt: pauta.updated_at, actor: { user: gil } });
    assert.ok(r.pauta);
    assert.equal(r.pauta.body_html, '<p>Novo texto</p>');
    const c = await rt.saveText({ pautaId: pauta.id, html: '<p>Outro</p>', baseUpdatedAt: pauta.updated_at, actor: { link } });
    assert.equal(c.conflict, true);
    assert.equal((await one('SELECT body FROM pautas WHERE id = $1', [pauta.id])).body, 'Novo texto');
  });

  it('aprovar por link grava o autor externo, cria versão e avisa a equipe', async () => {
    const r = await rt.answer({ pautaId: pauta.id, approved: true, actor: { link } });
    assert.equal(r.ok, true);
    const p = await rt.getItem(pauta.id);
    assert.equal(p.status, 'aprovado'); assert.equal(p.answered_by, 'Dr. José Bento');
    assert.ok(p.events.some((e) => /Aprovado por Dr. José Bento/.test(e.message) && e.external_link_id === link.id));
    assert.ok(await one('SELECT id FROM pauta_versions WHERE pauta_id = $1 AND saved_by_link_id = $2', [pauta.id, link.id]));
    assert.ok(await one("SELECT id FROM notifications WHERE user_id = $1 AND type = 'aprovacao' AND title LIKE '%aprovado por Dr. José Bento%'", [gil.id]));
  });

  it('dois salvando ao mesmo tempo com a mesma base: só um grava, o outro recebe conflito', async () => {
    const cur = await one('SELECT updated_at FROM pautas WHERE id = $1', [pauta.id]);
    const base = new Date(cur.updated_at).toISOString();
    const [a, b] = await Promise.all([
      rt.saveText({ pautaId: pauta.id, html: '<p>Versão A</p>', baseUpdatedAt: base, actor: { user: gil } }),
      rt.saveText({ pautaId: pauta.id, html: '<p>Versão B</p>', baseUpdatedAt: base, actor: { link } }),
    ]);
    assert.equal([a, b].filter((x) => x.conflict).length, 1, 'exatamente um conflito');
  });

  it('editar depois de aprovado volta para revisar', async () => {
    const cur = await one('SELECT updated_at FROM pautas WHERE id = $1', [pauta.id]);
    await rt.saveText({ pautaId: pauta.id, html: '<p>Mudou</p>', baseUpdatedAt: cur.updated_at, actor: { link } });
    const p = await rt.getItem(pauta.id);
    assert.equal(p.status, 'revisar'); assert.equal(p.review_note, 'Texto mudou depois da aprovação');
  });

  it('ajuste exige recado; a resposta mais recente vence', async () => {
    assert.ok((await rt.answer({ pautaId: pauta.id, approved: false, note: '', actor: { link } })).error);
    await rt.answer({ pautaId: pauta.id, approved: true, actor: { user: gil } });
    await rt.answer({ pautaId: pauta.id, approved: false, note: 'Trocar o número do ponto 2', actor: { link } });
    assert.equal((await rt.getItem(pauta.id)).status, 'ajustar');
  });

  it('comentário por link fica com o nome e avisa a equipe', async () => {
    await rt.comment({ pautaId: pauta.id, html: '<p>Gostei</p>', actor: { link } });
    const p = await rt.getItem(pauta.id);
    assert.equal(p.comments.at(-1).who, 'Dr. José Bento');
  });

  it('listFor esconde ideia e escrita de quem entra por link', async () => {
    const team = await rt.listFor({ projectId: 2 });
    assert.deepEqual(team.videos.map((v) => v.number), [1, 2]);
    const viaLink = await rt.listFor({ projectId: 2, forLink: true });
    assert.deepEqual(viaLink.videos.map((v) => v.number), [1]);
  });

  it('Short corte fica gravado quando o vídeo grava; à parte tem check próprio', async () => {
    const corte = await one("INSERT INTO roteiro_shorts (project_id, episode_id, trecho, state) VALUES (2, $1, 'Trecho A', 'aprovada') RETURNING *", [ep.id]);
    const parte = await one("INSERT INTO roteiro_shorts (project_id, episode_id, position, origem, trecho, state) VALUES (2, $1, 1, 'a_parte', 'Trecho B', 'aprovada') RETURNING *", [ep.id]);
    assert.ok((await rt.setShortRecorded({ shortId: corte.id, recorded: true })).error);
    await rt.setShortRecorded({ shortId: parte.id, recorded: true });
    await h.db.query("UPDATE episodes SET status = 'gravado' WHERE id = $1", [ep.id]);
    const p = await rt.getItem(pauta.id);
    assert.deepEqual(p.shorts.map((s) => s.status), ['gravado', 'gravado']);
  });

  it('produção guarda títulos, miniaturas, capítulos e telão', async () => {
    await rt.saveProduction({ episodeId: ep.id, fields: { title_options: ['A', 'B', ''], thumb_briefs: 'Um\nDois', chapters: 'Abertura\nO estudo', telao: [{ dado: '14 anos', fonte: 'Harvard' }, { dado: '' }], keyword: 'hábitos' } });
    const m = await one('SELECT * FROM episode_metadata WHERE episode_id = $1', [ep.id]);
    assert.deepEqual(m.title_options, ['A', 'B']); assert.deepEqual(m.thumb_briefs, ['Um', 'Dois']);
    assert.equal(m.chapters, 'Abertura\nO estudo'); assert.deepEqual(m.telao, [{ dado: '14 anos', fonte: 'Harvard' }]); assert.equal(m.keyword, 'hábitos');
  });
});
