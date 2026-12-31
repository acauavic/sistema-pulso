const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const T = require('../src/services/transcript');

// A transcrição do episódio para ler, procurar, baixar e pedir quando falta.
describe('transcrição do episódio: ler e baixar', () => {
  const as = {}; let app; let ep; let v1; let v2;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const SEG = [{ start_ms: 0, end_ms: 1900, text: 'Perdoar é <a maior> vingança.' }, { start_ms: 2000, end_ms: 4000, text: ' Você já comeu? ' }, { start_ms: 3725000, end_ms: 3729000, text: 'Obrigado por sentar à mesa, foi uma conversa que fica com a gente por muito tempo e que eu vou levar para a vida.' }];
  const addFile = (version, status = 'pronto') => q("INSERT INTO episode_files (episode_id, kind, filename, content_type, size_bytes, storage_key, status, version) VALUES ($1,'editado','v.mp4','video/mp4',10,$3,$4,$2) RETURNING *", [ep.id, version, `pp/v${version}.mp4`, status]).then((r) => r[0]);
  const save = (fileId) => q('INSERT INTO episode_transcripts (episode_id, text, segments, duration_ms, source_file_id) VALUES ($1,$2,$3,3729000,$4)', [ep.id, SEG.map((s) => s.text).join(' '), JSON.stringify(SEG), fileId]);
  const url = (rest = '') => `/episodios/${ep.id}/transcricao${rest}`;
  const page = async (who = 'gestao', rest = '') => { const r = await as[who].get(url(rest)); return { r, t: r.text }; };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const role of ['gestao', 'editor_video', 'produtora']) { await h.createUser({ name: role, email: `${role}@t.com`, role }); as[role] = h.client(app.base); await as[role].login(`${role}@t.com`); }
  });
  before(async () => { // função sob medida: só vê os episódios
    const [r] = await q("INSERT INTO roles (name, base, perms) VALUES ('Leitor', 'editor_video', '{episodes.read}') RETURNING id");
    await h.createUser({ name: 'leitor', email: 'leitor@t.com', role: 'editor_video' }); await q("UPDATE users SET role_id = $1 WHERE email = 'leitor@t.com'", [r.id]);
    as.leitor = h.client(app.base); await as.leitor.login('leitor@t.com');
  });
  beforeEach(async () => {
    await q('DELETE FROM jobs'); await q('DELETE FROM episodes');
    [ep] = await q("INSERT INTO episodes (number, title, status) VALUES (34, 'Elaine Ourives', 'em_finalizacao') RETURNING *");
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('parágrafos: junta as falas seguidas e abre outro na pausa ou no fim da frase comprida', () => {
    const p = T.paragraphs(SEG); assert.equal(p.length, 2); assert.equal(p[0].text, 'Perdoar é <a maior> vingança. Você já comeu?'); assert.equal(p[1].start_ms, 3725000);
    const many = Array.from({ length: 60 }, (_, i) => ({ start_ms: i * 1000, end_ms: i * 1000 + 900, text: `Frase de número ${i} com algum tamanho.` }));
    const long = T.paragraphs(many); assert.ok(long.length > 3); assert.ok(long.every((x) => x.text.length < 800 && x.text.endsWith('.'))); assert.equal(long.map((x) => x.text).join(' '), many.map((s) => s.text).join(' '));
    assert.ok(T.paragraphs(many.map((s) => ({ ...s, text: 'sem ponto nenhum aqui no meio' }))).length > 1); assert.deepEqual(T.paragraphs(null), []);
  });

  it('legenda: até duas linhas de 42 letras, com tempo crescente e sem perder palavra', () => {
    const cues = T.srt(SEG).trim().split('\n\n').map((c) => c.split('\n'));
    assert.deepEqual(cues[0], ['1', '00:00:00,000 --> 00:00:01,900', 'Perdoar é <a maior> vingança.']); assert.match(cues[2][1], /^01:02:05,000 --> /); assert.match(cues.at(-1)[1], /--> 01:02:09,000$/);
    assert.ok(cues.every((c) => c.length <= 4 && c.slice(2).every((l) => l.length <= 42))); assert.deepEqual(cues.map((c) => c[0]), cues.map((_, i) => String(i + 1)));
    const times = cues.map((c) => c[1].split(' --> ')); times.forEach(([a, b], i) => { assert.ok(a < b); if (times[i + 1]) assert.ok(b <= times[i + 1][0]); });
    assert.equal(cues.flatMap((c) => c.slice(2)).join(' '), SEG.map((s) => s.text.trim()).join(' '));
    const cross = T.srt([{ start_ms: 0, end_ms: 5000, text: 'Um' }, { start_ms: 3000, end_ms: 6000, text: 'Dois' }]); assert.match(cross, /00:00:00,000 --> 00:00:03,000/);
  });

  it('a página mostra o texto com a minutagem, a busca e os formatos, para quem vê o episódio', async () => {
    v1 = await addFile(1); await save(v1.id);
    for (const who of ['gestao', 'editor_video', 'leitor']) {
      const { r, t } = await page(who); assert.equal(r.status, 200, who);
      assert.match(t, /EP\.034 · Elaine Ourives/); assert.match(t, /1:02:05/); assert.match(t, /Perdoar é &lt;a maior&gt; vingança/); assert.match(t, /data-list-filter="#transcricao"/);
      for (const f of ['texto', 'minutagem', 'srt']) assert.ok(t.includes(`/transcricao/baixar?formato=${f}`)); assert.doesNotMatch(t, /class="notice/);
    }
    const show = (await as.gestao.get(`/episodios/${ep.id}`)).text; assert.match(show, /Ver transcrição/); assert.match(show, /ver e baixar/);
  });

  it('baixa em texto, com a minutagem e em legenda', async () => {
    v1 = await addFile(1); await save(v1.id);
    const down = async (f) => { const r = await as.leitor.get(url(`/baixar?formato=${f}`)); assert.equal(r.status, 200); return { name: r.headers.get('content-disposition'), type: r.headers.get('content-type'), body: r.text }; };
    const txt = await down('texto'); assert.match(txt.name, /filename="ep-034-elaine-ourives-transcricao\.txt"/); assert.match(txt.type, /text\/plain/); assert.match(txt.body, /^EP\.034 · Elaine Ourives\r\n/); assert.match(txt.body, /vingança\. Você já comeu\?\r\n\r\nObrigado/); assert.doesNotMatch(txt.body, /\[/);
    const min = await down('minutagem'); assert.match(min.name, /com-minutagem\.txt/); assert.match(min.body, /\[0:00\] Perdoar/); assert.match(min.body, /\[1:02:05\] Obrigado/);
    const srt = await down('srt'); assert.match(srt.name, /legenda\.srt/); assert.match(srt.body, /^1\n00:00:00,000 --> /);
    assert.equal((await down('constructor')).name, txt.name, 'formato desconhecido vira o padrão');
  });

  it('versão nova sem transcrição: avisa de qual versão é o texto e deixa transcrever', async () => {
    v1 = await addFile(1); await save(v1.id); v2 = await addFile(2);
    assert.match((await page()).t, /Este texto é da versão 1\. A versão 2 do vídeo ainda não foi transcrita/);
    assert.doesNotMatch((await page('leitor')).t, /Transcrever a versão 2/);
    assert.equal((await as.leitor.act(url('/gerar'), {})).status, 403);
    assert.equal((await as.editor_video.act(url('/gerar'), {})).status, 302);
    const [job] = await q("SELECT ref_id, status FROM jobs WHERE kind = 'transcricao'"); assert.equal(job.ref_id, v2.id);
    const { t } = await page(); assert.match(t, /A versão 2 do vídeo está sendo transcrita/); assert.doesNotMatch(t, /transcricao\/gerar/);
    await as.gestao.act(url('/gerar'), {}); assert.equal((await q("SELECT 1 FROM jobs WHERE kind = 'transcricao'")).length, 1, 'não duplica');
  });

  it('sem transcrição: diz o que falta', async () => {
    assert.match((await page()).t, /Falta o vídeo/); assert.equal((await as.gestao.get(url('/baixar'))).status, 404);
    await as.gestao.act(url('/gerar'), {}); assert.match((await page()).t, /Envie o vídeo editado em Material/);
    await addFile(1); const { t } = await page(); assert.match(t, /Ainda sem transcrição/); assert.match(t, /Transcrever o vídeo/);
    assert.match((await as.gestao.get(`/episodios/${ep.id}`)).text, /Transcrever agora/);
    await as.gestao.act(url('/gerar'), {}); assert.match((await page()).t, /Transcrevendo/);
    assert.equal((await as.gestao.get('/episodios/999999/transcricao')).status, 404);
  });

  it('episódio de projeto de que a pessoa não participa: 404', async () => {
    v1 = await addFile(1); await save(v1.id);
    const [p] = await q("INSERT INTO projects (slug, name, sigla) VALUES ('outro-tr', 'Outro', 'OUT') RETURNING id"); await q('UPDATE episodes SET project_id = $2 WHERE id = $1', [ep.id, p.id]);
    assert.equal((await as.editor_video.get(url())).status, 404); assert.equal((await as.editor_video.get(url('/baixar'))).status, 404);
  });
});
