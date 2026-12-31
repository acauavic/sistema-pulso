const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const A = require('../src/services/commentAutomation');

describe('Automação: mensagem até a estreia do episódio', () => {
  const as = {}; let app; let next; let live; let clipNext; let clipLive;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch; const sent = [];
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + n * 86400_000));
  const comment = async (id, author, ref) => {
    const [m] = await q("INSERT INTO social_inbox (provider, event, network, account_id, post_ref, platform_post_id, comment_id, author_id, author_username, text, payload) VALUES ('outstand','comment.received','instagram','IG1',$3,$3,$1,$1,$2,'TAMIRIS','{}') RETURNING id", [id, author, ref]);
    await A.handle({ ref_id: m.id });
    return (await q('SELECT result FROM social_inbox WHERE id = $1', [m.id]))[0].result;
  };
  const publish = async (clip, ref, extra = {}) => {
    const r = await as.gestao.act(`/cortes/${clip.id}/publicar`, { title: 'T', description: 'L', platforms: ['instagram'], cta_on: '1', cta_instagram: 'Siga.', auto_on: '1', auto_palavra: 'TAMIRIS', auto_mensagem: A.DEFAULT_MESSAGE, auto_dias: '30', confirmar: '1', ...extra }, { from: `/cortes/${clip.id}` });
    assert.equal(r.status, 302, r.text);
    const [pub] = await q('SELECT * FROM episode_publications WHERE clip_id = $1 ORDER BY id DESC LIMIT 1', [clip.id]);
    await q("UPDATE episode_publications SET status = 'publicado', results = $2 WHERE id = $1", [pub.id, JSON.stringify([{ platform: 'instagram', ok: true, provider: 'outstand', ref, post_id: ref }])]);
    return (await q('SELECT * FROM social_rules WHERE publication_id = $1', [pub.id]))[0];
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['editor', 'editor_video']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    const [g] = await q("INSERT INTO guests (name, profile, status) VALUES ('Dra. Tamiris Mariano', 'medico', 'gravado') RETURNING id");
    [next] = await q("INSERT INTO episodes (number, title, status, guest_id, aired_on) VALUES (34, 'Vai sair', 'pronto_publicar', $1, $2) RETURNING *", [g.id, day(3)]);
    [live] = await q("INSERT INTO episodes (number, title, status, guest_id, youtube_url) VALUES (3, 'No ar', 'publicado', NULL, 'https://youtu.be/ep3') RETURNING *");
    h.b2Store.set('pp/a1.mp4', { body: Buffer.alloc(100), contentType: 'video/mp4' });
    const mk = async (id) => (await q("INSERT INTO episode_clips (title, post_title, caption, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms) VALUES ('Corte', 'Gancho', 'L', 'upload', 'pronto', $1, 'pp/a1.mp4', 100, 'video/mp4', 1080, 1920, 30000) RETURNING *", [id]))[0];
    clipNext = await mk(next.id); clipLive = await mk(live.id);
    Object.assign(h.config.outstand, { key: 'ost_teste', base: 'https://outstand.test', live: true }); h.config.outstandConfigured = true;
    require('../src/services/outstand').resetCache();
    await A.setLinks({ whatsapp_community: 'https://chat.whatsapp.com/abc', youtube_channel: 'https://youtube.com/@pulso' });
    global.fetch = async (url, opts = {}) => {
      const s = String(url); if (!s.startsWith('https://outstand.test')) return realFetch(url, opts);
      if (s.includes('/v1/social-accounts?')) return Response.json({ success: true, data: [{ id: 'IG1', network: 'instagram', username: 'podcastpulso', isActive: 1 }] });
      if (s.endsWith('/v1/conversations')) { sent.push(JSON.parse(opts.body).content); return Response.json({ success: true, conversation: { id: 'cv' }, message: { id: 'm', status: 'sent' } }, { status: 201 }); }
      return Response.json({ error: 'sem rota' }, { status: 404 });
    };
  });
  after(async () => { global.fetch = realFetch; h.config.outstand.live = false; await app.close(); await h.db.close(); });

  it('o dia da estreia em palavras, contado de quando a pessoa comenta', () => {
    const now = new Date('2026-12-27T15:00:00Z'); // domingo
    assert.equal(A.premiereText('2027-01-01', '09:00', now), 'nesta sexta, às 9h');
    assert.equal(A.premiereText('2026-12-28', '09:00', now), 'amanhã, às 9h');
    assert.equal(A.premiereText('2026-12-27', '18:30', now), 'hoje, às 18h30');
    assert.equal(A.premiereText('2027-01-08', '09:00', now), 'na sexta, 8 de janeiro, às 9h');
    assert.equal(A.premiereText('2027-01-09', '09:00', now), 'no sábado, 9 de janeiro, às 9h');
    assert.equal(A.premiereText(null), ''); assert.equal(A.premiereText('2026-12-20', '09:00', now), '');
    assert.equal(A.premiereState({ status: 'pronto_publicar', day: '2027-01-01', youtube_url: 'https://youtu.be/x' }, '09:00', new Date('2027-01-01T11:59:00Z')).aired, false, 'vídeo agendado ainda não abre');
    assert.equal(A.premiereState({ status: 'pronto_publicar', day: '2027-01-01' }, '09:00', new Date('2027-01-01T12:00:00Z')).aired, true);
    assert.equal(A.render('Sai {ESTREIA}.', { premiere: { text: 'amanhã, às 9h' } }), 'Sai amanhã, às 9h.');
    const semData = A.render(A.DEFAULT_BEFORE, { guest: { name: 'X' }, linkSet: { whatsapp_community: 'https://c' }, premiere: { text: '' } });
    assert.doesNotMatch(semData, /Vai ao ar/); assert.match(semData, /https:\/\/c/);
  });

  it('a tela sugere o texto só no corte de episódio que ainda não estreou', async () => {
    const a = (await as.gestao.get(`/cortes/${clipNext.id}`)).text;
    assert.match(a, /name="auto_antes"/); assert.match(a, /ainda não estreou: vai ao ar .*às 9h/); assert.match(a, /Mensagem depois da estreia/);
    assert.doesNotMatch((await as.gestao.get(`/cortes/${clipLive.id}`)).text, /name="auto_antes"/);
    const novo = (await as.gestao.get('/social/novo')).text;
    assert.match(novo, new RegExp(`data-premieres="\\{&#34;${next.id}&#34;`)); assert.doesNotMatch(novo, new RegExp(`&#34;${live.id}&#34;:`));
  });

  it('antes da estreia vai o texto novo; depois dela, a mesma automação manda o link', async () => {
    const rule = await publish(clipNext, 'p34'); assert.equal(rule.message_before, A.DEFAULT_BEFORE);
    assert.equal(await comment('c1', 'ana', 'p34'), 'Respondido no direct.');
    assert.match(sent[0], /Já anotei aqui o seu @/); assert.match(sent[0], /às 9h\./); assert.match(sent[0], /chat\.whatsapp\.com\/abc/); assert.doesNotMatch(sent[0], /youtube|youtu\.be/);
    await comment('c2', 'Ana', 'p34'); await comment('c3', 'beto', 'p34');
    assert.deepEqual((await A.waiting(next.id)).map((p) => p.author.toLowerCase()), ['ana', 'beto'], 'uma linha por pessoa');
    // regra criada antes desta versão, com a mensagem que entregaria o link
    await q('UPDATE social_rules SET message_before = NULL WHERE id = $1', [rule.id]);
    await comment('c4', 'caio', 'p34'); assert.match(sent.at(-1), /Já anotei/);
    assert.match((await as.gestao.get(`/social/automacoes/${rule.id}`)).text, /Mensagem até a estreia/);
    // texto escrito à mão sem {episodio}: vai como foi escrito
    await q("UPDATE social_rules SET message = 'Meu texto.' WHERE id = $1", [rule.id]);
    await comment('c5', 'duda', 'p34'); assert.equal(sent.at(-1), 'Meu texto.');
    await q('UPDATE social_rules SET message = $2, message_before = $3 WHERE id = $1', [rule.id, A.DEFAULT_MESSAGE, A.DEFAULT_BEFORE]);
    // foi ao ar
    await q("UPDATE episodes SET status = 'publicado', youtube_url = 'https://youtu.be/ep34' WHERE id = $1", [next.id]);
    await comment('c6', 'edu', 'p34'); assert.match(sent.at(-1), /https:\/\/youtu\.be\/ep34/);
    assert.ok(!(await A.waiting(next.id)).some((p) => p.author === 'edu'), 'quem recebeu o link não espera');
    const old = await publish(clipLive, 'p3'); assert.equal(old.message_before, null);
  });

  it('quem espera o link: aviso na estreia, texto pronto e marcar como enviado', async () => {
    const [ep] = await q('SELECT * FROM episodes WHERE id = $1', [next.id]);
    assert.equal(await A.onAired(ep), 4); await A.onAired(ep);
    const n = await q("SELECT title FROM notifications WHERE url = $1", [`/social/automacoes/espera/${ep.id}`]);
    assert.equal(n.length, 1, 'uma vez só'); assert.match(n[0].title, /4 pessoas esperam o link do EP\.034/);
    assert.match((await as.gestao.get('/social/automacoes')).text, new RegExp(`/social/automacoes/espera/${ep.id}`));
    const url = `/social/automacoes/espera/${ep.id}`; const page = (await as.gestao.get(url)).text;
    assert.match(page, /https:\/\/youtu\.be\/ep34/); assert.match(page, /ig\.me\/m\/beto/);
    await as.gestao.act(url, { author: 'ana', sent: '1' }, { from: url });
    assert.equal((await A.waiting(ep.id, { pending: true })).length, 3, 'os dois comentários da Ana saem juntos');
    await as.gestao.act(url, { author: 'ana', sent: '0' }, { from: url }); assert.equal((await A.waiting(ep.id, { pending: true })).length, 4);
    assert.equal((await as.editor.act(url, { author: 'ana', sent: '1' }, { from: '/' })).status, 403);
    assert.equal((await as.gestao.get('/social/automacoes/espera/99999')).status, 404);
  });
});
