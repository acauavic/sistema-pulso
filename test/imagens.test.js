const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const h = require('./helpers');
const images = require('../src/services/imageAssets');
const news = require('../src/services/news');
const blog = require('../src/services/blog');
const nd = require('../src/services/newsDesigns');
const lp = require('../src/services/linkPreview');
const ai = require('../src/services/ai');

// Foto para quem não tem: busca em banco com licença (Commons e Openverse) e imagem gerada por IA, na matéria do blog, na capa da
// notícia e no editor de capas; e a prévia de cada modelo com a própria notícia. Bancos e IA simulados.
describe('Imagens: busca com licença, geração por IA e prévia dos modelos', () => {
  const as = {}; let app; let item; let post; let rid; const realFetch = global.fetch; let pulso;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const pic = (w = 1600, ht = 1100, hue = 200) => { const c = createCanvas(w, ht); const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, w, ht); g.addColorStop(0, `hsl(${hue},60%,30%)`); g.addColorStop(1, `hsl(${hue + 90},60%,80%)`); x.fillStyle = g; x.fillRect(0, 0, w, ht); for (let i = 0; i < 60; i += 1) { x.fillStyle = `hsl(${i * 6},50%,50%)`; x.fillRect((i * 97) % w, (i * 53) % ht, 90, 70); } return c.toBuffer('image/jpeg'); };
  const calls = { commons: 0, openverse: 0, draw: [], brief: 0, downloads: [] }; let busy = 0; let onDraw; let ovDown = false; let blocked = null;
  const page = (n, license, extra = {}) => ({ pageid: n, index: n, title: `File:Foto ${n}.jpg`, imageinfo: [{ url: `https://upload.wikimedia.org/c/Foto_${n}.jpg`, thumburl: `https://thumb.wikimedia.org/c/thumb/Foto_${n}.jpg/500px-Foto_${n}.jpg?utm_source=x`, descriptionurl: `https://commons.wikimedia.org/wiki/File:Foto_${n}.jpg`, width: 2600, height: 1700, mime: 'image/jpeg',
    extmetadata: { License: { value: license }, Artist: { value: '<a href="//x">Ana &amp; Bia</a>' }, LicenseUrl: { value: 'http://creativecommons.org/licenses/by/4.0/' }, ObjectName: { value: `Monitor ${n}` } }, ...extra }] });
  const act = (who, path, data) => as[who].act(path, data, { from: '/', json: true });

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['editor', 'editor_video']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    pulso = (await q("SELECT id FROM projects WHERE slug = 'pulso'"))[0].id; await require('../src/services/projects').refresh(true);
    h.config.gemini.key = 'g-t'; h.config.geminiConfigured = true;
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith('https://commons.wikimedia.org/')) { calls.commons += 1; if (busy > 0) { busy -= 1; return Response.json({ error: { code: 'cirrussearch-too-busy-error' } }); }
        return Response.json({ query: { pages: [page(3, 'cc-by-sa-4.0'), page(1, 'cc-by-3.0-br'), page(2, 'cc0'), page(4, 'cc-by-nc-2.0'), page(5, 'cc-by-4.0', { width: 700, height: 400 }), page(6, 'cc-by-4.0', { mime: 'image/svg+xml' })] } }); }
      if (u.startsWith('https://api.openverse.org/')) { calls.openverse += 1; if (ovDown) return new Response('', { status: 429 });
        return Response.json({ results: [{ id: 'aa', title: 'Clinic', creator: 'NIH', license: 'by', license_version: '2.0', license_url: 'https://creativecommons.org/licenses/by/2.0/', foreign_landing_url: 'https://www.flickr.com/p/1', url: 'https://live.staticflickr.com/1.jpg', thumbnail: 'https://api.openverse.org/v1/images/aa/thumb/', width: 1600, height: 1094, source: 'flickr' },
          { id: 'bb', title: 'Same', creator: 'x', license: 'cc0', url: 'https://upload.wikimedia.org/c/Foto_2.jpg', thumbnail: 'https://api.openverse.org/v1/images/bb/thumb/', foreign_landing_url: 'https://commons.wikimedia.org/wiki/File:Foto_2.jpg', width: 2600, height: 1700, source: 'wikimedia' }] }); }
      if (u.startsWith('https://generativelanguage.googleapis.com/')) { const b = JSON.parse(opts.body);
        if (b.generationConfig.imageConfig) { calls.draw.push({ u, b }); return onDraw(calls.draw.length); }
        calls.brief += 1; return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ buscas: ['blood pressure monitor', 'clinic'], cena: 'Medidor de pressão sobre a mesa', descricao: 'Medidor de pressão' }) }] } }] }); }
      return realFetch(url, opts);
    };
    lp.setFetcher(async (u) => { calls.downloads.push(u); if (blocked && u.startsWith(blocked)) return { status: 403, headers: {}, body: Buffer.from('não') }; return { status: 200, headers: { 'content-type': 'image/jpeg' }, body: pic(), url: u }; });
    [item] = await q("INSERT INTO news_items (project_id, day, title, source, url, summary, kicker, status, model, version, gen_status) VALUES ($1, current_date, 'SUS oferece teste de HPV antes do câncer aparecer', 'Agência Brasil', 'https://x.gov.br/a', 'Resumo.', 'Saúde pública', 'aprovada', 'manchete', 'completa', 'pronto') RETURNING *", [pulso]);
    [{ id: rid }] = await q("INSERT INTO content_requests (kind, title, status, project_id) VALUES ('carrossel', 'Notícia', 'revisao', $1) RETURNING id", [pulso]);
    const store = require('../src/services/coverStore');
    const slides = nd.buildCarousel('manchete', { headline: 'Teste acha HPV antes do câncer', kicker: 'Saúde pública', source: 'Agência Brasil', date: 'Notícia de 23.12.2026', slides: [{ label: 'O que aconteceu', text: 'O teste entrou na rede pública.' }], cta: null });
    for (const [i, s] of slides.entries()) { const res = await store.render(s.spec, {}, {}); await store.insertCover(null, { kind: 'carousel', spec: s.spec, ctx: {}, lint: res.lint, label: `S${i}`, group: 'n', position: i, requestId: rid }, res, null); }
    await q("UPDATE news_items SET request_id = $2, gen_error = 'A foto da matéria é pequena demais (300×200) e ficaria borrada: a capa saiu sem foto. Ponha uma maior no editor, em Foto e fundo. O título não coube: encurte para caber em até 4 linhas.' WHERE id = $1", [item.id, rid]);
    [post] = await q("INSERT INTO blog_posts (project_id, news_id, slug, title, deck, body, gen_status) VALUES ($1, $2, 'teste-de-hpv', 'Teste de HPV no SUS', 'Linha fina.', 'Texto da matéria.', 'pronto') RETURNING *", [pulso, item.id]);
  });
  beforeEach(() => { images.resetCache(); ai.resetPauses(); busy = 0; ovDown = false; blocked = null; calls.draw.length = 0; calls.downloads.length = 0; calls.commons = 0; calls.openverse = 0;
    onDraw = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/jpeg', data: pic(1200, 800, 20).toString('base64') } }] } }], usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 1120 } }); });
  after(async () => { global.fetch = realFetch; lp.setFetcher(null); h.config.gemini.key = ''; h.config.geminiConfigured = false; await app.close(); await h.db.close(); });

  it('licença: só entra a que permite uso comercial e mudança; a CC BY-SA fica no blog', () => {
    const L = (c) => images.licenseOf(c)?.label ?? null;
    assert.deepEqual(['cc-by-3.0-br', 'cc-by-sa-4.0', 'cc0', 'pd', 'pd-usgov'].map(L), ['CC BY 3.0 BR', 'CC BY-SA 4.0', 'CC0', 'domínio público', 'domínio público']);
    assert.deepEqual(['cc-by-nc-2.0', 'cc-by-nd-4.0', 'cc-by-nc-sa-3.0', 'gfdl', 'fair use', ''].map(L), [null, null, null, null, null, null]);
    assert.equal(images.creditOf({ kind: 'banco', author: 'Photographer: Thomas B.', source: 'Museums Victoria', license_label: 'CC BY 4.0' }), 'Foto: Thomas B. / Museums Victoria, CC BY 4.0');
    assert.equal(images.okFor('by-sa', 'blog'), true); assert.equal(images.okFor('by-sa', 'social'), false);
  });

  it('busca: junta os dois bancos, sem repetir, com o crédito pronto; insiste no Commons ocupado e guarda o resultado', async () => {
    busy = 3;
    const r = await images.search('blood pressure', { where: 'blog' });
    assert.deepEqual(r.map((x) => x.credit), ['Foto: Ana & Bia / Wikimedia Commons, CC BY 3.0 BR', 'Foto: Ana & Bia / Wikimedia Commons, CC0', 'Foto: Ana & Bia / Wikimedia Commons, CC BY-SA 4.0', 'Foto: NIH / Flickr, CC BY 2.0'], 'NC, SVG e pequena ficam de fora; a repetida vem uma vez');
    assert.equal(calls.commons, 4);
    assert.equal((await images.search('Blood pressure', { where: 'social' })).length, 3, 'nas redes, sem a SA'); assert.equal(calls.commons, 4, 'mesma busca não consulta de novo');
    images.resetCache(); ovDown = true; assert.equal((await images.search('clinic')).length, 3, 'um banco fora do ar não derruba a busca');
    images.resetCache(); busy = 99; await assert.rejects(images.search('clinic'), /não responderam agora/);
  });

  it('o token assinado é a única porta: endereço ou licença inventados não passam', async () => {
    const [r] = await images.search('blood pressure'); const v = images.verify(r.token); assert.equal(v.license, 'by');
    const fake = `${Buffer.from(JSON.stringify({ ...v, url: 'http://169.254.169.254/' })).toString('base64url')}.${r.token.split('.')[1]}`;
    assert.equal(images.verify(fake), null); assert.equal(images.verify('x'), null);
    assert.equal((await as.gestao.get(`/imagens/previa?t=${encodeURIComponent(fake)}`)).status, 404); assert.equal((await as.gestao.get(`/imagens/previa?t=${encodeURIComponent(r.token)}`)).status, 200);
    assert.equal((await act('gestao', '/imagens/usar', { alvo: `blog:${post.id}`, t: fake })).status, 400);
    assert.equal((await act('editor', '/imagens/usar', { alvo: `blog:${post.id}`, t: r.token })).status, 404, 'quem não monta post não troca a foto');
  });

  it('matéria: a janela sugere a busca; usar guarda a foto, a licença e quem escolheu, e o crédito sai com os links', async () => {
    const page0 = (await as.gestao.get(`/blog/${post.id}`)).text; assert.match(page0, /data-images="blog:\d+"/); assert.match(page0, /Usar também na capa do post das redes/); assert.match(page0, /Escolher foto/);
    const s = JSON.parse((await act('gestao', '/imagens/sugestao', { alvo: `blog:${post.id}` })).text); assert.equal(s.searches[0], 'blood pressure monitor'); assert.equal(s.scene, 'Medidor de pressão sobre a mesa'); assert.equal(s.iaOff, null);
    const list = JSON.parse((await as.gestao.get(`/imagens/buscar?alvo=blog:${post.id}&q=pressure`)).text).results; const sa = list.find((x) => /SA/.test(x.license));
    const ok = await act('gestao', '/imagens/usar', { alvo: `blog:${post.id}`, t: sa.token, descricao: 'Medidor sobre a mesa', tambem: '1' }); assert.equal(ok.status, 200, ok.text);
    const p = await blog.full(post.id); const [a] = await q('SELECT * FROM image_assets WHERE id = $1', [p.image_asset_id]);
    assert.equal(p.image_credit, 'Foto: Ana & Bia / Wikimedia Commons, CC BY-SA 4.0'); assert.equal(p.image_alt, 'Medidor sobre a mesa'); assert.equal(a.license, 'by-sa'); assert.equal(a.source_url, 'https://commons.wikimedia.org/wiki/File:Foto_3.jpg'); assert.ok(a.created_by); assert.equal(p.image_key, a.storage_key);
    assert.match(calls.downloads.at(-1), /\/1920px-Foto_3\.jpg$/, 'baixa a versão grande, não o original de dezenas de MB');
    assert.equal((await news.get(item.id)).image_asset_id, null, 'SA não vai para a capa com texto por cima'); assert.match((await as.gestao.get(`/blog/${post.id}`)).text, /não combina com texto por cima/);
    const prev = (await as.gestao.get(`/blog/${post.id}/previa`)).text; assert.match(prev, /rel="license noopener nofollow">licença/); assert.match(prev, /File:Foto_3\.jpg/);
    await as.gestao.act(`/blog/${post.id}/foto/tirar`, {}, { from: `/blog/${post.id}` }); assert.equal((await blog.full(post.id)).image_key, null); assert.ok(h.b2Store.has(a.storage_key), 'a foto com licença continua guardada');
  });

  it('capa da notícia: refaz só o primeiro slide com o título que está nele, põe o crédito na fonte e leva a foto à matéria', async () => {
    const [before] = await q('SELECT * FROM episode_covers WHERE request_id = $1 ORDER BY position', [rid]);
    assert.match((await as.gestao.get(`/social/noticias/carrossel/${rid}`)).text, /A capa está sem foto[\s\S]*Buscar ou gerar foto/);
    const list = JSON.parse((await as.gestao.get(`/imagens/buscar?alvo=noticia:${rid}&q=pressure`)).text).results; assert.ok(list.every((x) => !/SA/.test(x.license)));
    const flickr = list.find((x) => /Flickr/.test(x.credit)); blocked = 'https://live.staticflickr.com/'; // o Flickr recusa: vale a cópia do Openverse
    const ok = await act('gestao', '/imagens/usar', { alvo: `noticia:${rid}`, t: flickr.token, descricao: 'Clínica', tambem: '1' }); assert.equal(ok.status, 200, ok.text);
    assert.match(calls.downloads.at(-1), /full_size=true/);
    const covers = await q('SELECT * FROM episode_covers WHERE request_id = $1 ORDER BY position', [rid]); const L = (id) => covers[0].spec.layers.find((l) => l.id === id);
    assert.equal(covers.length, 3); assert.equal(covers[0].id, before.id); assert.notEqual(covers[0].storage_key, before.storage_key);
    assert.equal(L('titulo').text, 'Teste acha HPV antes do câncer'); assert.equal(L('editoria').text, '[ Saúde pública ]'); assert.ok(L('foto').ref); assert.equal(L('fonte').text, 'Fonte: Agência Brasil · Foto: NIH / Flickr, CC BY 2.0'); assert.equal(L('pagina').text, '01/03');
    const n = await news.get(item.id); assert.ok(n.image_asset_id); assert.equal(n.gen_error, 'O título não coube: encurte para caber em até 4 linhas.', 'o aviso da foto some, o do título fica');
    assert.equal((await blog.full(post.id)).image_credit, 'Foto: NIH / Flickr, CC BY 2.0');
    assert.match((await as.gestao.get(`/social/noticias/carrossel/${rid}`)).text, /foto escolhida pela equipe[\s\S]*Trocar foto/);
  });

  it('IA: desenha com as regras, guarda o pedido e o custo, passa para a reserva, e o crédito diz que foi IA', async () => {
    onDraw = (n) => (n <= 2 ? Response.json({ error: { message: 'overloaded' } }, { status: 503 }) : Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: pic(928, 1152, 300).toString('base64') } }] } }] }));
    const r = JSON.parse((await act('gestao', '/imagens/gerar', { alvo: `noticia:${rid}`, cena: 'Medidor de pressão sobre a mesa', estilo: 'ilustracao' })).text);
    assert.equal(r.credit, 'Ilustração gerada por IA'); assert.match(calls.draw[0].u, /gemini-nano-banana-3:generateContent/); assert.match(calls.draw[2].u, /flash-lite-image/);
    const b = calls.draw[2].b; assert.equal(b.generationConfig.imageConfig.aspectRatio, '4:5'); const text = b.contents[0].parts[0].text; assert.match(text, /Clearly an illustration/); assert.match(text, /no text, letters/); assert.match(text, /No real or recognizable person/); assert.match(text, /Medidor de pressão/);
    const [a] = await q('SELECT * FROM image_assets WHERE id = $1', [r.id]); assert.equal(a.kind, 'ia'); assert.equal(a.prompt, 'Medidor de pressão sobre a mesa'); assert.equal(a.model, 'gemini-3.1-flash-lite-image');
    const [u] = await q("SELECT * FROM ai_usage WHERE feature = 'imagem' AND ok ORDER BY id DESC LIMIT 1"); assert.equal(Number(u.cost_usd), 0.0336); assert.equal(u.backup, true);
    assert.equal((await as.gestao.get(r.src)).status, 200);
    assert.equal((await act('gestao', '/imagens/usar', { alvo: `noticia:${rid}`, imagem: r.id })).status, 200);
    const [c] = await q('SELECT spec FROM episode_covers WHERE request_id = $1 AND position = 0', [rid]); assert.equal(c.spec.layers.find((l) => l.id === 'fonte').text, 'Fonte: Agência Brasil · Ilustração gerada por IA');
    onDraw = () => Response.json({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] });
    const no = await act('gestao', '/imagens/gerar', { alvo: `blog:${post.id}`, cena: 'Uma cena qualquer aqui' }); assert.equal(no.status, 502); assert.match(no.text, /Mude a cena/);
    onDraw = () => Response.json({ error: { message: 'Your prepayment credits are depleted.' } }, { status: 402 });
    assert.match((await act('gestao', '/imagens/gerar', { alvo: `blog:${post.id}`, cena: 'Uma cena qualquer aqui' })).text, /créditos da IA acabaram/);
    await ai.setOn('imagem', false); assert.match(JSON.parse((await act('gestao', '/imagens/sugestao', { alvo: `blog:${post.id}` })).text).iaOff, /desligada em Gestão/); await ai.setOn('imagem', true);
  });

  it('editor de capas: a foto entra como quadro da peça, com o crédito para virar camada; o editor de vídeo também usa', async () => {
    const [c] = await q('SELECT id FROM episode_covers WHERE request_id = $1 ORDER BY position OFFSET 1 LIMIT 1', [rid]);
    const html = (await as.gestao.get(`/capas/${c.id}/editar`)).text; assert.match(html, /Buscar com licença ou gerar com IA/); assert.match(html, new RegExp(`data-images="capa:${c.id}"`));
    const [r] = JSON.parse((await as.gestao.get(`/imagens/buscar?alvo=capa:${c.id}&q=clinic`)).text).results;
    const out = JSON.parse((await act('editor', '/imagens/usar', { alvo: `capa:${c.id}`, t: r.token })).text);
    assert.equal(out.ok, true); assert.match(out.frame.ref, /^f\d+$/); assert.equal(out.frame.analysis.unchecked, true); assert.match(out.credit, /CC BY 3\.0 BR/);
    assert.equal((await q('SELECT request_id FROM episode_frames WHERE id = $1', [out.frame.id]))[0].request_id, rid);
  });

  it('prévia dos modelos: a própria notícia em cada um, na janela de aprovar; sem foto, o espaço dela', async () => {
    const [n] = await q("INSERT INTO news_items (project_id, day, title, source, url, status, image_url) VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date, $2, 'Fiocruz', 'https://x.gov.br/b', 'sugerida', 'https://x.gov.br/b.jpg') RETURNING *", [pulso, `Vacina nova chega aos postos ${Date.now()}`]); // título único: a prévia fica no cache em disco entre rodadas
    const sizes = [];
    for (const m of Object.keys(news.MODELS)) { const r = await as.gestao.get(`/social/noticias/${n.id}/modelo/${m}`); assert.equal(r.status, 200, m); assert.match(r.headers.get('content-type'), /image\/webp/); sizes.push(m); }
    assert.equal(sizes.length, 3); assert.equal(calls.downloads.filter((u) => u === 'https://x.gov.br/b.jpg').length, 1, 'a foto é baixada uma vez para os três');
    assert.equal((await as.gestao.get(`/social/noticias/${n.id}/modelo/outro`)).status, 404);
    const list = (await as.gestao.get('/social/noticias')).text;
    for (const m of ['manchete', 'boletim', 'destaque']) assert.match(list, new RegExp(`/social/noticias/${n.id}/modelo/${m}" alt="" width="480" height="600" loading="lazy"`));
  });

  it('Gestão > IA: a função de imagem só oferece modelos que desenham, e "mudar todas" não mexe nela', async () => {
    const t = (await as.gestao.get('/gestao/ia')).text; assert.match(t, /Gerar imagem/); assert.match(t, /Gemini Nano Banana 3 · US\$ 0,034 por imagem/);
    const C = require('../src/services/aiCatalog'); assert.ok(C.modelsFor('imagem').every((m) => /banana|image/.test(m.id))); assert.ok(C.modelsFor('corte_textos').every((m) => !/banana|image/.test(m.id)));
    await ai.setAll({ primary: 'claude-haiku-5-5', backup: 'gemini-3.8-flash' }); const o = (await ai.overview()).features;
    assert.equal(o.find((f) => f.key === 'imagem').primary, 'gemini-nano-banana-3'); await ai.useRecommended();
  });
});
