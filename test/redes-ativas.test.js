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
    assert.match(page, />Desativada</);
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

  it('Zernio sem saldo: o motivo aparece (não "recusou sem dizer"), sem nova tentativa, e o post segurado deixa de ficar "processando"', () => {
    const E = require('../src/services/publishErrors');
    const msg = 'Your balance was $0. This X post waited 24 hours for funds and was not published. Add funds in Billing, then retry it.';
    const c = E.classify(msg, { tries: 1 });
    assert.equal(c.code, 'provedor_saldo'); assert.equal(c.terminal, true); assert.equal(c.retryAt, null);
    assert.match(E.sentence(c), /sem saldo.*Zernio, cada post no X é cobrado.*desative a rede em Integrações/);
    const zn = require('../src/services/zernio');
    const held = zn.normalizeResults({ status: 'publishing', platforms: [{ platform: 'twitter', status: 'pending', errorMessage: 'Your Zernio balance is $0, so this X post is waiting. It publishes automatically once you add funds in Billing.' }] });
    assert.deepEqual([held[0].platform, held[0].status, held[0].ok], ['x', 'failed', false]); assert.match(held[0].error, /balance is \$0/);
    const busy = zn.normalizeResults({ status: 'publishing', platforms: [{ platform: 'twitter', status: 'pending' }] });
    assert.equal(busy[0].status, 'processing', 'pendente sem motivo continua esperando');
    const board = require('../src/services/contentBoard');
    const pubs = [{ id: 1, status: 'parcial', project_id: 1, results: [{ platform: 'instagram', ok: true }, { platform: 'x', ok: false, code: 'provedor_saldo' }] }];
    assert.equal(board.failOf(pubs).platforms[0], 'x');
    assert.equal(board.failOf(pubs, (p, net) => net === 'x'), null, 'rede desativada não é falha a resolver');
  });

  it('agendado antes de desligar a rede: na hora de sair, ela fica de fora, sem falha e sem nova tentativa', async () => {
    const publishing = require('../src/services/publishing');
    assert.ok((await sw.offOf(1)).includes('x'), 'o X segue desligado no Pulso');
    const [pub] = await q(`INSERT INTO episode_publications (episode_id, clip_id, media, platforms, title, status, scheduled_at, provider) VALUES ($1, $2, 'video', '{instagram,x}', 'O gancho', 'agendado', now() - interval '1 minute', 'uploadpost') RETURNING *`, [ep.id, clip.id]);
    const out = await publishing.dispatch(pub.id);
    const x = out.results.find((r) => r.platform === 'x');
    assert.deepEqual([x.skipped, x.code, x.ok, x.retry_at], [true, 'desativada', false, null]);
    assert.match(x.hint, /Rede desativada em Integrações > Contas das redes/);
    assert.ok(out.results.find((r) => r.platform === 'instagram').ok, 'o Instagram sai');
    assert.equal(out.retry_at, null);
    const page = (await gestao.get(`/social/publicacoes/${pub.id}`)).text;
    assert.match(page, />Desativada</);
  });
});

