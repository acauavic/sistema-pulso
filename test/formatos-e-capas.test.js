const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const h = require('./helpers');
const vf = require('../src/services/videoFormats');
const catalog = require('../src/services/catalog');

// Imagem sintética com um "rosto" claro (quadro do vídeo ou capa feita fora).
function image(w, hgt, face = { x: 0.45, y: 0.2, w: 0.16, h: 0.3 }) {
  const c = createCanvas(w, hgt); const g = c.getContext('2d');
  g.fillStyle = '#23323a'; g.fillRect(0, 0, w, hgt);
  g.fillStyle = '#d9b49a'; g.beginPath(); g.ellipse((face.x + face.w / 2) * w, (face.y + face.h / 2) * hgt, (face.w * w) / 2, (face.h * hgt) / 2, 0, 0, Math.PI * 2); g.fill();
  return { buffer: c.toBuffer('image/jpeg', 88), face };
}

describe('Formato do vídeo, capa enviada à mão e regras por categoria', () => {
  let app; let ep; let gestao;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const send = async (path, buffer, type = 'image/jpeg') => {
    const csrf = await gestao.csrf('/');
    const res = await fetch(app.base + path, { method: 'POST', headers: { cookie: gestao.cookie(), 'x-csrf-token': csrf, 'content-type': type, accept: 'application/json' }, body: buffer });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const clip = async (title, w, hgt, extra = {}) => (await q(
    `INSERT INTO episode_clips (title, post_title, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms, cover_texts, cover_sheet, video_type)
     VALUES ($1, $2, 'upload', 'pronto', $3, $4, 1000, 'video/mp4', $5, $6, $7, $8, $9, $10) RETURNING *`,
    [title, extra.post || 'O imóvel que pode fechar sua clínica', ep.id, `pp/${title}.mp4`, w, hgt, extra.ms || 240000,
      JSON.stringify(['O imóvel que fecha clínicas', 'Reforma não salva imóvel errado']), JSON.stringify({ hook: 'O imóvel que pode fechar sua clínica', hl: 'fechar' }), extra.type || 'cortes']))[0];
  const frames = async (c, w, hgt) => {
    const b2 = require('../src/services/b2');
    for (let i = 0; i < 2; i += 1) {
      const f = image(w, hgt);
      const key = await b2.keyFor('cortes', c.id, 'quadros', `q${i}.jpg`);
      await b2.putObject(key, f.buffer, 'image/jpeg');
      await q('INSERT INTO episode_frames (episode_id, clip_id, at_ms, storage_key, width, height, analysis, score) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [ep.id, c.id, 10000 * (i + 1), key, w, hgt, JSON.stringify({ rostos: [f.face], caixas_de_texto: [] }), 9 - i]);
    }
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    await h.createUser({ name: 'Gil Gestão', email: 'g@t.com', role: 'gestao' });
    gestao = h.client(app.base); await gestao.login('g@t.com');
    const [g] = await q("INSERT INTO guests (name, profile, status, job_title) VALUES ('Ricardo Nascimento', 'empresario', 'gravado', 'Arquiteto de clínicas') RETURNING id");
    [ep] = await q("INSERT INTO episodes (number, title, status, guest_id) VALUES (18, 'Como escolher o imóvel certo', 'publicado', $1) RETURNING *", [g.id]);
  });
  after(async () => { await app.close(); await h.db.close(); });

  it('o formato sai da largura e da altura; sem medidas, sem formato e sem aviso', async () => {
    assert.equal(vf.formatOf(1080, 1920), 'vertical');
    assert.equal(vf.formatOf(1080, 1350), 'quadrado');
    assert.equal(vf.formatOf(1080, 1080), 'quadrado');
    assert.equal(vf.formatOf(1920, 1080), 'horizontal');
    assert.equal(vf.formatOf(null, null), null);
    await catalog.refresh(true);
    const old = { video_type: 'cortes', width: null, height: null };
    assert.equal(vf.accepts(old), true); assert.equal(vf.mismatch(old), null);
    assert.deepEqual(vf.sizesFor(old), ['vertical']);
    assert.deepEqual(vf.networksFor(old), ['tiktok', 'youtube', 'instagram'], 'sem regra: as redes de sempre');
    assert.deepEqual(vf.sizesFor({ video_type: 'cortes', width: 1920, height: 1080 }), ['horizontal'], 'sem regra: a capa segue o formato do vídeo');
  });

  it('a regra da categoria: formatos, capas e redes; fora do formato, o aviso', async () => {
    await catalog.setRules('trailer', { formats: ['horizontal', 'xyz'], sizes: ['vertical', 'horizontal'], networks: ['youtube', 'tiktok', 'instagram', 'nada'] });
    const wide = { video_type: 'trailer', width: 3840, height: 2160 };
    const tall = { video_type: 'trailer', width: 1080, height: 1920 };
    assert.deepEqual(vf.rulesOf('trailer').formats, ['horizontal'], 'o que não existe não entra');
    assert.deepEqual(vf.sizesFor(wide), ['horizontal', 'vertical'], 'a do formato do vídeo vem primeiro (é a principal)');
    assert.deepEqual(vf.sizesFor(tall), ['vertical', 'horizontal']);
    assert.equal(vf.accepts(wide), true); assert.equal(vf.accepts(tall), false);
    assert.match(vf.mismatch(tall), /Trailer do canal aceita Horizontal 16:9; este vídeo é Vertical 9:16\./);
    assert.deepEqual(vf.networksFor(wide), ['youtube', 'tiktok', 'instagram']);
    assert.deepEqual(vf.allowedOf(wide, ['x', 'threads', 'youtube']), ['youtube']);
    assert.match(vf.summary('trailer'), /^Horizontal 16:9 · capa em pé 9:16 e deitada 16:9 · YouTube, TikTok, Instagram$/);
    // pela tela da gestão
    const r = await gestao.act('/gestao/categorias/video/qa/regras', { formatos: ['vertical'], redes: ['instagram', 'tiktok'] }, { from: '/gestao/categorias' });
    assert.equal(r.status, 302);
    const page = (await gestao.get('/gestao/categorias')).text;
    assert.match(page, /VERTICAL 9:16 · CAPA DO FORMATO DO VÍDEO · INSTAGRAM, TIKTOK/);
    assert.match(page, /id="cat-regras-qa"/);
  });

  it('corte horizontal ganha capas 16:9 pelos modelos do YouTube; o vertical continua com as em pé', async () => {
    const clips = require('../src/services/clips');
    const wide = await clip('h1', 1920, 1080);
    await frames(wide, 1920, 1080);
    const made = await clips.buildCovers(wide.id);
    assert.ok(made.length >= 1, 'saiu capa');
    assert.ok(made.every((c) => c.kind === 'youtube_thumb' && c.width === 1280 && c.height === 720), 'todas 16:9');
    assert.ok(made.every((c) => /^YT-/.test(c.model)));
    const [now] = await q('SELECT cover_id, cover_alt_id FROM episode_clips WHERE id = $1', [wide.id]);
    assert.ok(made.some((c) => c.id === now.cover_id)); assert.equal(now.cover_alt_id, null);
    // as capas do episódio não ganham as 16:9 do corte
    const page = (await gestao.get(`/episodios/${ep.id}`)).text;
    for (const c of made) assert.doesNotMatch(page, new RegExp(`/capas/${c.id}/imagem`));

    const tall = await clip('v1', 1080, 1920, { ms: 45000 });
    await frames(tall, 1080, 1920);
    const made2 = await clips.buildCovers(tall.id);
    assert.ok(made2.length && made2.every((c) => c.kind === 'reel_cover' && c.height === 1920));
  });

  it('categoria que pede as duas capas: a principal é a do formato do vídeo e a outra fica ao lado', async () => {
    const clips = require('../src/services/clips');
    const c = await clip('h2', 1920, 1080, { type: 'trailer' });
    await frames(c, 1920, 1080);
    const made = await clips.buildCovers(c.id);
    const kinds = new Set(made.map((x) => x.kind));
    assert.ok(kinds.has('youtube_thumb') && kinds.has('reel_cover'));
    const [now] = await q('SELECT c.cover_id, c.cover_alt_id, a.kind AS main, b.kind AS alt FROM episode_clips c LEFT JOIN episode_covers a ON a.id = c.cover_id LEFT JOIN episode_covers b ON b.id = c.cover_alt_id WHERE c.id = $1', [c.id]);
    assert.deepEqual([now.main, now.alt], ['youtube_thumb', 'reel_cover']);
    const page = (await gestao.get(`/cortes/${c.id}`)).text;
    assert.match(page, /HORIZONTAL 16:9/);
    assert.match(page, /data-cover-group="horizontal"/); assert.match(page, /data-cover-group="vertical"/);
    assert.match(page, /\/cortes\/\d+\/capa\/enviar\?tamanho=vertical/);
    // Ajustar uma capa 16:9 do corte: continua 16:9, com os modelos do YouTube
    const pieces = require('../src/services/coverPieces');
    const [w] = await q('SELECT * FROM episode_covers WHERE id = $1', [now.cover_id]);
    const done = await pieces.adjustClip(w, { model: 'YT-B', fields: { pre: 'O imóvel', hl: 'errado', post: 'fecha' } });
    assert.ok(!done.error, String(done.error));
    assert.deepEqual([done.row.kind, done.row.model, done.row.width], ['youtube_thumb', 'YT-B', 1280]);
    const r = await gestao.act(`/cortes/${c.id}/capa`, { cover_id: String(made.find((x) => x.kind === 'reel_cover').id) }, { from: `/cortes/${c.id}` });
    assert.equal(r.status, 302);
    const [after] = await q('SELECT cover_id, cover_alt_id FROM episode_clips WHERE id = $1', [c.id]);
    assert.equal(after.cover_id, now.cover_id, 'escolher a em pé não troca a principal 16:9');
  });

  it('capa enviada à mão: nasce escolhida no tamanho dela; fora da proporção, recortada no centro', async () => {
    const c = await clip('v2', 1080, 1920, { ms: 45000 });
    const r = await send(`/cortes/${c.id}/capa/enviar?tamanho=vertical`, image(1080, 1920).buffer);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.back, `/cortes/${c.id}`);
    const [cv] = await q('SELECT ec.* FROM episode_covers ec JOIN episode_clips c ON c.cover_id = ec.id WHERE c.id = $1', [c.id]);
    assert.deepEqual([cv.kind, cv.width, cv.height, cv.approved, cv.auto, cv.spec.uploaded], ['reel_cover', 1080, 1920, true, false, true]);
    const img = await loadImage(Buffer.from(await (await require('../src/services/b2').getObject(cv.storage_key)).arrayBuffer()));
    assert.deepEqual([img.width, img.height], [1080, 1920]);

    const w = await send(`/cortes/${c.id}/capa/enviar?tamanho=horizontal`, image(1000, 1000).buffer); // quadrada para 16:9
    assert.equal(w.status, 200);
    const [alt] = await q('SELECT ec.* FROM episode_covers ec JOIN episode_clips c ON c.cover_alt_id = ec.id WHERE c.id = $1', [c.id]);
    assert.deepEqual([alt.kind, alt.width, alt.height], ['youtube_thumb', 1280, 720]);
    assert.match(alt.lint.warnings[0], /recortada no centro/);
    const [still] = await q('SELECT cover_id FROM episode_clips WHERE id = $1', [c.id]);
    assert.equal(still.cover_id, cv.id, 'a em pé continua a principal do vídeo vertical');
  });

  it('imagem pequena ou que não abre: erro em português e nada criado', async () => {
    const c = await clip('v3', 1080, 1920, { ms: 45000 });
    const small = await send(`/cortes/${c.id}/capa/enviar?tamanho=vertical`, image(300, 300).buffer);
    assert.equal(small.status, 400); assert.match(small.json.error, /muito pequena/);
    const junk = await send(`/cortes/${c.id}/capa/enviar?tamanho=vertical`, Buffer.from('nao é imagem'), 'application/octet-stream');
    assert.equal(junk.status, 400); assert.match(junk.json.error, /Não consegui abrir/);
    assert.equal((await q('SELECT count(*)::int n FROM episode_covers WHERE clip_id = $1', [c.id]))[0].n, 0);
  });

  it('capa enviada no episódio: thumbnail 1280×720 e Spotify 3000×3000, para aprovar como as outras', async () => {
    const r = await send(`/episodios/${ep.id}/capas/enviar?tipo=youtube_thumb`, image(1280, 720).buffer);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const [yt] = await q("SELECT * FROM episode_covers WHERE episode_id = $1 AND clip_id IS NULL AND kind = 'youtube_thumb' ORDER BY id DESC LIMIT 1", [ep.id]);
    assert.deepEqual([yt.width, yt.height, yt.approved, yt.spec.uploaded], [1280, 720, false, true]);
    const s = await send(`/episodios/${ep.id}/capas/enviar?tipo=spotify_cover`, image(1500, 1500).buffer);
    assert.equal(s.status, 200);
    const [sp] = await q("SELECT * FROM episode_covers WHERE episode_id = $1 AND kind = 'spotify_cover' ORDER BY id DESC LIMIT 1", [ep.id]);
    assert.deepEqual([sp.width, sp.height], [3000, 3000]); assert.ok(sp.size_bytes <= 500 * 1024);
    const page = (await gestao.get(`/episodios/${ep.id}?capas=youtube`)).text;
    assert.match(page, /Capa enviada/);
  });

  it('publicar o corte horizontal: YouTube como vídeo normal com a capa 16:9, Facebook como vídeo; as redes vêm da categoria', async () => {
    const ost = require('../src/services/outstand'); const zn = require('../src/services/zernio');
    const body = ost.buildPost({ id: 1, kind: 'clip', platforms: ['youtube', 'facebook', 'instagram'], title: 'T', description: 'D', videoUrl: 'https://x/v.mp4', coverUrl: 'https://x/reel.jpg', thumbnailUrl: 'https://x/wide.jpg', wide: true });
    assert.equal(body.youtube.isShort, undefined); assert.equal(body.youtube.thumbnailUrl, 'https://x/wide.jpg');
    assert.equal(body.facebook, undefined, 'sem Reel'); assert.equal(body.instagram.reelCoverUrl, 'https://x/reel.jpg');
    const short = ost.buildPost({ id: 2, kind: 'clip', platforms: ['youtube', 'facebook'], title: 'T', videoUrl: 'https://x/v.mp4', thumbnailUrl: 'https://x/wide.jpg' });
    assert.equal(short.youtube.isShort, true); assert.equal(short.youtube.thumbnailUrl, undefined); assert.deepEqual(short.facebook, { publishAsReel: true });
    const z = zn.buildPost({ id: 3, kind: 'clip', platforms: ['youtube', 'facebook'], title: 'T', videoUrl: 'https://x/v.mp4', thumbnailUrl: 'https://x/wide.jpg', wide: true });
    assert.equal(z.mediaItems[0].thumbnail, 'https://x/wide.jpg');
    assert.equal(z.platforms.find((p) => p.platform === 'facebook').platformSpecificData?.contentType, undefined);
    const L = require('../src/services/platformLimits');
    assert.equal(L.checkClipDuration(['youtube'], 600_000).issues.length, 1, 'Short passa de 3 min');
    assert.equal(L.checkClipDuration(['youtube'], 600_000, undefined, { wide: true }).issues.length, 0, 'horizontal vai como vídeo normal');

    const [c] = await q("SELECT * FROM episode_clips WHERE title = 'h2'");
    const page = (await gestao.get(`/cortes/${c.id}`)).text;
    const checked = [...page.matchAll(/name="platforms" value="(\w+)" checked/g)].map((m) => m[1]);
    assert.ok(checked.length && checked.every((p) => ['instagram', 'tiktok', 'youtube'].includes(p)), checked.join(','));
    const publishing = require('../src/services/publishing');
    const cv = await publishing.clipCovers({ coverId: c.cover_id, coverAltId: c.cover_alt_id });
    assert.ok(cv.reel && cv.wide, 'cada rede com a capa do tamanho dela');
  });

  it('publicar em massa: o corte sai só nas redes da categoria; sem nenhuma em comum, fica de fora com o motivo', async () => {
    const bulk = require('../src/services/bulkPublish');
    const [c] = await q("SELECT * FROM episode_clips WHERE title = 'h2'"); // trailer: youtube, tiktok, instagram
    const out = await bulk.eligible([c.id], ['x', 'youtube']);
    assert.deepEqual(out.ok[0].nets, ['youtube']);
    const none = await bulk.eligible([c.id], ['x', 'threads']);
    assert.equal(none.ok.length, 0); assert.match(none.skipped[0].why, /não sai em nenhuma das redes escolhidas/);
  });
});
