const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./helpers');
const trilha = require('../src/public/trilha');
const early = require('../src/services/earlyAudio');
const jobs = require('../src/services/jobs');
const trJob = require('../src/services/transcriptionJob');
const b2 = require('../src/services/b2');

// O áudio do vídeo editado vai na frente: o navegador tira a trilha do MP4 e a transcrição anda enquanto o vídeo sobe.
describe('trilha de som antes do vídeo', () => {
  let tmp; let app; let ep; let user; const as = {}; const cfg = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch; const realPresign = b2.presignGet; let failOwn; let sent; let read;
  const ff = (...a) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...a]); assert.equal(r.status, 0, String(r.stderr)); };
  const make = (name, audio, extra = []) => { const f = path.join(tmp, name); ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12,volume=0.5', ...audio, '-pix_fmt', 'yuv420p', '-shortest', ...extra, f); return f; };
  const AAC = ['-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-ar', '48000'];
  const blobOf = (f) => new Blob([fs.readFileSync(f)]);
  const extract = async (f, size) => { const t = await trilha.open(blobOf(f), size); const parts = []; for await (const p of t.parts) parts.push(Buffer.from(await p.arrayBuffer())); return { seconds: t.seconds, parts }; };
  const pcm = (f) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a', '-f', 's16le', '-'], { maxBuffer: 64e6 }); assert.equal(r.status, 0, String(r.stderr)); return r.stdout; };

  before(async () => {
    await h.resetDb(); app = await h.startServer(); tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trilha-'));
    Object.assign(cfg, { previewDir: h.config.previewDir, ownAi: h.config.ownAi }); h.config.previewDir = path.join(tmp, 'previas');
    for (const role of ['editor_video', 'produtora']) { const u = await h.createUser({ name: role, email: `${role}@t.com`, role }); if (role === 'editor_video') user = u; as[role] = h.client(app.base); await as[role].login(`${role}@t.com`); }
    make('v.mp4', AAC);
    global.fetch = async (url, opts = {}) => {
      if (!String(url).startsWith('https://ia.teste/')) return realFetch(url, opts);
      if (opts.method === 'POST') { sent.push(opts.body); return Response.json({ id: 'a', estado: 'na_fila' }, { status: 202 }); }
      if (opts.method === 'DELETE' || String(url).endsWith('/transcricoes')) return Response.json({ transcricoes: [] });
      if (failOwn) return Response.json({ id: 'a', estado: 'falhou', erro: { codigo: 'arquivo_ruim', mensagem: 'não abriu', pode_repetir: false } });
      return Response.json({ id: 'a', estado: 'pronta', duracao_s: 12, resultado: { texto: 'Fala de teste.', trechos: [{ inicio: 0, fim: 11, texto: 'Fala de teste.' }] } });
    };
    b2.presignGet = async () => { read += 1; return path.join(tmp, 'v.mp4'); };
  });
  beforeEach(async () => {
    failOwn = false; sent = []; read = 0; h.config.ownAi = { url: 'https://ia.teste', key: 'ia_x' }; h.config.ownAiConfigured = true; h.config.groqConfigured = false;
    await q('DELETE FROM jobs'); await q('DELETE FROM episodes');
    [ep] = await q("INSERT INTO episodes (number, title, status, editor_id) VALUES (3, 'Conversa', 'em_edicao', $1) RETURNING *", [user.id]);
  });
  after(async () => {
    global.fetch = realFetch; b2.presignGet = realPresign; Object.assign(h.config, cfg, { ownAiConfigured: false, groqConfigured: true });
    fs.rmSync(tmp, { recursive: true, force: true }); await app.close(); await h.db.close();
  });

  it('a trilha tirada no navegador é a mesma do vídeo, com o índice no começo ou no fim, em MP4 e MOV', async () => {
    for (const [name, extra] of [['fim.mp4', []], ['comeco.mp4', ['-movflags', '+faststart']], ['v.mov', []]]) {
      const f = make(name, AAC, extra); const { seconds, parts } = await extract(f, 60_000);
      assert.ok(parts.length > 1, 'sai em pedaços'); assert.ok(Math.abs(seconds - 12) < 0.1, `${name}: ${seconds}`);
      const out = path.join(tmp, `${name}.aac`); fs.writeFileSync(out, Buffer.concat(parts));
      const a = pcm(f); const b = pcm(out); // o .aac não guarda o corte inicial de 1024 amostras
      assert.ok(Math.abs(a.length - b.length) <= 1024 * 4 * 2, name); const skip = b.length - a.length >= 4096 ? 4096 : 0;
      assert.ok(a.subarray(200_000, 260_000).equals(b.subarray(200_000 + skip, 260_000 + skip)) || a.subarray(200_000, 260_000).equals(b.subarray(200_000, 260_000)), `${name}: mesmo som`);
    }
  });

  it('o que não é o caso comum dá erro na hora, e o servidor tira o áudio depois', async () => {
    const two = path.join(tmp, 'duas.mp4'); ff('-i', path.join(tmp, 'v.mp4'), '-map', '0:v', '-map', '0:a', '-map', '0:a', '-c', 'copy', two);
    const late = path.join(tmp, 'atraso.mp4'); ff('-i', path.join(tmp, 'v.mp4'), '-itsoffset', '1.5', '-i', path.join(tmp, 'v.mp4'), '-map', '0:v', '-map', '1:a', '-c', 'copy', late);
    for (const [f, why] of [[make('pcm.mov', ['-c:a', 'pcm_s16le']), /outro formato/], [make('frag.mp4', AAC, ['-movflags', 'frag_keyframe+empty_moov']), /fragmentado/], [two, /2 trilhas/], [late, /atrasado/]]) await assert.rejects(extract(f), why, f);
    await assert.rejects(trilha.open(new Blob(['isto não é um vídeo, é um texto qualquer'])), /trilha:/);
  });

  async function api(method, p, body, who = as.editor_video) {
    const raw = Buffer.isBuffer(body);
    const res = await realFetch(`${app.base}/episodios/${ep.id}/arquivos/${p}`, { method, body: raw ? body : JSON.stringify(body || {}), headers: { cookie: who.cookie(), accept: 'application/json', 'x-csrf-token': await who.csrf('/episodios'), 'content-type': raw ? 'application/octet-stream' : 'application/json' } });
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  const VIDEO = Buffer.alloc(3000, 7);
  const begin = async () => (await api('POST', 'iniciar', { kind: 'editado', nome: 'ep.mp4', tamanho: VIDEO.length, tipo: 'video/mp4' })).json.id;
  const finish = async (id) => { assert.equal((await api('PUT', `${id}/parte/1`, VIDEO)).status, 200); assert.equal((await api('POST', `${id}/concluir`)).status, 200); };
  const sendTrack = async (id) => {
    const { seconds, parts } = await extract(path.join(tmp, 'v.mp4'), 60_000);
    for (let i = 0; i < parts.length; i += 1) assert.equal((await api('PUT', `${id}/trilha/${i + 1}`, parts[i])).status, 200);
    assert.equal((await api('POST', `${id}/trilha`, { partes: parts.length, duracao_ms: seconds * 1000 })).status, 200);
  };
  const saved = () => q('SELECT * FROM episode_transcripts WHERE episode_id = $1', [ep.id]).then((r) => r[0]);
  const left = (id) => fs.existsSync(path.join(h.config.previewDir, '_trilhas', String(id)));

  it('o texto fica pronto durante o envio e só vira do episódio quando o vídeo chega; nada é lido do Backblaze', async () => {
    const id = await begin(); await sendTrack(id);
    const done = await jobs.runNext({ lane: 'pesada' }); assert.equal(done.status, 'done', done.error); assert.equal(done.result.early, true);
    assert.equal(sent[0].subarray(0, 4).toString(), 'OggS'); assert.equal(await saved(), undefined, 'o vídeo ainda não chegou'); assert.equal(left(id), false, 'o áudio não fica no disco');
    await finish(id);
    const t = await saved(); assert.equal(t.text, 'Fala de teste.'); assert.equal(t.source_file_id, id); assert.equal(read, 0);
    assert.equal((await q("SELECT 1 FROM jobs WHERE kind = 'transcricao'")).length, 1, 'não transcreve de novo');
    assert.equal((await q('SELECT early_transcript e FROM episode_files WHERE id = $1', [id]))[0].e, null);
    assert.equal((await q("SELECT 1 FROM episode_events WHERE message LIKE '%feita durante o envio%'")).length, 1);
  });

  it('o vídeo chega antes de a transcrição terminar: o mesmo trabalho guarda o texto', async () => {
    const id = await begin(); await sendTrack(id); await finish(id);
    assert.equal((await q("SELECT 1 FROM jobs WHERE kind = 'transcricao'")).length, 1);
    assert.match((await as.editor_video.get(`/episodios/${ep.id}`)).text, /Transcrição da versão 1:<\/span> <span class="mono">em andamento/);
    assert.equal((await jobs.runNext({ lane: 'pesada' })).status, 'done'); assert.equal((await saved()).source_file_id, id); assert.equal(read, 0);
  });

  it('o áudio que veio antes não serve: lê o vídeo, como sempre', async () => {
    let id = await begin(); await sendTrack(id); failOwn = true;
    assert.equal((await jobs.runNext({ lane: 'pesada' })).status, 'error'); assert.equal(left(id), false); failOwn = false;
    await finish(id); assert.equal((await jobs.runNext({ lane: 'pesada' })).status, 'done'); assert.equal(read, 1); assert.equal((await saved()).source_file_id, id);
    id = await begin(); await sendTrack(id); await q("UPDATE jobs SET payload = payload || '{\"duration_ms\": 600000}' WHERE ref_id = $1", [id]); await finish(id);
    const done = await jobs.runNext({ lane: 'pesada' }); assert.equal(done.status, 'done', done.error); assert.equal(done.result.early, undefined, 'áudio incompleto'); assert.equal(read, 2);
  });

  it('envio cancelado: nada é transcrito nem guardado', async () => {
    const id = await begin(); await sendTrack(id); assert.equal(left(id), true);
    assert.equal((await api('POST', `${id}/cancelar`)).status, 200); assert.equal(left(id), false);
    assert.equal((await jobs.runNext({ lane: 'pesada' })).result.skipped, 'o envio foi cancelado'); assert.equal(await saved(), undefined);
  });

  it('só quem edita manda a trilha, só do vídeo editado e só durante o envio; pedaço faltando é recusado', async () => {
    const id = await begin(); const some = Buffer.from('som');
    assert.ok([403, 404].includes((await api('PUT', `${id}/trilha/1`, some, as.produtora)).status));
    for (const n of ['0', '201', 'x', '1.5']) assert.equal((await api('PUT', `${id}/trilha/${n}`, some)).status, 400, n);
    await api('PUT', `${id}/trilha/1`, some); assert.equal((await api('POST', `${id}/trilha`, { partes: 2, duracao_ms: 1000 })).status, 400);
    await finish(id); assert.equal((await api('PUT', `${id}/trilha/2`, some)).status, 404); assert.equal((await api('POST', `${id}/trilha`, { partes: 1, duracao_ms: 1000 })).status, 404);
  });

  it('a limpeza tira só o que ficou para trás', async () => {
    await early.savePart(901, 1, Buffer.from('a')); await early.savePart(902, 1, Buffer.from('a'));
    const old = new Date(Date.now() - 3 * 24 * 3600_000); fs.utimesSync(path.join(h.config.previewDir, '_trilhas', '901'), old, old);
    await early.purge(); assert.equal(left(901), false); assert.equal(left(902), true);
  });
});
