const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const sw = require('../src/services/networkSwitch');

describe('Redes ativas e desativadas (Integrações > Contas das redes)', () => {
  let app; let ep; let clip; let gestao;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    await h.createUser({ name: 'Gil', email: 'g@t.com', role: 'gestao' });
    gestao = h.client(app.base); await gestao.login('g@t.com');
    [ep] = await q("INSERT INTO episodes (number, title, status) VALUES (12, 'Conversa', 'publicado') RETURNING *");
    [clip] = await q("INSERT INTO episode_clips (title, post_title, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms) VALUES ('Corte 1', 'O gancho do corte', 'upload', 'pronto', $1, 'pp/c1.mp4', 10, 'video/mp4', 1080, 1920, 40000) RETURNING *", [ep.id]);
    // o provedor em uso nos testes (o único com chave) é o que publica; a conta do Threads caiu
    const pid = await require('../src/services/socialApi').activeId();
    await q("INSERT INTO social_account_status (provider, network, handle, status) VALUES ($1, 'threads', 'podcastpulso', 'sumiu'), ($1, 'instagram', 'podcastpulso', 'ok')", [pid]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('cada projeto guarda as redes dele; "em todos" só some o que está desligado em todos', async () => {
    assert.deepEqual(await sw.offOf(1), []);
    await sw.setActive(1, 'x', false); await sw.setActive(1, 'threads', false); await sw.setActive(2, 'x', false);
    assert.deepEqual((await sw.offOf(1)).sort(), ['threads', 'x']);
    assert.deepEqual(await sw.offOf(2), ['x']);
    assert.deepEqual(await sw.activeOf(1, ['instagram', 'x', 'threads', 'youtube']), ['instagram', 'youtube']);
    assert.deepEqual(await sw.offInAll([1, 2]), ['x'], 'threads segue ativo no Projeto 100');
    assert.equal((await sw.setActive(1, 'orkut', false)).error, 'Rede desconhecida.');
    await sw.setActive(2, 'x', true); assert.deepEqual(await sw.offOf(2), []);
    assert.match(sw.refusal(['x']), /^X está desativada em Integrações > Contas das redes\./);
  });

  it('o painel mostra o interruptor; desativar some com o aviso de conta caída e volta a aparecer ao ativar', async () => {
    let page = (await gestao.get('/integracoes')).text;
    assert.match(page, /aria-label="Threads ativa para publicar"/);
    assert.match(page, /DESATIVADA/);
    assert.doesNotMatch(page, /Threads \(@podcastpulso\) está desconectad/, 'rede desativada não é problema');
    const health = require('../src/services/socialHealth');
    assert.equal((await health.problems()).length, 0);
    const r = await gestao.act('/integracoes/redes/ativa', { projeto: '1', rede: 'threads', ativa: '1' }, { from: '/integracoes' });
    assert.equal(r.status, 302);
    assert.deepEqual(await sw.offOf(1), ['x']);
    page = (await gestao.get('/integracoes')).text;
    assert.match(page, /Threads ativada: volta a aparecer na hora de publicar\./);
    assert.match(page, /Threads \(@podcastpulso\) está desconectad/, 'ativa de novo, a queda volta a ser avisada');
    await gestao.act('/integracoes/redes/ativa', { projeto: '1', rede: 'threads', ativa: '0' }, { from: '/integracoes' });
    const [log] = await q("SELECT action FROM audit_log WHERE action LIKE 'integracao.rede_%' ORDER BY id DESC LIMIT 1");
    assert.equal(log.action, 'integracao.rede_desativada');
  });

  it('a janela de publicar do corte e a do Publicar em massa não oferecem a rede desativada', async () => {
    const page = (await gestao.get(`/cortes/${clip.id}`)).text;
    const nets = [...page.matchAll(/name="platforms" value="(\w+)"/g)].map((m) => m[1]);
    assert.ok(nets.includes('instagram') && nets.includes('tiktok'));
    assert.ok(!nets.includes('x') && !nets.includes('threads'), nets.join(','));
    await q("INSERT INTO episode_clips (title, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms) VALUES ('Corte 2', 'upload', 'pronto', $1, 'pp/c2.mp4', 10, 'video/mp4', 1080, 1920, 40000)", [ep.id]); // a janela em massa pede 2+ cortes
    const content = (await gestao.get('/conteudo?vista=cortes')).text;
    const bulk = [...content.matchAll(/name="platforms" value="(\w+)"/g)].map((m) => m[1]);
    assert.ok(bulk.length && !bulk.includes('x') && !bulk.includes('threads'), bulk.join(','));
  });

  it('o servidor recusa publicar na rede desativada; no Publicar em massa ela sai da lista do corte', async () => {
    const publishing = require('../src/services/publishing');
    await assert.rejects(publishing.create({ episodeId: ep.id, clipId: clip.id, platforms: ['instagram', 'x'], title: 'O gancho', description: 'Legenda' }), /X está desativada em Integrações > Contas das redes/);
    const bulk = require('../src/services/bulkPublish');
    const out = await bulk.eligible([clip.id], ['instagram', 'x']);
    assert.deepEqual(out.ok[0].nets, ['instagram']);
    const none = await bulk.eligible([clip.id], ['x', 'threads']);
    assert.equal(none.ok.length, 0); assert.match(none.skipped[0].why, /desativadas no projeto deste corte/);
  });
});
