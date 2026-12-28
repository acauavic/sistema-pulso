// Roteiros: telas da equipe (lista da sessão, roteiro, produção, Short, edição, gravado e teleprompter).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const h = require('./helpers');

const one = async (sql, params) => (await h.db.query(sql, params)).rows[0];

describe('roteiros: telas da equipe', () => {
  let app; let gestao; let editor; let p1; let p4; let outro;
  before(async () => {
    await h.resetDb();
    app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao', projects: [1, 2] });
    await h.createUser({ name: 'Edu Editor', email: 'e@t.com', role: 'editor_video', projects: [2] });
    await require('../src/scripts/importRoteiros').importDir({ dir: path.join(__dirname, 'fixtures', 'roteiros'), project: 'projeto-100', sessionDate: '2099-12-14' });
    await require('../src/services/projects').refresh(true);
    gestao = h.client(app.base); await gestao.login('g@t.com');
    editor = h.client(app.base); await editor.login('e@t.com');
    p1 = await one("SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 1");
    p4 = await one("SELECT p.* FROM pautas p JOIN episodes e ON e.id = p.episode_id WHERE e.project_id = 2 AND e.number = 4");
    const ep = await one("INSERT INTO episodes (title, number, project_id, status, format) VALUES ('Do Pulso', 900, 1, 'pre_producao', 'podcast') RETURNING id");
    outro = await one("INSERT INTO pautas (project_id, episode_id, kind, state, body_html, body) VALUES (1, $1, 'roteiro', 'aprovacao', '<p>x</p>', 'x') RETURNING id", [ep.id]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('lista mostra os vídeos da sessão na ordem, com status escrito e o teleprompter do próximo', async () => {
    const r = await gestao.get('/roteiros?projeto=2');
    assert.equal(r.status, 200);
    const nums = [...r.text.matchAll(/<span class="n">(\d\d)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(nums.slice(0, 10), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
    assert.match(r.text, /Para revisar/);
    assert.match(r.text, new RegExp(`/roteiros/${p1.id}/teleprompter`));
    assert.doesNotMatch(r.text, /style="/, 'sem estilo inline (CSP)');
  });

  it('aba Shorts agrupa pelo vídeo', async () => {
    const r = await gestao.get('/roteiros?projeto=2&aba=shorts');
    assert.match(r.text, /Do vídeo 01 · Cinco hábitos/);
    assert.match(r.text, /01\.1/);
  });

  it('roteiro mostra o texto diagramado e não mostra produção na aba Roteiro', async () => {
    const r = await gestao.get(`/roteiros/${p4.id}`);
    assert.equal(r.status, 200);
    assert.match(r.text, /class="ponto"/); assert.match(r.text, /class="fala fb"/);
    assert.doesNotMatch(r.text, /TESTOSTERONA na mulher depois dos 50/, 'títulos ficam na produção');
    assert.match(r.text, /Para o colega \(opcional\)/);
    assert.match(r.text, />Aprovar</);
  });

  it('aba Produção lista as partes (telão oculto a pedido do dono) e cada uma abre', async () => {
    const r = await gestao.get(`/roteiros/${p4.id}?aba=producao`);
    for (const t of ['Títulos', 'Miniaturas', 'Shorts', 'Descrição e capítulos']) assert.match(r.text, new RegExp(t));
    assert.doesNotMatch(r.text, /Números do telão/);
    assert.match((await gestao.get(`/roteiros/${p4.id}/producao/titulos`)).text, /TESTOSTERONA na mulher depois dos 50/);
    assert.match((await gestao.get(`/roteiros/${p4.id}/producao/telao`)).text, /Davis e colegas/);
    assert.match((await gestao.get(`/roteiros/${p4.id}/producao/descricao`)).text, /testosterona na mulher/);
    assert.equal((await gestao.get(`/roteiros/${p4.id}/producao/outra`)).status, 404);
  });

  it('salvar o texto com versão antiga dá conflito e mantém o rascunho', async () => {
    const r = await gestao.act(`/roteiros/${p1.id}/texto`, { body_html: '<p>Meu rascunho</p>', base: '2000-01-01T00:00:00.000Z' }, { from: `/roteiros/${p1.id}?editar=1` });
    assert.equal(r.status, 409);
    assert.match(r.text, /Alguém salvou antes/); assert.match(r.text, /Meu rascunho/);
    const x = await gestao.act(`/roteiros/${p1.id}/texto`, { body_html: '<p>Oi<img src=x onerror="alert(1)"><script>alert(2)</script></p>', base: '2000-01-01T00:00:00.000Z' }, { from: `/roteiros/${p1.id}?editar=1` });
    assert.doesNotMatch(x.text, /onerror|<script>alert/, 'rascunho volta sanitizado');
    const cur = await one('SELECT updated_at FROM pautas WHERE id = $1', [p1.id]);
    const ok = await gestao.act(`/roteiros/${p1.id}/texto`, { body_html: '<p><strong>Abertura (0:00 a 0:07) · BENTO.</strong> Novo</p>', base: new Date(cur.updated_at).toISOString() }, { from: `/roteiros/${p1.id}?editar=1` });
    assert.equal(ok.status, 302);
    assert.match((await one('SELECT body FROM pautas WHERE id = $1', [p1.id])).body, /Novo/);
  });

  it('aprovar, pedir ajuste e comentar pela tela', async () => {
    await gestao.act(`/roteiros/${p4.id}/resposta`, { resposta: 'aprovar' }, { from: `/roteiros/${p4.id}` });
    assert.equal((await one('SELECT state FROM pautas WHERE id = $1', [p4.id])).state, 'aprovada');
    await gestao.act(`/roteiros/${p4.id}/comentario`, { texto: 'Ficou bom' }, { from: `/roteiros/${p4.id}` });
    assert.match((await gestao.get(`/roteiros/${p4.id}`)).text, /Ficou bom/);
  });

  it('gravado: editor sem production.manage não marca; gestão marca e o vídeo vai para gravado', async () => {
    const no = await editor.act(`/roteiros/${p4.id}/gravado`, {}, { from: '/roteiros' });
    assert.equal(no.status, 403);
    const ok = await gestao.act(`/roteiros/${p4.id}/gravado`, { voltar: '/roteiros' }, { from: '/roteiros' });
    assert.equal(ok.status, 302);
    assert.equal((await one('SELECT e.status FROM episodes e JOIN pautas p ON p.episode_id = e.id WHERE p.id = $1', [p4.id])).status, 'gravado');
  });

  it('teleprompter mostra só o texto e os controles; Short de corte não tem teleprompter', async () => {
    const r = await gestao.get(`/roteiros/${p1.id}/teleprompter`);
    assert.equal(r.status, 200);
    assert.match(r.text, /data-tp-acao="play"/); assert.match(r.text, /class="ponto"/);
    assert.doesNotMatch(r.text, /Títulos para teste|TESTOSTERONA/);
    const s = await one('SELECT id FROM roteiro_shorts WHERE origem = \'corte\' LIMIT 1');
    assert.equal((await gestao.get(`/roteiros/shorts/${s.id}/teleprompter`)).status, 404);
    assert.equal((await gestao.get(`/roteiros/shorts/${s.id}`)).status, 200);
  });

  it('roteiro de projeto fora do recorte é 404', async () => {
    assert.equal((await editor.get(`/roteiros/${outro.id}`)).status, 404);
  });
});
