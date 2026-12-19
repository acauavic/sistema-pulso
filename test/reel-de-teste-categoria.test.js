const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const bulk = require('../src/services/bulkPublish');
const catalog = require('../src/services/catalog');
const vf = require('../src/services/videoFormats');

// Combinado com o dono em 14/12/2026: os Cortes de teste saem como Reel de teste no Instagram (aparecem primeiro só para quem não
// segue o perfil). A regra é da categoria (Gestão > Categorias > Regras) e vale onde se publica: a janela do corte, o Novo post, o
// Publicar em massa e a agenda da semana. A caixa vem marcada e dá para desmarcar; o "Reel de teste por dia" conta só os outros cortes.
describe('Reel de teste pela categoria do corte', () => {
  let app; let ep; let gestao; const ids = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const tomorrow = () => new Date(Date.now() - 3 * 3600_000 + 86400_000).toISOString().slice(0, 10);
  const mk = async (title, type) => {
    const key = `pp/${title.replace(/\W/g, '')}.mp4`; h.b2Store.set(key, { body: Buffer.alloc(2000, 1), contentType: 'video/mp4' });
    const [c] = await q(`INSERT INTO episode_clips (title, post_title, caption, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms, video_type)
      VALUES ($1, $2, 'Legenda.', 'upload', 'pronto', $3, $4, 2000, 'video/mp4', 1080, 1920, 30000, $5) RETURNING *`, [title, `Gancho ${title}`, ep.id, key, type]);
    return c.id;
  };
  const trialBox = (html, id) => new RegExp(`name="teste_${id}" value="1" checked`).test(html);

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao' });
    gestao = h.client(app.base); await gestao.login('g@t.com');
    [ep] = await q("INSERT INTO episodes (number, title, status) VALUES (25, 'Conversa com a convidada', 'publicado') RETURNING *");
    const made = await catalog.create('video', 'Cortes de teste');
    assert.equal(made.key, 't_cortes_de_teste');
    ids.test = await mk('TESTE VIRAL corte 1', 't_cortes_de_teste');
    ids.normal = await mk('Corte 2', 'cortes');
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('a regra da categoria: "Reel de teste no Instagram" se marca e se desmarca pela tela, e o resumo da linha diz', async () => {
    let r = await gestao.act('/gestao/categorias/video/t_cortes_de_teste/regras', { reel_teste: '1' }, { from: '/gestao/categorias' });
    assert.equal(r.status, 302);
    assert.equal(vf.rulesOf('t_cortes_de_teste').igTrial, true);
    assert.equal(vf.igTrial({ video_type: 't_cortes_de_teste' }), true);
    assert.equal(vf.igTrial({ video_type: 'cortes' }), false, 'as outras categorias continuam sem');
    let page = (await gestao.get('/gestao/categorias')).text;
    assert.match(page, /REEL DE TESTE NO INSTAGRAM/);
    assert.match(page, /name="reel_teste" value="1" checked/);
    r = await gestao.act('/gestao/categorias/video/t_cortes_de_teste/regras', {}, { from: '/gestao/categorias' });
    assert.equal(vf.rulesOf('t_cortes_de_teste').igTrial, false, 'desmarcada, sai a regra');
    page = (await gestao.get('/gestao/categorias')).text;
    assert.doesNotMatch(page, /REEL DE TESTE NO INSTAGRAM/);
    await catalog.setRules('t_cortes_de_teste', { igTrial: true });
    assert.equal(vf.rulesOf('t_cortes_de_teste').igTrial, true);
  });

  it('agenda: o corte de teste vai como Reel de teste mesmo com 0 por dia; o "por dia" vale para os outros cortes', () => {
    const opts = { start: '2030-01-10', from: 480, to: 1320, perDay: 4 };
    const none = bulk.plan([1, 2, 3, 4], { ...opts, trialPerDay: 0 }, new Date('2030-01-01T00:00:00Z'), { alwaysTrial: new Set([2]) });
    assert.deepEqual(none.filter((s) => s.trial).map((s) => s.clipId), [2]);
    const one = bulk.plan([1, 2, 3, 4], { ...opts, trialPerDay: 1 }, new Date('2030-01-01T00:00:00Z'), { alwaysTrial: new Set([2]) });
    assert.deepEqual(one.filter((s) => s.trial).map((s) => s.clipId), [2, 3], 'um dos outros três, no meio do dia');
    assert.equal(one.find((s) => s.clipId === 2).byCategory, true, 'a agenda sabe por que ele é de teste');
    const plain = bulk.plan([1, 2, 3, 4, 5], { start: '2030-01-10', from: 480, to: 1320, perDay: 2, trialPerDay: 1 }, new Date('2030-01-01T00:00:00Z'));
    assert.equal(plain.filter((s) => s.trial).length, 3, 'sem corte de teste, a conta de sempre (um por dia)');
  });

  it('publicar em massa e agenda da semana: o corte de teste já vem marcado como Reel de teste, e o outro não', async () => {
    const form = { ids: [String(ids.test), String(ids.normal)], platforms: ['instagram', 'tiktok'], inicio: tomorrow(), de: '08:00', ate: '22:00', por_dia: '2', teste_por_dia: '0', teste_modo: 'auto' };
    const prev = await gestao.act('/conteudo/em-massa/publicar/previa', form, { from: '/conteudo?vista=cortes' });
    assert.equal(prev.status, 200, prev.text);
    assert.ok(trialBox(prev.text, ids.test), 'corte de teste marcado');
    assert.ok(!trialBox(prev.text, ids.normal), 'corte comum como Reel normal');
    assert.match(prev.text, /<span class="mono">1<\/span> vai ao Instagram como Reel de teste/);
    assert.match(prev.text, /corte de teste/, 'a linha diz por que veio marcado');
    const week = (await gestao.get('/conteudo/semana')).text;
    assert.ok(trialBox(week, ids.test), 'na agenda da semana também');
    assert.ok(!trialBox(week, ids.normal));
    // desmarcado na agenda, sai como Reel normal (quem agenda decide)
    const at = (id) => prev.text.match(new RegExp(`name="at_${id}" value="([^"]+)"`))[1];
    const r = await gestao.act('/conteudo/em-massa/publicar', { ids: [String(ids.test)], platforms: ['instagram', 'tiktok'], [`at_${ids.test}`]: at(ids.test), teste_modo: 'auto', confirmar: '1' }, { from: '/conteudo?vista=cortes' });
    assert.equal(r.status, 302);
    const [pub] = await q('SELECT options FROM episode_publications WHERE clip_id = $1', [ids.test]);
    assert.equal(pub.options.instagram?.trial, undefined);
    await q('DELETE FROM episode_publications WHERE clip_id = $1', [ids.test]);
  });

  it('janela de publicar do corte e Novo post: o corte de teste abre com "Reel de teste" marcado', async () => {
    const page = (await gestao.get(`/cortes/${ids.test}`)).text;
    assert.match(page, /name="ig_trial" value="1" data-igp-trial-on checked/);
    assert.match(page, /data-igp-trial-note>Corte de teste: vem marcado pela regra da categoria/);
    const other = (await gestao.get(`/cortes/${ids.normal}`)).text;
    assert.match(other, /name="ig_trial" value="1" data-igp-trial-on>/, 'o corte comum abre desmarcado');
    const novo = (await gestao.get(`/social/novo?tipo=video&item=${ids.test}`)).text;
    assert.match(novo, new RegExp(`name="clip_id" value="${ids.test}"[^>]*data-trial="1"`));
    assert.doesNotMatch(novo, new RegExp(`name="clip_id" value="${ids.normal}"[^>]*data-trial="1"`));
  });

  it('trocar a categoria para Cortes de teste diz o que muda ao publicar', async () => {
    const r = await gestao.act(`/cortes/${ids.normal}/categoria`, { video_type: 't_cortes_de_teste' }, { from: `/cortes/${ids.normal}` });
    assert.equal(r.status, 302);
    const page = (await gestao.get(`/cortes/${ids.normal}`)).text;
    assert.match(page, /Categoria: Cortes de teste\..*Ao publicar, sai como Reel de teste no Instagram/);
    assert.match(page, /name="ig_trial" value="1" data-igp-trial-on checked/, 'e a janela de publicar já abre marcada');
  });
});
