const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { hashKey } = require('../src/services/apiKeys');
const { build } = require('../src/scripts/studio');

describe('limites da chave de API', () => {
  let app; let admin; let mine; let other; const ids = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = async (sql, p) => (await q(sql, p))[0].id;
  const call = async (argv, key) => {
    const { method, url, headers, body } = build(argv);
    const r = await fetch(app.base + url, { method, headers: { ...headers, authorization: `Bearer ${key}` }, body, redirect: 'manual' });
    return { status: r.status, text: await r.text() };
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    admin = await h.createUser({ name: 'Ana Lima', email: 'ana@lim.com', role: 'superadmin', projects: [1, 2] });
    [mine, other] = (await q('SELECT project_id FROM project_members WHERE user_id = $1 ORDER BY 1', [admin.id])).map((r) => r.project_id);
    const key = (raw, extra, value) => q(`INSERT INTO api_keys (user_id, name, token_hash, ${extra}) VALUES ($1, 't', $2, $3)`, [admin.id, hashKey(raw), value]);
    await key('hss_um', 'project_ids', [mine]); await key('hss_ro', 'read_only', true); await key('hss_full', 'read_only', false);
    ids.guest = await one("INSERT INTO guests (name, project_id, invite_token) VALUES ('Fora Guest', $1, 'tokentokentoken1234567890') RETURNING id", [other]);
    ids.near = await one("INSERT INTO guests (name, project_id) VALUES ('Perto Guest', $1) RETURNING id", [mine]);
    ids.clip = await one("INSERT INTO episode_clips (title, project_id, status, filename, storage_key, size_bytes) VALUES ('fora', $1, 'pronto', 'a.mp4', 'k', 1) RETURNING id", [other]);
    ids.task = await one("INSERT INTO tasks (title, project_id, kind) VALUES ('fora', $1, 'geral') RETURNING id", [other]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('chave de um projeto não alcança outro por id no envio', async () => {
    const tries = [
      ['POST', '/comentarios', 'tipo=guest', `id=${ids.guest}`, 'texto=oi'],
      ['POST', '/responsavel', 'tipo=guest', `id=${ids.guest}`, `user_id=${admin.id}`],
      ['POST', '/conteudo/em-massa/cortes', `ids=${ids.clip}`, 'acao=excluir'],
      ['POST', '/social/publicar', `clip_id=${ids.clip}`, 'platforms=instagram', 'confirmar=1'],
      ['POST', `/duplicatas/convidados/${ids.near}/${ids.guest}/juntar`, `manter=${ids.near}`],
      ['POST', '/tarefas', 'title=x', `guest_id=${ids.guest}`],
    ];
    for (const argv of tries) assert.equal((await call(argv, 'hss_um')).status, 404, argv.join(' '));
    assert.equal((await call(['GET', `/social/novo?corte=${ids.clip}`], 'hss_um')).status, 404);
    for (const path of ['/notificacoes/resumo', '/assistente/conversas']) assert.equal((await call(['GET', path], 'hss_um')).status, 403, path);
    assert.equal((await q('SELECT count(*)::int AS n FROM comments'))[0].n, 0);
  });

  it('chave limitada não recebe token de link público; a completa recebe', async () => {
    for (const argv of [['GET', `/convidados/${ids.guest}`], ['GET', `/convidados/${ids.guest}`, '--html']]) {
      assert.doesNotMatch((await call(argv, 'hss_ro')).text, /tokentokentoken1234567890/, argv.join(' '));
    }
    assert.match((await call(['GET', `/convidados/${ids.guest}`], 'hss_full')).text, /tokentokentoken1234567890/);
  });

  it('o que só existe na tela', async () => {
    for (const path of ['/notificacoes/push/inscrever', '/roteiros/links', `/gestao/projetos/${mine}/pessoas`]) {
      assert.equal((await call(['POST', path, 'x=1'], 'hss_full')).status, 403, path);
    }
  });

  it('chave errada repetida não derruba a chave certa', async () => {
    for (let i = 0; i < 25; i += 1) await call(['GET', '/convidados'], 'hss_errada');
    assert.equal((await call(['GET', '/convidados'], 'hss_errada')).status, 429);
    assert.equal((await call(['GET', '/convidados'], 'hss_full')).status, 200);
  });

  it('o cliente manda filtro no GET, nome do arquivo e tipo de áudio', () => {
    assert.equal(build(['GET', '/tarefas?x=1', 'q=ana b']).url, '/tarefas?x=1&q=ana+b');
    const file = build(['POST', '/anexos', '--file', __filename]);
    assert.equal(file.headers['x-filename'], 'api-limites.test.js');
  });
});
