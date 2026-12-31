// A revisão da entrega, a página do corte, o Novo post e a publicação mostram a peça no formato dela (não sempre como Reels em pé).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { db } = h;
const { shapeOf, images } = require('../src/services/postPreview');

let app; const as = {}; let ep; const clip = {}; const cover = {};
const get = async (who, url) => { const r = await as[who].get(url); return { status: r.status, html: r.text }; };
const mkClip = async (title, w, hh, extra = {}) => (await db.query(
  `INSERT INTO episode_clips (project_id, episode_id, request_id, title, post_title, status, storage_key, width, height, duration_ms) VALUES (1, $1, $2, $3, $3, 'pronto', $4, $5, $6, 45000) RETURNING id`,
  [extra.request ? null : ep, extra.request || null, title, `cortes/${title}.mp4`, w, hh])).rows[0].id;
const mkCover = async (kind, w, hh, extra = {}) => (await db.query(
  `INSERT INTO episode_covers (episode_id, clip_id, request_id, kind, group_key, position, label, spec, mime, size_bytes, storage_key, width, height) VALUES ($1, $2, $3, $4, $5, $6, 'Peça', '{}', 'image/jpeg', 1000, $7, $8, $9) RETURNING id`,
  [extra.clip || extra.request ? null : ep, extra.clip || null, extra.request || null, kind, extra.group || null, extra.position || 0, `capas/${kind}-${Math.round(w)}-${extra.position || 0}-${extra.clip || extra.request || 0}.jpg`, w, hh])).rows[0].id;
const mkRequest = async (kind) => (await db.query("INSERT INTO content_requests (project_id, kind, title, status) VALUES (1, $1, $2, 'revisao') RETURNING id", [kind, `Pedido ${kind}`])).rows[0].id;

before(async () => {
  await h.resetDb(); app = await h.startServer();
  await h.createUser({ name: 'Gestão', email: 'gestao@t.com', role: 'gestao' }); as.gestao = h.client(app.base); await as.gestao.login('gestao@t.com');
  ep = (await db.query("INSERT INTO episodes (project_id, number, title) VALUES (1, 7, 'Episódio sete') RETURNING id")).rows[0].id;
  clip.deitado = await mkClip('Longo', 1920, 1080); clip.empe = await mkClip('Reels', 1080, 1920); clip.quadrado = await mkClip('Feed', 1080, 1080);
  cover.alta = await mkCover('reel_cover', 1080, 1920, { clip: clip.deitado }); cover.larga = await mkCover('youtube_thumb', 1280, 720, { clip: clip.deitado });
  await db.query('UPDATE episode_clips SET cover_id = $2, cover_alt_id = $3 WHERE id = $1', [clip.deitado, cover.alta, cover.larga]);
});
after(async () => { await app.close(); await db.close(); });

describe('Prévia no formato da peça', () => {
  it('a moldura sai da proporção de verdade', () => {
    assert.deepEqual([[1080, 1920], [1080, 1350], [1080, 1440], [1080, 1080], [1920, 1080], [0, 0]].map(([w, x]) => shapeOf(w, x)), ['em-pe', 'retrato', 'retrato', 'quadrado', 'deitado', null]);
    const p = images([{ id: 1, width: 1080, height: 1350 }, { id: 2, width: 1080, height: 1350 }, { id: 3, width: 1080, height: 1080 }]);
    assert.equal(p.media, 'carrossel'); assert.deepEqual(p.uneven, [3], 'o Instagram corta pelo primeiro slide');
  });

  it('página do corte: deitado ocupa a largura, com a capa deitada', async () => {
    const { html } = await get('gestao', `/cortes/${clip.deitado}`);
    assert.match(html, /clip-media is-deitado/); assert.match(html, new RegExp(`video-poster is-deitado"[^>]*data-poster="/capas/${cover.larga}/`));
    assert.match((await get('gestao', `/cortes/${clip.empe}`)).html, /clip-media is-em-pe/);
    assert.match((await get('gestao', `/cortes/${clip.quadrado}`)).html, /clip-media is-quadrado/);
  });

  it('revisão da entrega: vídeo deitado e carrossel com os slides para passar', async () => {
    const v = await mkRequest('video'); await mkClip('Entrega', 1920, 1080, { request: v });
    assert.match((await get('gestao', `/conteudo/pedidos/${v}`)).html, /class="pv is-deitado"/);
    const c = await mkRequest('carrossel'); for (let i = 0; i < 3; i += 1) await mkCover('entrega', 1080, 1350, { request: c, position: i, group: `r${c}` });
    const { html } = await get('gestao', `/conteudo/pedidos/${c}`);
    assert.match(html, /class="pv is-retrato" data-pv-carousel/); assert.match(html, /1 de 3/); assert.equal((html.match(/data-pv-at=/g) || []).length, 3);
    assert.doesNotMatch(html, /delivery-grid/, 'na revisão, só a prévia'); assert.match(html, /previa\.js/);
    const s = await mkRequest('story'); await mkCover('entrega', 1080, 1920, { request: s });
    assert.match((await get('gestao', `/conteudo/pedidos/${s}`)).html, /class="pv is-em-pe"/);
  });

  it('Novo post: a prévia do escolhido vem no formato dele e respeita o projeto', async () => {
    const page = (await get('gestao', '/social/novo?tipo=video')).html;
    assert.match(page, /data-pick-preview/); assert.match(page, new RegExp(`class="is-deitado" src="/capas/${cover.alta}/`));
    const r = await get('gestao', `/social/previa?corte=${clip.deitado}&tipo=video`); assert.equal(r.status, 200); assert.match(r.html, /class="pv is-deitado"/); assert.doesNotMatch(r.html, /<html/);
    const ids = []; for (let i = 0; i < 2; i += 1) ids.push(await mkCover('carousel', 1080, 1350, { group: 'g1', position: i }));
    const g = await get('gestao', `/social/previa?capas=${ids.join(',')}&tipo=carrossel`); assert.match(g.html, /1 de 2/);
    assert.ok(g.html.indexOf(`/capas/${ids[0]}/`) < g.html.indexOf(`/capas/${ids[1]}/`), 'na ordem dos slides');
    assert.equal((await get('gestao', '/social/previa?corte=999999')).status, 404); assert.equal((await get('gestao', '/social/previa')).status, 404);
    const { rows: [p] } = await db.query("INSERT INTO projects (slug, name, sigla) VALUES ('fora', 'Fora', 'FORA') RETURNING id");
    await db.query('UPDATE episode_clips SET project_id = $2, episode_id = NULL WHERE id = $1', [clip.quadrado, p.id]);
    assert.equal((await get('gestao', `/social/previa?corte=${clip.quadrado}`)).status, 404, 'de outro projeto');
  });

  it('publicação: o vídeo e o carrossel aparecem antes de aprovar', async () => {
    const pub = async (media, f) => (await db.query("INSERT INTO episode_publications (episode_id, clip_id, cover_id, cover_ids, media, title, platforms, status, provider) VALUES ($1, $2, $3, $4, $5, 'Post', '{instagram}', 'revisao', 'outstand') RETURNING id", [ep, f.clip || null, f.cover || null, f.covers || [], media])).rows[0].id;
    const a = (await get('gestao', `/social/publicacoes/${await pub('video', { clip: clip.deitado })}`)).html;
    assert.match(a, /Como vai sair/); assert.match(a, /video-poster is-deitado/);
    const { rows } = await db.query("SELECT id FROM episode_covers WHERE kind = 'carousel' ORDER BY position");
    assert.match((await get('gestao', `/social/publicacoes/${await pub('carrossel', { covers: rows.map((x) => x.id) })}`)).html, /data-pv-carousel/);
    assert.match((await get('gestao', `/social/publicacoes/${await pub('video', {})}`)).html, /Onde saiu|Pedido/, 'vídeo apagado: a página abre sem prévia');
  });

  it('listas: a miniatura segue o formato', async () => {
    assert.match((await get('gestao', '/conteudo?vista=cortes')).html, /clip-card is-deitado/);
    assert.match((await get('gestao', '/conteudo')).html, /kthumb is-deitado/);
  });
});
