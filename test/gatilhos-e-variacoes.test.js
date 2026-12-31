const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const A = require('../src/services/commentAutomation');
const aiText = require('../src/services/aiText');
const ai = require('../src/services/ai');

describe('Automação: vários gatilhos, o que fazer e variações da resposta', () => {
  const as = {}; let app; let ep; let clips; let opcoes = []; const asked = [];
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch; const realJson = ai.generateJson; const realOff = ai.whyOff; const dms = []; const replies = [];
  const comment = async (id, text, ref) => {
    const [m] = await q("INSERT INTO social_inbox (provider, event, network, account_id, post_ref, platform_post_id, comment_id, author_id, author_username, text, payload) VALUES ('outstand','comment.received','instagram','IG1',$3,$3,$1,$1,$1,$2,'{}') RETURNING id", [id, text, ref]);
    await A.handle({ ref_id: m.id });
    return (await q('SELECT result FROM social_inbox WHERE id = $1', [m.id]))[0].result;
  };
  const rule = async (clip) => (await q('SELECT r.*, p.id AS pub, p.options FROM social_rules r JOIN episode_publications p ON p.id = r.publication_id WHERE p.clip_id = $1 ORDER BY r.id DESC LIMIT 1', [clip.id]))[0];
  const onAir = (r, ref) => q("UPDATE episode_publications SET status = 'publicado', results = $2 WHERE id = $1", [r.pub, JSON.stringify([{ platform: 'instagram', ok: true, provider: 'outstand', ref, post_id: ref }])]);
  const publish = (clip, extra) => as.gestao.act(`/cortes/${clip.id}/publicar`, { title: 'T', description: 'L', platforms: ['instagram'], cta_on: '1', cta_instagram: 'Siga o Pulso.', auto_on: '1', auto_palavra: 'ELAINNE', auto_mensagem: 'Aqui: {episodio}', auto_dias: '30', confirmar: '1', ...extra }, { from: `/cortes/${clip.id}` });

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['prod', 'produtora']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    const [g] = await q("INSERT INTO guests (name, profile, status) VALUES ('Elainne Rocha', 'medico', 'gravado') RETURNING id");
    [ep] = await q("INSERT INTO episodes (number, title, status, guest_id, youtube_url) VALUES (3, 'No ar', 'publicado', $1, 'https://youtu.be/ep3') RETURNING *", [g.id]);
    h.b2Store.set('pp/a1.mp4', { body: Buffer.alloc(100), contentType: 'video/mp4' });
    clips = [];
    for (let i = 0; i < 6; i += 1) clips.push((await q("INSERT INTO episode_clips (title, post_title, caption, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms) VALUES ($2, 'Gancho', 'L', 'upload', 'pronto', $1, 'pp/a1.mp4', 100, 'video/mp4', 1080, 1920, 30000) RETURNING *", [ep.id, `Corte ${i}`]))[0]);
    Object.assign(h.config.outstand, { key: 'ost_teste', base: 'https://outstand.test', live: true }); h.config.outstandConfigured = true;
    require('../src/services/outstand').resetCache();
    ai.whyOff = async () => null; ai.generateJson = async (o) => { asked.push(o); return { data: { opcoes } }; };
    global.fetch = async (url, opts = {}) => {
      const s = String(url); if (!s.startsWith('https://outstand.test')) return realFetch(url, opts);
      if (s.includes('/v1/social-accounts?')) return Response.json({ success: true, data: [{ id: 'IG1', network: 'instagram', username: 'podcastpulso', isActive: 1 }] });
      if (s.endsWith('/v1/conversations')) { dms.push(JSON.parse(opts.body).content); return Response.json({ success: true, conversation: { id: 'cv' }, message: { id: 'm', status: 'sent' } }, { status: 201 }); }
      if (/\/v1\/posts\/[^/]+\/replies$/.test(s)) { replies.push(JSON.parse(opts.body).content); return Response.json({ success: true, reply_id: 'r' }); }
      return Response.json({ error: 'sem rota' }, { status: 404 });
    };
  });
  beforeEach(() => { dms.length = 0; replies.length = 0; asked.length = 0; });
  after(async () => { global.fetch = realFetch; ai.generateJson = realJson; ai.whyOff = realOff; h.config.outstand.live = false; await app.close(); await h.db.close(); });

  it('limpa gatilhos e respostas; grafias parecidas do nome', () => {
    assert.deepEqual(A.cleanTriggers(' link, quero ver!, LINK ,x, episódio '), ['LINK', 'QUERO VER', 'EPISÓDIO']);
    assert.deepEqual(A.cleanReplies('Te mandei.\n\n te mandei. \nOlha o direct.'), ['Te mandei.', 'Olha o direct.']);
    assert.ok(A.spellings('ELAINNE').includes('ELAINE')); assert.ok(A.spellings('ANNA').includes('ANA')); assert.ok(A.spellings('Philippe').includes('FILIPE'));
    assert.deepEqual(A.spellings('GUTO'), []); assert.deepEqual(A.spellings('CECILIA'), []);
    assert.equal(A.readForm({ auto_on: '1', auto_acao: 'ambos' }).action, 'dm', 'sem texto, fica só o direct');
    assert.equal(A.readForm({ auto_on: '1', auto_resposta: 'Oi.' }).action, 'ambos', 'formulário antigo continua valendo');
  });

  it('página do corte: gatilhos somados e respostas alternadas, uma por comentário', async () => {
    const page = (await as.gestao.get(`/cortes/${clips[0].id}`)).text;
    for (const n of ['auto_gatilhos', 'auto_acao', 'auto_respostas']) assert.match(page, new RegExp(`name="${n}"`));
    assert.match(page, /grafias parecidas: ELAINE/);
    assert.equal((await publish(clips[0], { auto_gatilhos: 'link, quero ver', auto_acao: 'ambos', auto_respostas: 'Te mandei no direct.\nOlha o seu direct.\nJá está no direct.' })).status, 302);
    const r = await rule(clips[0]);
    assert.equal(r.keywords[0], 'ELAINNE'); for (const k of ['ELAINE', 'LINK', 'QUERO VER']) assert.ok(r.keywords.includes(k), k);
    assert.equal(r.action, 'ambos'); assert.equal(r.reply_texts.length, 3); assert.equal(r.reply_text, 'Te mandei no direct.');
    assert.match(r.options.ctas.instagram, /Comente ELAINNE/, 'a chamada pede só a palavra do post');
    await onAir(r, 'p1');
    assert.equal(await comment('a1', 'elaine', 'p1'), 'Respondido no direct.'); await comment('a2', 'eu quero ver isso', 'p1'); await comment('a3', 'manda o LINK', 'p1'); await comment('a4', 'Elainne', 'p1');
    assert.equal(await comment('a5', 'que legal', 'p1'), 'A palavra não bateu.');
    assert.equal(dms.length, 4);
    assert.deepEqual(replies, ['Te mandei no direct.', 'Olha o seu direct.', 'Já está no direct.', 'Te mandei no direct.']);
  });

  it('só responder o comentário: sem direct, e a chamada do post não promete direct', async () => {
    const bad = await publish(clips[1], { auto_acao: 'resposta', auto_respostas: '' }); assert.equal(bad.status, 302);
    assert.equal((await q('SELECT 1 FROM episode_publications WHERE clip_id = $1', [clips[1].id])).length, 0, 'sem resposta escrita não publica');
    await publish(clips[1], { auto_acao: 'resposta', auto_respostas: 'Boa, valeu por comentar.' });
    const r = await rule(clips[1]); assert.equal(r.action, 'resposta'); assert.equal(r.options.ctas.instagram, 'Siga o Pulso.');
    await onAir(r, 'p2'); assert.equal(await comment('b1', 'elainne', 'p2'), 'Respondido no comentário.');
    assert.equal(dms.length, 0); assert.deepEqual(replies, ['Boa, valeu por comentar.']);
    assert.match((await as.gestao.get(`/social/publicacoes/${r.pub}`)).text, /recebe uma resposta no comentário/);
  });

  it('em massa: o bloco inteiro aparece na agenda, vale o que está nela, e a semana guarda as escolhas', async () => {
    const ids = [clips[2].id, clips[3].id]; const full = { auto_on: '1', auto_palavra: '', auto_gatilhos: 'link', auto_acao: 'ambos', auto_respostas: 'Um.\nDois.', auto_mensagem: 'Aqui: {episodio}', auto_dias: '7' };
    const plan = await as.gestao.act('/conteudo/em-massa/publicar/previa', { ids, platforms: ['instagram'], inicio: '2027-01-04', de: '09:00', ate: '18:00', por_dia: '2', teste_por_dia: '0', ...full }, { from: '/conteudo?vista=cortes' });
    assert.equal(plan.status, 200, plan.text.slice(0, 300));
    assert.match(plan.text, /name="auto_gatilhos" value="LINK"/); assert.match(plan.text, /Um\.\nDois\./); assert.equal((plan.text.match(/name="auto_on"/g) || []).length, 1);
    const none = await as.gestao.act('/conteudo/em-massa/publicar/previa', { ids, platforms: ['instagram'], inicio: '2027-01-04', de: '09:00', ate: '18:00', por_dia: '2', teste_por_dia: '0' }, { from: '/conteudo?vista=cortes' });
    assert.match(none.text, /name="auto_gatilhos"/, 'dá para ligar já na agenda');
    await as.gestao.act('/conteudo/em-massa/publicar', { ids, platforms: ['instagram'], [`at_${ids[0]}`]: '2027-01-04T09:00', [`at_${ids[1]}`]: '2027-01-04T18:00', confirmar: '1', ...full }, { from: '/conteudo?vista=cortes' });
    for (const c of [clips[2], clips[3]]) { const r = await rule(c); assert.ok(r.keywords.includes('ELAINE') && r.keywords.includes('LINK')); assert.deepEqual(r.reply_texts, ['Um.', 'Dois.']); assert.equal(r.action, 'ambos'); }
    await as.gestao.act('/conteudo/semana/ajustes', { platforms: ['instagram'], por_dia: '2', de: '09:00', ate: '18:00', teste_por_dia: '0', ...full }, { from: '/conteudo/semana' });
    const week = (await as.gestao.get('/conteudo/semana')).text;
    assert.equal((week.match(/name="auto_gatilhos" value="LINK"/g) || []).length, 2, 'na janela das escolhas e na agenda'); assert.match(week, /value="ambos" selected/);
  });

  it('Social > Automações: várias respostas na mesma regra', async () => {
    await as.gestao.act('/social/automacoes', { name: 'Várias', trigger: 'comentario', platform: 'instagram', scope: 'recentes', keywords: 'pulso', action: 'ambos', message: 'Oi.', reply_text: 'A.\nB.' }, { from: '/social/automacoes' });
    const [r] = await q("SELECT * FROM social_rules WHERE name = 'Várias'"); assert.deepEqual(r.reply_texts, ['A.', 'B.']); assert.equal(r.reply_text, 'A.');
    assert.match((await as.gestao.get(`/social/automacoes/${r.id}`)).text, /A\.\nB\.<\/textarea>/);
  });

  it('IA sugere variações: descarta link, repetida, comprida e promessa que não existe', async () => {
    opcoes = ['Te mandei no direct.', 'Dá uma olhada no direct!!!', 'Veja https://x.com', 'x'.repeat(200), 'Mensagem no seu direct, confere lá.'];
    const r = await as.prod.act('/ia/respostas', { atual: 'Te mandei no direct.', acao: 'ambos', corte: String(clips[0].id) }, { from: '/' });
    const out = JSON.parse(r.text); assert.deepEqual(out.respostas, ['Dá uma olhada no direct!', 'Mensagem no seu direct, confere lá.']);
    assert.match(asked[0].parts[0].text, /Elainne Rocha/);
    opcoes = ['Valeu por comentar.', 'Te mandei no direct.']; assert.deepEqual((await aiText.replies({ direct: false })).respostas, ['Valeu por comentar.']);
    opcoes = []; assert.ok((await aiText.replies({})).error);
  });
});
