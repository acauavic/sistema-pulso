// Publicar direto segue a FUNÇÃO da pessoa (Gestão > Equipe > Funções, caixa "Publicar direto e aprovar posts"), naquele
// projeto, em todo lugar onde um corte vira post: a página do corte, Publicar em massa, a Agenda da semana, o Novo post e o
// cancelar/reenviar da publicação. Antes, a página do corte e o Publicar em massa olhavam a regra fixa do "trabalha como"
// (só a gestão publicava direto), e a função editada não valia ali.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const P = require('../src/permissions');
const roles = require('../src/services/roles');

describe('publicar direto pela função', () => {
  let app; const as = {}; const ids = {}; let ep1; let ep2;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const tomorrow = () => new Date(Date.now() - 3 * 3600_000 + 86400_000).toISOString().slice(0, 10);
  const statusOf = async (clipId) => (await q('SELECT status FROM episode_publications WHERE clip_id = $1 ORDER BY id DESC LIMIT 1', [clipId]))[0]?.status;
  const post = (who, clipId, extra = {}) => as[who].act(`/cortes/${clipId}/publicar`, { title: 'Gancho do corte', description: 'Legenda.', platforms: ['tiktok'], ...extra }, { from: `/cortes/${clipId}` });

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    await h.db.query("UPDATE projects SET modules = modules || '{\"producao\": true, \"redes\": true}'::jsonb WHERE id = 2");
    await require('../src/services/projects').refresh(true);
    const gil = await h.createUser({ name: 'Gil Gestão', email: 'gil@t.com', role: 'gestao', projects: [1, 2] });
    const yas = await h.createUser({ name: 'Yas Produtora', email: 'yas@t.com', role: 'produtora', projects: [1, 2] });
    const lia = await h.createUser({ name: 'Lia Produtora', email: 'lia@t.com', role: 'produtora', projects: [1, 2] });
    await roles.refresh(true);
    // a produtora de fábrica com a caixa "Publicar direto e aprovar posts" marcada
    const pub = await roles.save(null, { name: 'Produtora que publica', base: 'produtora', perm: [...P.permsOfBase('produtora'), 'social.publish'] }, gil);
    // e o contrário: uma gestão sem a caixa
    const noPub = await roles.save(null, { name: 'Gestão sem publicar', base: 'gestao', perm: P.permsOfBase('gestao').filter((p) => p !== 'social.publish') }, gil);
    assert.ok(pub.ok && noPub.ok);
    await h.db.query('UPDATE users SET role_id = $1 WHERE id = $2', [pub.id, yas.id]); // a função padrão dela, nos dois projetos
    await h.db.query('UPDATE users SET role_id = $1 WHERE id = $2', [noPub.id, gil.id]);
    await h.db.query('UPDATE project_members SET role_id = $1 WHERE user_id = $2 AND project_id = 1', [pub.id, lia.id]); // só no Pulso
    for (const k of ['gil', 'yas', 'lia']) { as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }

    [ep1] = await q("INSERT INTO episodes (number, title, status, project_id) VALUES (7, 'Sono', 'publicado', 1) RETURNING *");
    [ep2] = await q("INSERT INTO episodes (number, title, status, project_id) VALUES (2, 'Cem dias', 'publicado', 2) RETURNING *");
    const mk = async (name, ep) => {
      const key = `pf/${name}.mp4`; h.b2Store.set(key, { body: Buffer.alloc(2000, 1), contentType: 'video/mp4' });
      const [c] = await q(`INSERT INTO episode_clips (title, post_title, caption, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms, project_id)
                           VALUES ($1, $1, 'Legenda.', 'upload', 'pronto', $2, $3, 2000, 'video/mp4', 1080, 1920, 30000, $4) RETURNING id`, [`Corte ${name}`, ep.id, key, ep.project_id]);
      ids[name] = c.id;
    };
    for (const n of ['a', 'b', 'c', 'e', 'f']) await mk(n, ep1); // Pulso
    for (const n of ['d', 'g', 'h']) await mk(n, ep2); // Projeto 100
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('a produtora com "Publicar direto" na função publica da página do corte, sem passar pela revisão', async () => {
    const page = (await as.yas.get(`/cortes/${ids.a}`)).text;
    assert.match(page, /Entendi que isto publica nas redes escolhidas/);
    assert.doesNotMatch(page, /Pedir publicação/);
    const r = await post('yas', ids.a, { confirmar: '1' });
    assert.equal(r.status, 302);
    assert.equal(await statusOf(ids.a), 'simulado', 'publicou direto (modo de teste), não foi para a revisão');
  });

  it('em Publicar em massa e na Agenda da semana ela também agenda direto', async () => {
    const form = { ids: [String(ids.b)], platforms: ['tiktok'], inicio: tomorrow(), de: '08:00', ate: '22:00', por_dia: '2', teste_por_dia: '0' };
    const prev = await as.yas.act('/conteudo/em-massa/publicar/previa', form, { from: '/conteudo?vista=cortes' });
    assert.equal(prev.status, 200, prev.text);
    assert.match(prev.text, /Entendi que isto agenda as publicações/);
    assert.doesNotMatch(prev.text, /para revisão/);
    const r = await as.yas.act('/conteudo/em-massa/publicar', { ids: [String(ids.b)], platforms: ['tiktok'], [`at_${ids.b}`]: `${tomorrow()}T10:00`, confirmar: '1' }, { from: '/conteudo?vista=cortes' });
    assert.equal(r.status, 302);
    assert.equal(await statusOf(ids.b), 'agendado');
    const week = (await as.yas.get('/conteudo/semana')).text;
    assert.match(week, /Entendi que isto agenda as publicações/);
    assert.doesNotMatch(week, /para revisão/);
  });

  it('e cancela o agendamento do corte (antes: "Só a gestão publica nas redes.")', async () => {
    const [p] = await q("SELECT id FROM episode_publications WHERE clip_id = $1 AND status = 'agendado'", [ids.b]);
    const r = await as.yas.act(`/episodios/${ep1.id}/publicacoes/${p.id}/cancelar`, {}, { from: `/cortes/${ids.b}` });
    assert.equal(r.status, 302, r.text.slice(0, 300));
    assert.equal(await statusOf(ids.b), undefined, 'o agendamento saiu');
  });

  it('o "trabalha como" Gestão não decide mais: a gestão sem a caixa manda o post para a revisão', async () => {
    const page = (await as.gil.get(`/cortes/${ids.c}`)).text;
    assert.match(page, /Pedir publicação/);
    const r = await post('gil', ids.c);
    assert.equal(r.status, 302);
    assert.equal(await statusOf(ids.c), 'revisao');
    const prev = await as.gil.act('/conteudo/em-massa/publicar/previa', { ids: [String(ids.e)], platforms: ['tiktok'], inicio: tomorrow(), de: '08:00', ate: '22:00', por_dia: '2', teste_por_dia: '0' }, { from: '/conteudo?vista=cortes' });
    assert.match(prev.text, /Enviar 1 para revisão/);
    await post('gil', ids.e, { confirmar: '1' });
    assert.equal(await statusOf(ids.e), 'revisao', 'mesmo confirmando, vai para a revisão');
  });

  it('função por projeto: publica direto onde a função dela tem a caixa e pede revisão no outro projeto', async () => {
    assert.match((await as.lia.get(`/cortes/${ids.f}`)).text, /Entendi que isto publica nas redes escolhidas/, 'Pulso: publica direto');
    assert.match((await as.lia.get(`/cortes/${ids.d}`)).text, /Pedir publicação/, 'Projeto 100: pede');
    await post('lia', ids.f, { confirmar: '1' });
    assert.equal(await statusOf(ids.f), 'simulado');
    await post('lia', ids.d, { confirmar: '1' });
    assert.equal(await statusOf(ids.d), 'revisao', 'confirmar não basta: no Projeto 100 a função dela não publica direto');
    // Novo post: a mesma regra, pelo projeto do corte
    await as.lia.act('/social/publicar', { tipo: 'video', clip_id: String(ids.h), title: 'Gancho', description: 'Legenda.', platforms: ['tiktok'], confirmar: '1' }, { from: '/social/novo' });
    assert.equal(await statusOf(ids.h), 'revisao');
  });

  it('de que projeto é a publicação: do corte, do episódio ou da imagem (a consulta falhava e tudo caía no Pulso)', async () => {
    const publishing = require('../src/services/publishing');
    assert.equal(await publishing.pubProject({ clip_id: ids.d }), 2);
    assert.equal(await publishing.pubProject({ clip_id: null, episode_id: ep2.id }), 2);
    const [cv] = await q(`INSERT INTO episode_covers (episode_id, kind, spec, storage_key, mime, width, height, size_bytes)
                          VALUES ($1, 'post_quote', '{}', 'pf/capa.jpg', 'image/jpeg', 1080, 1350, 10) RETURNING id`, [ep2.id]);
    assert.equal(await publishing.pubProject({ cover_ids: [cv.id] }), 2);
    const [onClip] = await q(`INSERT INTO episode_covers (clip_id, kind, spec, storage_key, mime, width, height, size_bytes)
                              VALUES ($1, 'reel_cover', '{}', 'pf/capa2.jpg', 'image/jpeg', 1080, 1920, 10) RETURNING id`, [ids.g]);
    assert.equal(await publishing.pubProject({ cover_id: onClip.id }), 2, 'capa do corte: o projeto do corte');
    // e a rede desligada no Projeto 100 fica de fora do que sai dele (antes valia a lista do Pulso)
    await require('../src/services/settings').setFor('redes_desligadas', 2, JSON.stringify(['tiktok']));
    assert.deepEqual(await require('../src/services/networkSwitch').offOf(1), [], 'no Pulso, nenhuma rede desligada');
    const [y] = await q("INSERT INTO episode_clips (title, source, status, episode_id, storage_key, size_bytes, content_type, duration_ms, project_id) VALUES ('Corte y', 'upload', 'pronto', $1, 'pf/y.mp4', 10, 'video/mp4', 30000, 2) RETURNING id", [ep2.id]);
    const [p] = await q(`INSERT INTO episode_publications (episode_id, clip_id, media, platforms, title, status, scheduled_at, provider)
                         VALUES ($1, $2, 'video', '{tiktok,youtube}', 'T', 'agendado', now() - interval '1 minute', 'uploadpost') RETURNING id`, [ep2.id, y.id]);
    const out = await publishing.dispatch(p.id);
    const tk = (out.results || []).find((r) => r.platform === 'tiktok');
    assert.ok(tk && tk.skipped, 'TikTok desligado no Projeto 100: ficou de fora');
    await require('../src/services/settings').setFor('redes_desligadas', 2, '[]');
  });

  it('lote com cortes dos dois projetos: vai todo para a revisão (ela não publica direto num deles)', async () => {
    const [x] = await q("INSERT INTO episode_clips (title, source, status, episode_id, storage_key, size_bytes, content_type, duration_ms, project_id) VALUES ('Corte x', 'upload', 'pronto', $1, 'pf/x.mp4', 10, 'video/mp4', 30000, 1) RETURNING id", [ep1.id]);
    const form = { ids: [String(x.id), String(ids.g)], platforms: ['tiktok'], inicio: tomorrow(), de: '08:00', ate: '22:00', por_dia: '2', teste_por_dia: '0' };
    const prev = await as.lia.act('/conteudo/em-massa/publicar/previa', form, { from: '/conteudo?vista=cortes' });
    assert.match(prev.text, /Enviar 2 para revisão/);
    const r = await as.lia.act('/conteudo/em-massa/publicar', { ids: [String(x.id), String(ids.g)], platforms: ['tiktok'], [`at_${x.id}`]: `${tomorrow()}T10:00`, [`at_${ids.g}`]: `${tomorrow()}T11:00`, confirmar: '1' }, { from: '/conteudo?vista=cortes' });
    assert.equal(r.status, 302);
    assert.equal(await statusOf(x.id), 'revisao');
    assert.equal(await statusOf(ids.g), 'revisao');
  });
});
