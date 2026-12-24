const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./helpers');
const transcriber = require('../src/services/transcriber');
const ai = require('../src/services/ai');
const jobs = require('../src/services/jobs');
const trJob = require('../src/services/transcriptionJob');
const b2 = require('../src/services/b2');

// A transcrição dos vídeos na IA própria, com FFmpeg de verdade e o servidor dela simulado. A Groq é a reserva.
describe('transcrição dos vídeos na IA própria', () => {
  const URL_IA = 'https://ia.teste'; const KEY = 'ia_chave-de-teste-0123456789';
  const as = {}; let app; let tmp; let video; let mudo; let ep; let file;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch; const realPresign = b2.presignGet;
  let calls; let onOwn;
  const PRONTA = { id: 'tr_1', estado: 'pronta', progresso: 100, duracao_s: 6, resultado: { texto: 'Bom dia, pessoal. Hoje a aula é outra.', trechos: [{ inicio: 0.08, fim: 1.92, texto: 'Bom dia, pessoal.' }, { inicio: 2, fim: 5.5, texto: ' Hoje a aula é outra. ' }] }, erro: null };
  const normal = (c) => (c.method === 'POST' ? Response.json({ id: 'tr_1', estado: 'na_fila', progresso: 0 }, { status: 202 }) : c.path === '' ? Response.json({ transcricoes: [] }) : Response.json(PRONTA));
  const erro = (status, message, headers) => Response.json({ error: { message, code: status } }, { status, headers });
  const run = (v = video, opts = {}) => transcriber.transcribeVideo(v, fs.mkdtempSync(path.join(tmp, 'd-')), opts);

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const role of ['gestao', 'editor_video']) { await h.createUser({ name: role, email: `${role}@t.com`, role }); as[role] = h.client(app.base); await as[role].login(`${role}@t.com`); }
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-test-')); video = path.join(tmp, 'v.mp4'); mudo = path.join(tmp, 'mudo.mp4');
    const src = ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=6'];
    assert.equal(spawnSync('ffmpeg', [...src, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-pix_fmt', 'yuv420p', '-shortest', video]).status, 0);
    assert.equal(spawnSync('ffmpeg', [...src, '-pix_fmt', 'yuv420p', mudo]).status, 0);
    [ep] = await q("INSERT INTO episodes (number, title, status) VALUES (7, 'Conversa', 'em_edicao') RETURNING *");
    [file] = await q("INSERT INTO episode_files (episode_id, kind, filename, content_type, size_bytes, storage_key, status, version) VALUES ($1,'editado','v.mp4','video/mp4',10,'pp/v.mp4','pronto',1) RETURNING *", [ep.id]);
    b2.presignGet = async () => video;
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (!u.startsWith(`${URL_IA}/v1/transcricoes`)) return realFetch(url, opts);
      const c = { method: opts.method, path: u.slice(`${URL_IA}/v1/transcricoes`.length), auth: opts.headers.Authorization, idem: opts.headers['Idempotency-Key'], body: opts.body };
      calls.push(c); return onOwn(c);
    };
  });
  beforeEach(async () => {
    calls = []; onOwn = normal; h.groqCalls.length = 0; h.setGroqFail(false);
    h.config.ownAi = { url: URL_IA, key: KEY }; h.config.ownAiConfigured = true; h.config.groqConfigured = true;
    await q("DELETE FROM app_settings WHERE key = 'ia_rotas'"); await q('DELETE FROM ai_keys'); await q('DELETE FROM jobs'); await q('DELETE FROM episode_transcripts');
  });
  after(async () => {
    global.fetch = realFetch; b2.presignGet = realPresign; h.config.ownAi = { url: '', key: '' }; h.config.ownAiConfigured = false;
    fs.rmSync(tmp, { recursive: true, force: true }); await app.close(); await h.db.close();
  });

  it('manda só o áudio, num pedido com identificação, e devolve o texto com os tempos', async () => {
    const t = await run(video, { ref: 'episodio-1-arquivo-2' });
    assert.equal(t.text, 'Bom dia, pessoal. Hoje a aula é outra.'); assert.equal(t.by, 'propria'); assert.equal(t.duration_ms, 6000);
    assert.deepEqual(t.segments, [{ start_ms: 80, end_ms: 1920, text: 'Bom dia, pessoal.' }, { start_ms: 2000, end_ms: 5500, text: 'Hoje a aula é outra.' }]);
    const post = calls.find((c) => c.method === 'POST');
    assert.equal(post.body.subarray(0, 4).toString(), 'OggS', 'áudio em Ogg, não o vídeo'); assert.ok(post.body.length < fs.statSync(video).size);
    assert.match(post.path, /idioma=pt/); assert.match(post.path, /motor=whisper/, 'o motor padrão do servidor mistura inglês'); assert.match(post.path, /referencia=episodio-1-arquivo-2/); assert.match(post.idem, /^[0-9a-f]{64}$/); assert.equal(post.auth, `Bearer ${KEY}`);
    assert.equal(h.groqCalls.length, 0);
  });

  it('o trabalho caiu no meio: acha o pedido que já existe e não lê o vídeo de novo', async () => {
    onOwn = (c) => (c.path === '' ? Response.json({ transcricoes: [{ id: 'tr_9', referencia: 'x', estado: 'processando' }] }) : normal(c));
    assert.equal((await run('/arquivo/que/nao/existe.mp4', { ref: 'x' })).segments.length, 2);
    assert.ok(!calls.some((c) => c.method === 'POST')); assert.match(calls.at(-1).path, /^\/tr_9/);
  });

  it('fila cheia e reinício do servidor: repete sozinho', async () => {
    let n = 0; onOwn = (c) => { n += 1; return n === 1 ? erro(503, 'carregando') : n === 2 ? erro(429, 'fila cheia', { 'retry-after': '1' }) : normal(c); };
    assert.equal((await run()).by, 'propria'); assert.equal(h.groqCalls.length, 0);
  });

  it('se ela falhar, a Groq assume; a falha é apagada lá para poder repetir', async () => {
    onOwn = (c) => (c.method === 'GET' && c.path ? Response.json({ id: 'tr_1', estado: 'falhou', erro: { codigo: 'falha_no_motor', mensagem: 'falhou 3 vezes', pode_repetir: true } }) : normal(c));
    const t = await run(); assert.equal(t.by, 'groq'); assert.match(t.text, /texto transcrito de teste/);
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === '/tr_1'));
    h.setGroqFail(true);
    await assert.rejects(run(), (e) => /falhou 3 vezes/.test(e.message) && /Na reserva: Groq/.test(e.message) && e.retryable === true);
  });

  it('vídeo sem fala não vai para a reserva', async () => {
    onOwn = (c) => (c.method === 'GET' && c.path ? Response.json({ id: 'tr_1', estado: 'falhou', erro: { codigo: 'sem_fala' } }) : normal(c));
    await assert.rejects(run(), (e) => e.code === 'sem_fala' && e.retryable === false); assert.equal(h.groqCalls.length, 0);
  });

  it('o vídeo editado é transcrito e guardado com a versão, mesmo sem a chave da Groq', async () => {
    h.config.groqConfigured = false;
    assert.ok(await trJob.enqueueFor(file)); const done = await jobs.runNext();
    assert.equal(done.status, 'done', done.error); assert.equal(done.result.by, 'propria');
    const tr = await trJob.readyFor(ep.id, file.id); assert.equal(tr.segments.length, 2); assert.equal(Number(tr.duration_ms), 6000);
    assert.match(calls.find((c) => c.method === 'POST').path, new RegExp(`referencia=episodio-${ep.id}-arquivo-${file.id}`));
  });

  it('sem nenhuma das duas contas, a transcrição não entra na fila', async () => {
    h.config.groqConfigured = false; await ai.setProvider('propria', false);
    assert.equal(await transcriber.ready(), false); assert.equal(await trJob.enqueueFor(file), null);
  });

  it('Gestão > IA: a chave é testada antes de salvar, troca, desliga e nunca aparece', async () => {
    h.config.ownAi = { url: URL_IA, key: '' }; h.config.ownAiConfigured = false;
    const post = (p, d) => as.gestao.act(`/gestao/ia/provedor/propria${p}`, d, { from: '/gestao/ia' });
    const page = async () => (await as.gestao.get('/gestao/ia')).text;
    assert.match(await page(), /IA própria/); assert.match(await page(), /Cadastrar a chave da IA própria/); assert.equal(await transcriber.ready(), true, 'a Groq segura');
    await post('/chave', { chave: 'sk-ant-api03-chave-de-outra-conta-000' }); assert.match(await page(), /começa com/); assert.equal(calls.length, 0);
    onOwn = () => erro(401, 'Chave ausente ou inválida.'); await post('/chave', { chave: KEY });
    assert.match(await page(), /A IA própria recusou esta chave/); assert.equal((await q('SELECT 1 FROM ai_keys')).length, 0);
    onOwn = normal; await post('/chave', { chave: KEY });
    const t = await page(); assert.match(t, /Chave da IA própria salva\. A IA própria respondeu ao teste\./); assert.ok(!t.includes(KEY)); assert.match(t, /Faz a transcrição dos episódios/);
    assert.ok(!JSON.stringify(await q('SELECT * FROM ai_keys')).includes(KEY));
    assert.equal((await run()).by, 'propria'); assert.equal(calls.at(-1).auth, `Bearer ${KEY}`);
    await post('/testar', {}); assert.match(await page(), /A IA própria respondeu em/);
    await post('', { ativo: '0' }); assert.match(await page(), /IA própria desativada: a transcrição dos episódios passa para a Groq/); assert.equal((await run()).by, 'groq');
    await post('', { ativo: '1' }); await post('/chave/remover', {}); assert.match(await page(), /Chave da IA própria removida/); assert.equal((await run()).by, 'groq');
  });
});
