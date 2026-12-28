const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { hashKey } = require('../src/services/apiKeys');
const { routes } = require('../src/services/apiAccess');
const { createApp } = require('../src/app');
const { build } = require('../src/scripts/studio');

describe('API do painel com chave', () => {
  let app; let admin; let editor; let pid;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const keyFor = (user, raw, expires = 'NULL') => q(`INSERT INTO api_keys (user_id, name, token_hash, expires_at) VALUES ($1, 't', $2, ${expires})`, [user.id, hashKey(raw)]);
  const call = async (argv, key = 'hss_admin') => {
    const { method, url, headers, body } = build(argv);
    const r = await fetch(app.base + url, { method, headers: { ...headers, authorization: `Bearer ${key}` }, body, redirect: 'manual' });
    const text = await r.text();
    return { status: r.status, text, json: /json/.test(r.headers.get('content-type')) ? JSON.parse(text) : null };
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    admin = await h.createUser({ name: 'Ana Lima', email: 'ana@api.com', role: 'superadmin' });
    editor = await h.createUser({ name: 'Edu Melo', email: 'edu@api.com', role: 'editor_video' });
    await keyFor(admin, 'hss_admin'); await keyFor(editor, 'hss_editor'); await keyFor(admin, 'hss_old', "now() - interval '1 day'");
    [{ id: pid }] = await q('SELECT project_id AS id FROM project_members WHERE user_id = $1 ORDER BY 1 LIMIT 1', [admin.id]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('chave errada ou vencida recebe 401; a chave vale como o dono, com as permissões dele', async () => {
    assert.equal((await call(['GET', '/convidados'], 'hss_nada')).status, 401);
    assert.equal((await call(['GET', '/convidados'], 'hss_old')).status, 401);
    assert.equal((await call(['GET', '/api/studio/eu'])).json.user.email, 'ana@api.com');
    assert.equal((await call(['GET', '/usuarios'], 'hss_editor')).status, 403);
    await q('UPDATE users SET active = false WHERE id = $1', [editor.id]);
    assert.equal((await call(['GET', '/'], 'hss_editor')).status, 401);
    assert.equal((await call(['GET', '/convidados', '--project', 'nao-existe'])).status, 400);
  });

  it('cria, lê, manda para a lixeira; o aviso da tela vem na resposta e a ação fica registrada', async () => {
    const bad = await call(['POST', '/convidados', 'name=', `project_id=${pid}`]);
    assert.equal(bad.json.ok, false, bad.text);
    const made = await call(['POST', '/convidados', 'name=Carla Api', 'instagram=@carla.api', 'profile=medico', `project_id=${pid}`]);
    assert.equal(made.json.ok, true, made.text);
    const [{ id }] = await q("SELECT id FROM guests WHERE name = 'Carla Api'");
    assert.match((await call(['GET', `/convidados/${id}`])).text, /Carla Api/);
    assert.match((await call(['GET', `/convidados/${id}`, '--html'])).text, /<form/);
    const gone = await call(['POST', `/convidados/${id}/excluir`]);
    assert.equal(gone.json.ok, true, gone.text);
    assert.ok((await q("SELECT 1 FROM audit_log WHERE meta->>'chave_api' = 't' AND user_id = $1", [admin.id])).length);
    assert.ok((await q("SELECT 1 FROM api_key_hits WHERE method = 'POST' AND status = 200")).length);
  });

  it('todas as telas sem parâmetro respondem sem erro, sem segredo na resposta', async () => {
    const all = routes(createApp()).filter((r) => r.startsWith('GET /') && !/[:*(]/.test(r));
    const broken = [];
    for (const route of all) {
      const path = route.slice(4);
      if (path === '/eventos') continue; // fica aberta (tempo real)
      const r = await call(['GET', path]);
      if (r.status >= 500 && r.status !== 503) broken.push(`${path} ${r.status}`);
      assert.doesNotMatch(r.text, /password_hash|test-secret|test-app-key|test-groq-key|fake-signature|test-upload-post-key|scrypt\$/, path);
    }
    assert.ok(all.length > 50, String(all.length));
    assert.deepEqual(broken, []);
  });

  it('a tela cria a chave com limites, mede o uso e revoga', async () => {
    const projects = (await q('SELECT project_id FROM project_members WHERE user_id = $1', [admin.id])).map((r) => ['project_id', String(r.project_id)]);
    const web = h.client(app.base); await web.login('ana@api.com');
    const send = async (path, fields) => fetch(app.base + path, { method: 'POST', redirect: 'manual', headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([['_csrf', await web.csrf('/')], ...fields]) });
    const create = async (name, mode, ...extra) => /value="(hss_[\w-]+)"/.exec(await (await send('/gestao/api', [['name', name], ['mode', mode], ['days', '30'], ...projects, ...extra])).text())[1];

    const read = await create('leitura', 'leitura');
    assert.equal((await call(['GET', '/convidados'], read)).status, 200);
    assert.equal((await call(['POST', '/convidados', 'name=Nao', `project_id=${pid}`], read)).status, 403);

    const scoped = await create('convidados', 'escolher', ['perm', 'guests.read']);
    assert.equal((await call(['GET', '/convidados'], scoped)).status, 200);
    assert.equal((await call(['GET', '/usuarios'], scoped)).status, 403);
    const viewer = await create('so ver videos', 'escolher', ['perm', 'episodes.read']); // a rota pede só ver; quem envia corte é quem edita
    assert.equal((await call(['POST', '/cortes/iniciar', 'nome=a.mp4', 'tamanho=10'], viewer)).status, 403);
    await q('INSERT INTO sponsors (company, project_id) VALUES ($1, $2)', ['Zeta Saude', pid]);
    assert.match((await call(['GET', '/busca?q=zeta'])).text, /Zeta Saude/);
    const found = await call(['GET', '/busca?q=zeta'], scoped);
    assert.equal(found.status, 200);
    assert.doesNotMatch(found.text, /Zeta Saude/);
    assert.equal((await call(['POST', '/convidados', 'name=Nao', `project_id=${pid}`], scoped)).status, 403);
    assert.equal((await call(['POST', '/assistente/mensagem', 'texto=oi'], scoped)).status, 403);
    for (const argv of [['GET', '/gestao/api'], ['GET', '/eventos'], ['POST', '/usuarios', 'name=X'], ['POST', '/gestao/funcoes', 'name=X']]) {
      assert.equal((await call(argv)).status, 403, argv.join(' '));
    }
    assert.equal((await q("SELECT count(*)::int AS n FROM guests WHERE name = 'Nao'"))[0].n, 0);

    const [row] = await q("SELECT id, token_hash FROM api_keys WHERE name = 'convidados'");
    assert.equal(row.token_hash, hashKey(scoped));
    assert.match((await web.get(`/gestao/api/${row.id}`)).text, /GET \/usuarios/);
    assert.match((await web.get('/gestao/api')).text, /convidados/);
    await send(`/gestao/api/${row.id}/revogar`, []);
    assert.equal((await call(['GET', '/convidados'], scoped)).status, 401);
    assert.equal((await q("SELECT count(*)::int AS n FROM audit_log WHERE action IN ('api.chave_criada', 'api.chave_revogada')"))[0].n, 4);
  });

  it('a sessão por cookie continua exigindo CSRF', async () => {
    const web = h.client(app.base); await web.login('ana@api.com');
    const r = await fetch(`${app.base}/convidados`, { method: 'POST', headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=x', redirect: 'manual' });
    assert.equal(r.status, 403);
  });
});
