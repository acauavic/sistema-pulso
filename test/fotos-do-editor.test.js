const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const h = require('./helpers');
const E = require('../src/public/design/engine');
const M = require('../src/public/design/models');
const previews = require('../src/services/previews');
const { sanitizeSpec } = require('../src/services/specSanitizer');

// Foto "de câmera tirada em pé": os pixels vêm deitados (600×400, faixa vermelha à esquerda) e o EXIF diz para girar (6 = 90° horário).
// Em pé, ela tem 400×600 e o vermelho fica em cima.
function cameraPhoto(w = 600, hgt = 400) {
  const c = createCanvas(w, hgt); const g = c.getContext('2d');
  g.fillStyle = '#0000ff'; g.fillRect(0, 0, w, hgt); g.fillStyle = '#ff0000'; g.fillRect(0, 0, w / 4, hgt);
  const jpg = c.toBuffer('image/jpeg', 92);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), Buffer.from('4d4d002a00000008000101120003000000010006000000000000', 'hex')]);
  const app1 = Buffer.concat([Buffer.from([0xFF, 0xE1, (exif.length + 2) >> 8, (exif.length + 2) & 255]), exif]);
  return Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
}
const red = async (buf, at) => {
  const img = await loadImage(buf); const c = createCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const [x, y] = at(img); const d = g.getImageData(x, y, 1, 1).data;
  return { w: img.width, h: img.height, red: d[0] > 150 && d[2] < 100 };
};

describe('Fotografia no editor: em pé, girar a foto do modelo e sem esperar a IA', () => {
  it('a foto tirada em pé sai em pé (a biblioteca já gira; antes girava duas vezes e deitava)', async () => {
    const raw = cameraPhoto();
    assert.equal(previews.jpegOrientation(raw), 6);
    const out = await previews.shrink(raw, 2400, previews.jpegOrientation(raw), 92, 'jpeg');
    const top = await red(out, (i) => [i.width / 2 | 0, 12]);
    assert.deepEqual([top.w, top.h, top.red], [400, 600, true], 'em pé, com o vermelho em cima');
    const bottom = await red(out, (i) => [i.width / 2 | 0, i.height - 12]);
    assert.equal(bottom.red, false);
    const plain = await previews.shrink(createCanvas(600, 400).toBuffer('image/jpeg'), 300, 1, 80, 'jpeg'); // sem EXIF: só reduz
    assert.deepEqual([(await loadImage(plain)).width, (await loadImage(plain)).height], [300, 200]);
  });

  it('girar a foto do modelo: o motor desenha girado, o rosto acompanha e o limpador guarda o giro', () => {
    // foto 200×100: esquerda vermelha, direita azul
    const img = createCanvas(200, 100); const g = img.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 100, 100); g.fillStyle = '#0000ff'; g.fillRect(100, 0, 100, 100);
    const draw = (layer) => { const c = createCanvas(100, 200); E.render(c.getContext('2d'), { format: 'reel_cover', width: 100, height: 200, bg: { kind: 'solid', color: '#000000' }, scrims: [], layers: [{ id: 'foto', type: 'photo', ref: 'f1', x: 0, y: 0, w: 100, h: 200, img: { x: 0, y: 0, w: 100, h: 200 }, fade: 0, shape: 'rect', ...layer }] }, { f1: img }, { makeCanvas: (w, hh) => createCanvas(w, hh) }); return c.getContext('2d'); };
    const isRed = (ctx, x, y) => { const d = ctx.getImageData(x, y, 1, 1).data; return d[0] > 150 && d[2] < 100; };
    const r90 = draw({ rot: 90 }); // horário: o que estava à esquerda (vermelho) vai para cima
    assert.equal(isRed(r90, 50, 20), true); assert.equal(isRed(r90, 50, 180), false);
    const r270 = draw({ rot: 270 }); // anti-horário: o vermelho vai para baixo
    assert.equal(isRed(r270, 50, 180), true); assert.equal(isRed(r270, 50, 20), false);

    const info = { w: 200, h: 100, face: { x: 0.25, y: 0.5, h: 0.4 } }; // rosto na metade esquerda
    const t90 = M.turn(info, 90);
    assert.deepEqual([t90.w, t90.h], [100, 200]);
    assert.ok(Math.abs(t90.face.x - 0.5) < 1e-9 && Math.abs(t90.face.y - 0.25) < 1e-9, 'o rosto vai para cima');
    assert.ok(Math.abs(t90.face.h - 0.2) < 1e-9, 'o tamanho do rosto em px continua o mesmo');
    const t270 = M.turn(info, 270);
    assert.ok(Math.abs(t270.face.x - 0.5) < 1e-9 && Math.abs(t270.face.y - 0.75) < 1e-9);
    assert.deepEqual(M.turn(info, 0), info); assert.equal(M.turn(null, 90), null);
    const zones = (rot) => M.facesOf({ layers: [{ type: 'photo', ref: 'f1', x: 0, y: 0, w: 100, h: 200, img: { x: 0, y: 0, w: 100, h: 200 }, ...(rot ? { rot } : {}) }] }, () => info)[0];
    assert.ok(zones(90).y + zones(90).h / 2 < 100, 'a zona do rosto fica na parte de cima');
    assert.ok(zones(270).y + zones(270).h / 2 > 100);

    const spec = { format: 'reel_cover', width: 1080, height: 1920, bg: { kind: 'solid', color: '#0A0A0A' }, scrims: [], layers: [{ id: 'foto', type: 'photo', ref: 'f9', x: 0, y: 0, w: 1080, h: 1920, img: { x: 0, y: 0, w: 1080, h: 1920 }, rot: 270 }, { id: 'f2', type: 'photo', x: 0, y: 0, w: 10, h: 10, rot: 45 }] };
    const clean = sanitizeSpec(spec, { allowedRefs: new Set(['f9']) });
    assert.equal(clean.layers[0].rot, 270); assert.equal(clean.layers[1].rot, undefined, 'só 90, 180 e 270');
  });
});

describe('Fotografia no editor: o servidor devolve a foto na hora e os rostos depois', () => {
  let app; let ep; let cover; let photo; let gestao;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const config = require('../src/config');
  const realFetch = global.fetch; let geminiCalls = 0;
  const post = async (path, body = null) => {
    const r = await fetch(`${app.base}${path}`, { method: 'POST', headers: { cookie: gestao.cookie(), 'x-csrf-token': gestao.__token, accept: 'application/json', ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: body ? new URLSearchParams(body) : undefined, redirect: 'manual' });
    return { status: r.status, json: await r.json().catch(() => null) };
  };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    await h.createUser({ name: 'Gil', email: 'g@t.com', role: 'gestao' }); gestao = h.client(app.base); await gestao.login('g@t.com'); gestao.__token = await gestao.csrf('/episodios');
    [ep] = await q("INSERT INTO episodes (number, title, status) VALUES (31, 'Conversa', 'em_finalizacao') RETURNING *");
    [cover] = await q("INSERT INTO episode_covers (episode_id, kind, position, spec, storage_key, mime, width, height, size_bytes) VALUES ($1, 'post_quote', 0, $2, 'pp/capas/y.jpg', 'image/jpeg', 1080, 1350, 1000) RETURNING *",
      [ep.id, JSON.stringify({ format: 'post_4x5', width: 1080, height: 1350, bg: { kind: 'solid', color: '#0A0A0A' }, layers: [] })]);
    const jpg = cameraPhoto(1600, 1000); const key = `pp/episodios/${ep.id}/material/DSC0001.JPG`;
    h.b2Store.set(key, { body: jpg, contentType: 'image/jpeg' });
    [photo] = await q("INSERT INTO episode_files (episode_id, kind, filename, size_bytes, storage_key, status) VALUES ($1, 'foto', 'DSC0001.JPG', $2, $3, 'pronto') RETURNING *", [ep.id, jpg.length, key]);
    config.gemini.key = 'test-gemini'; config.geminiConfigured = true;
    global.fetch = async (url, opts = {}) => {
      if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, opts);
      geminiCalls += 1;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ quadros: [{ indice: 0, rostos: [{ x: 0.4, y: 0.2, w: 0.2, h: 0.3 }], caixas_de_texto: [], olhos_abertos: true, expressao: 'falando', nitidez: 8, luz: 8, texto_queimado: false, nota_thumbnail: 8, observacao: 'ok' }] }) }] } }], usageMetadata: { totalTokenCount: 5 } });
    };
  });
  after(async () => { global.fetch = realFetch; config.gemini.key = undefined; config.geminiConfigured = false; await app.close(); await h.db.close(); });

  it('escolher a fotografia: volta em pé, sem chamar a IA, com a imagem do editor e a miniatura já prontas no disco', async () => {
    const r = await post(`/capas/${cover.id}/foto`, { arquivo: photo.id });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(geminiCalls, 0, 'a foto não espera a leitura dos rostos');
    assert.deepEqual([r.json.frame.width, r.json.frame.height], [1000, 1600], 'em pé');
    assert.equal(r.json.frame.analysis.unchecked, true); assert.deepEqual(r.json.frame.analysis.rostos, []);
    const [f] = await q('SELECT * FROM episode_frames WHERE id = $1', [r.json.frame.id]);
    assert.equal(f.analysis.up, 2);
    const web = require('../src/services/webImage');
    for (const side of [1600, 320]) assert.ok(fs.statSync(web.fileFor(f.storage_key, '', side)).size > 0, `WebP de ${side} px pronto`);
    const again = await post(`/capas/${cover.id}/foto`, { arquivo: photo.id });
    assert.equal(again.json.reused, true); assert.equal(again.json.frame.ref, r.json.frame.ref);

    const small = await fetch(`${app.base}/quadros/${f.id}?w=320`, { headers: { cookie: gestao.cookie(), accept: 'image/webp,*/*' } });
    assert.equal(small.status, 200); assert.equal(small.headers.get('content-type'), 'image/webp');
    const thumb = await loadImage(Buffer.from(await small.arrayBuffer()));
    assert.deepEqual([thumb.width, thumb.height], [200, 320], 'miniatura leve para as listas');
  });

  it('os rostos chegam depois, por um pedido à parte, e ficam guardados (o segundo pedido não chama a IA de novo)', async () => {
    const [f] = await q("SELECT * FROM episode_frames WHERE (analysis->>'from_file')::int = $1", [photo.id]);
    const r = await post(`/quadros/${f.id}/rostos`);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.ok, true);
    assert.equal(r.json.analysis.rostos.length, 1); assert.equal(r.json.analysis.unchecked, false);
    assert.equal(geminiCalls, 1);
    const [now] = await q('SELECT analysis FROM episode_frames WHERE id = $1', [f.id]);
    assert.equal(now.analysis.unchecked, undefined); assert.equal(now.analysis.up, 2); assert.equal(now.analysis.from_file, photo.id);
    const again = await post(`/quadros/${f.id}/rostos`);
    assert.equal(again.json.ok, true); assert.equal(geminiCalls, 1, 'já conferido');
    assert.equal((await post('/quadros/999999/rostos')).status, 404);
  });

  it('cópia antiga da mesma fotografia (de antes da correção) não é reaproveitada: a foto entra de novo, em pé', async () => {
    const [f] = await q("SELECT id FROM episode_frames WHERE (analysis->>'from_file')::int = $1", [photo.id]);
    await q("UPDATE episode_frames SET analysis = analysis - 'up' WHERE id = $1", [f.id]);
    const r = await post(`/capas/${cover.id}/foto`, { arquivo: photo.id });
    assert.equal(r.json.reused, false); assert.notEqual(r.json.frame.id, f.id);
    assert.deepEqual([r.json.frame.width, r.json.frame.height], [1000, 1600]);
  });

  it('a página do editor mostra o botão de girar também na capa dos modelos e não pede todos os quadros grandes', async () => {
    const page = (await gestao.get(`/episodios/${ep.id}/capas/${cover.id}/editar`)).text;
    assert.match(page, /data-orient="rotL" title="Girar 90° para a esquerda"/); assert.doesNotMatch(page, /data-orient="rot[LR]" data-legacy-only/);
    const js = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'public', 'editor.js'), 'utf8');
    assert.doesNotMatch(js, /data\.frames\.forEach\(\(f\) => loadImage\(f\.ref\)\)/, 'sem baixar todos os quadros ao abrir');
    assert.match(js, /\?w=320/);
  });
});
