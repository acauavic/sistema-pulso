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

  it('o que é do próprio projeto continua; o resto do caminho por id também é barrado', async () => {
    const comment = (type, id) => one("INSERT INTO comments (entity_type, entity_id, body, author_id) VALUES ($1, $2, 'c', $3) RETURNING id", [type, id, admin.id]);
    const far = await comment('guest', ids.guest);
    const attempt = await one("INSERT INTO outreach_attempts (subject_type, subject_id, channel) VALUES ('guest', $1, 'email') RETURNING id", [ids.guest]);
    const file = await one("INSERT INTO attachments (entity_type, entity_id, kind, filename, content_type, size_bytes, storage_key, uploaded_by) VALUES ('comment', $1, 'file', 'a.pdf', 'application/pdf', 1, 'k2', $2) RETURNING id", [far, admin.id]);
    const cover = await one("INSERT INTO episode_covers (clip_id, kind, position, spec, storage_key, mime, width, height, size_bytes) VALUES ($1, 'reel_cover', 0, '{}', 'k4', 'image/jpeg', 1, 1, 1) RETURNING id", [ids.clip]);
    for (const argv of [['GET', `/anexos/${file}`], ['POST', `/abordagens/${attempt}/excluir`], ['POST', `/comentarios/${far}/editar`, 'texto=x'],
      ['POST', '/reacoes', 'tipo=comment', `id=${far}`, 'emoji=x'], ['POST', '/conteudo/em-massa/publicar', `ids=${ids.clip}`, 'confirmar=1'],
      ['POST', '/social/publicar', `cover_ids=${cover}`], ['POST', '/social/publicar', `cover_ids=0x${cover.toString(16)}`],
      ['POST', '/Comentarios/', 'tipo=guest', `id=${ids.guest}`, 'texto=oi'], ['GET', `/Convidados/${ids.guest}/`]]) {
      assert.equal((await call(argv, 'hss_um')).status, 404, argv.join(' '));
    }
    const own = await call(['POST', '/comentarios', 'tipo=guest', `id=${ids.near}`, 'texto=oi'], 'hss_um');
    assert.equal(own.status, 200, own.text);
    assert.equal((await call(['POST', '/responsavel', 'tipo=guest', `id=${ids.near}`, `user_id=${admin.id}`], 'hss_um')).status, 200);
    assert.equal((await call(['POST', '/comentarios', 'tipo=guest', `id=${ids.guest}`, 'texto=oi'], 'hss_full')).status, 200);
    assert.equal((await call(['GET', '/Assistente/conversas'], 'hss_um')).status, 403);
    for (const path of ['/', '/lixeira']) assert.equal((await call(['GET', path], 'hss_um')).status, 200, path);
  });

  it('listas dentro de uma tela não trazem outro projeto', async () => {
    const far = await one("INSERT INTO episodes (title, project_id, status) VALUES ('SegredoDeFora', $1, 'gravado') RETURNING id", [other]);
    await q("INSERT INTO episode_clips (title, project_id, episode_id, status, filename, storage_key, size_bytes) VALUES ('SegredoDeFora', $1, $2, 'pronto', 'c.mp4', 'k5', 1)", [other, far]);
    const request = await one("INSERT INTO content_requests (title, project_id, kind) VALUES ('pedido', $1, 'post') RETURNING id", [mine]);
    const own = await one("INSERT INTO episode_clips (title, project_id, status, filename, storage_key, size_bytes) VALUES ('meu', $1, 'pronto', 'b.mp4', 'k3', 1) RETURNING id", [mine]);
    const sponsor = await one("INSERT INTO sponsors (company, project_id) VALUES ('Empresa', $1) RETURNING id", [mine]);
    for (const path of [`/cortes/${own}`, `/patrocinadores/${sponsor}`, '/social/novo', `/conteudo/pedidos/${request}`]) {
      assert.match((await call(['GET', path], 'hss_full')).text, /SegredoDeFora/, `controle ${path}`);
      const r = await call(['GET', path], 'hss_um');
      assert.equal(r.status, 200, `${path} ${r.text.slice(0, 200)}`);
      assert.doesNotMatch(r.text, /SegredoDeFora|"title":"fora"/, path);
    }
  });

  it('edição incompleta não apaga o que está salvo', async () => {
    await q("UPDATE guests SET email = 'fica@x.com' WHERE id = $1", [ids.near]);
    const r = await call(['POST', `/convidados/${ids.near}`, 'name=Novo Nome'], 'hss_full');
    assert.equal(r.status, 422, r.text);
    assert.match(r.text, /email/);
    assert.equal((await q('SELECT email FROM guests WHERE id = $1', [ids.near]))[0].email, 'fica@x.com');
  });

  it('o cliente envia em partes e baixa pelo endereço assinado, sem levar a chave', async () => {
    const seen = [];
    const stub = require('http').createServer((req, res) => {
      let size = 0;
      req.on('data', (c) => { size += c.length; });
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, auth: Boolean(req.headers.authorization), size });
        if (req.url === '/arquivo') return res.end('conteudo');
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(req.url === '/cortes/iniciar' ? { ok: true, id: 7, partSize: 4, totalParts: 3 }
          : req.url === '/baixar' ? { ok: true, location: `http://127.0.0.1:${stub.address().port}/arquivo` } : { ok: true }));
      });
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const fs = require('fs'); const os = require('os'); const path = require('path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
    fs.writeFileSync(path.join(dir, 'v.mp4'), '0123456789');
    const run = (...argv) => require('util').promisify(require('child_process').execFile)(process.execPath,
      [path.join(__dirname, '../src/scripts/studio.js'), ...argv], { env: { ...process.env, HSS_API_KEY: 'hss_x', HSS_API_URL: `http://127.0.0.1:${stub.address().port}` } });
    await run('upload', '/cortes/iniciar', path.join(dir, 'v.mp4'));
    assert.deepEqual(seen.map((s) => `${s.method} ${s.url} ${s.method === 'PUT' ? s.size : ''}`.trim()),
      ['POST /cortes/iniciar', 'PUT /cortes/7/parte/1 4', 'PUT /cortes/7/parte/2 4', 'PUT /cortes/7/parte/3 2', 'POST /cortes/7/concluir']);
    await run('GET', '/baixar', '--out', path.join(dir, 'saida'));
    assert.equal(fs.readFileSync(path.join(dir, 'saida'), 'utf8'), 'conteudo');
    assert.equal(seen.at(-1).auth, false);
    fs.rmSync(dir, { recursive: true }); stub.close();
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

describe('auditoria da API', () => {
  let app; let admin;
  before(async () => { await h.resetDb(); app = await h.startServer(); admin = await h.createUser({ name: 'Bia Sá', email: 'bia@lim.com', role: 'superadmin' }); });
  after(async () => { await app.close(); await h.db.close(); });

  it('mostra as chamadas de todas as chaves e aponta o que foge do normal', async () => {
    const { rows: [k] } = await h.db.query("INSERT INTO api_keys (user_id, name, token_hash, revoked_at) VALUES ($1, 'velha', $2, now()) RETURNING id", [admin.id, hashKey('hss_velha')]);
    for (const key of ['hss_velha', 'hss_nada']) assert.equal((await fetch(`${app.base}/tarefas`, { headers: { authorization: `Bearer ${key}` } })).status, 401);
    await new Promise((r) => setTimeout(r, 200)); // o registro é gravado depois da resposta
    const monitor = require('../src/services/apiAudit');
    const titles = (await monitor.alerts()).map((a) => a.title).join(' | ');
    assert.match(titles, /fora de uso ainda sendo tentada: velha/);
    assert.match(titles, /Chave inexistente/);
    assert.equal((await monitor.hits({}, { limit: 10, offset: 0 })).length, 2);
    assert.equal((await monitor.hits({ key: k.id }, { limit: 10, offset: 0 })).length, 1);
    const browser = h.client(app.base); await browser.login(admin.email);
    const page = await browser.get('/gestao/api/auditoria');
    assert.equal(page.status, 200);
    assert.match(page.text, /velha/);
    assert.equal((await browser.get(`/gestao/api/auditoria?chave=${k.id}&tipo=recusas&ip=127.0.0.1`)).status, 200);
    // exclusão em massa: o caminho não diz, a auditoria geral diz
    await h.db.query("INSERT INTO audit_log (action, meta) VALUES ('clip.bulk_deleted', $1)", [{ chave_id: k.id, ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }]);
    assert.match((await monitor.alerts()).map((a) => a.title).join(' | '), /Muitas exclusões: velha/);
  });
});

describe('chave própria de cada pessoa', () => {
  let app; let admin; let ed;
  before(async () => { await h.resetDb(); app = await h.startServer(); admin = await h.createUser({ name: 'Ana', email: 'ana@k.com', role: 'superadmin' }); ed = await h.createUser({ name: 'Edu', email: 'edu@k.com', role: 'editor_video' }); });
  after(async () => { await app.close(); await h.db.close(); });

  it('cria a própria, não vê nem revoga a dos outros, e lê a documentação com ela', async () => {
    const { rows: [theirs] } = await h.db.query("INSERT INTO api_keys (user_id, name, token_hash) VALUES ($1, 'da-ana', 'x') RETURNING id", [admin.id]);
    const browser = h.client(app.base); await browser.login(ed.email);
    const page = await browser.get('/perfil/api');
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.text, /da-ana/);
    const made = await browser.act('/perfil/api', { name: 'minha', days: '90', mode: 'leitura', project_id: '1' });
    const key = /hss_[A-Za-z0-9_-]+/.exec(made.text)[0];
    assert.equal((await browser.get(`/perfil/api/${theirs.id}`)).status, 404);
    await browser.act(`/perfil/api/${theirs.id}/revogar`);
    assert.equal((await h.db.query('SELECT revoked_at FROM api_keys WHERE id = $1', [theirs.id])).rows[0].revoked_at, null);
    assert.equal((await browser.get('/gestao/api')).status, 403);
    assert.equal((await browser.get('/api/docs')).status, 200);
    await browser.act('/perfil/api', { name: 'eterna', days: 'sem', mode: 'leitura', project_id: '1' });
    await browser.act('/perfil/api', { name: 'vazia', days: '', mode: 'leitura', project_id: '1' });
    assert.deepEqual((await h.db.query("SELECT name, expires_at FROM api_keys WHERE name IN ('eterna', 'vazia')")).rows, [{ name: 'eterna', expires_at: null }]);
    for (const [path, expected] of [['/api/docs.md', /Para uma IA/], ['/api/docs/referencia.md', /Referência da API/]]) {
      const r = await fetch(app.base + path, { headers: { authorization: `Bearer ${key}` } });
      assert.equal(r.status, 200, path);
      assert.match(await r.text(), expected);
    }
  });
});
