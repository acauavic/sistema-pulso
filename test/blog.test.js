const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../src/config');
const blog = require('../src/services/blog');
const news = require('../src/services/news');
const projects = require('../src/services/projects');

// Blog pulso.news: a matéria nasce com o carrossel, entra no ar com o post e só o que está no ar aparece no endereço público.
describe('blog pulso.news', () => {
  let app; const as = {}; const HOST = 'blog.pulso.test'; const oldHost = config.blogHost; const realPage = news.articlePage; const realFetch = global.fetch;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = (sql, p) => q(sql, p).then((r) => r[0]);
  const pub = (path, { method = 'GET', headers = {} } = {}) => fetch(app.base + path, { method, redirect: 'manual', headers: { 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https', ...headers } });
  const SOURCE = 'O Ministério da Saúde vai oferecer o teste molecular de HPV em 1.200 municípios a partir de março, com investimento de 45 mil reais por unidade.';
  let answer; let asked = 0;
  const good = () => ({ titulo: 'SUS leva teste de HPV a 1.200 municípios', linha_fina: 'O exame encontra o vírus antes da lesão e chega em março.', pratica: ['Mulheres podem pedir o exame no posto.'],
    texto: `A partir de março, cidades de todo o país passam a fazer o exame molecular pelo SUS. A pasta escolheu 1.200 cidades para começar.\n\n## O que muda\n\n${'O exame novo procura o material genético do vírus e aponta quem precisa de acompanhamento. '.repeat(3)}\n\n- Coleta no posto\n- Resultado pelo aplicativo` });
  let seq = 0;
  // uma notícia aprovada, com o carrossel pronto
  const item = async (fields = {}) => {
    seq += 1;
    const r = await one("INSERT INTO content_requests (kind, title, status, project_id) VALUES ('carrossel','Notícia','aprovado',1) RETURNING id");
    const c = await one("INSERT INTO episode_covers (request_id, kind, storage_key, label, position, spec, mime, width, height, size_bytes) VALUES ($1,'carousel','x','Capa',0,'{}','image/jpeg',1080,1350,1) RETURNING id", [r.id]);
    const n = await one("INSERT INTO news_items (project_id, day, title, source, url, summary, kicker, line, status, gen_status, request_id) VALUES (1,'2026-12-22',$1,'Agência Brasil',$2,'Chega em março.','Saúde pública',$3,'aprovada','pronto',$4) RETURNING *",
      [fields.title || `Teste de HPV ${seq}`, `https://exemplo.com.br/n${seq}`, fields.line || 'saude', r.id]);
    return { ...n, cover: c.id };
  };
  const post = (n, status) => one("INSERT INTO episode_publications (platforms, title, status, cover_ids, project_id, scheduled_at) VALUES ('{instagram}','x',$1,$2,1,now()) RETURNING id", [status, [n.cover]]);
  const raw = async (fields) => { const n = await item(fields); const p = await blog.request(n); return { n, p: await blog.write(p.id) }; };
  const written = async (fields) => { const { n, p } = await raw(fields); return { n, p: await blog.save(p, p, null) }; }; // conferida pela equipe

  const graph = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph'];
  before(async () => {
    await h.resetDb(); app = await h.startServer(); config.blogHost = HOST;
    for (const [k, role] of [['gestao', 'gestao'], ['prod', 'produtora'], ['editor', 'editor_video']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    await projects.refresh(true);
    Object.assign(config.anthropic, { key: 'sk-test' }); config.anthropicConfigured = true;
    global.fetch = async (url, opts) => {
      if (!String(url).startsWith('https://api.anthropic.com/')) return realFetch(url, opts);
      asked += 1;
      return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(answer || good()) }] });
    };
    require('../src/services/linkPreview').fetchBytes = async () => ({ status: 200, url: 'https://exemplo.com.br/n', body: Buffer.from(`<html><head><title>Teste de HPV</title></head><body><article><p>${SOURCE}</p><p>${SOURCE}</p></article></body></html>`), contentType: 'text/html' });
  });
  after(async () => { global.fetch = realFetch; news.articlePage = realPage; config.blogHost = oldHost; config.anthropic.key = ''; config.anthropicConfigured = false; await app.close(); await h.db.close(); });

  it('endereço limpo e texto sempre escapado', () => {
    assert.equal(blog.slugify('Pouco mais da metade: "53%" é especialista'), 'pouco-mais-da-metade-53-e-especialista');
    assert.equal(blog.slugify('<script>'), 'script'); assert.equal(blog.slugify('???'), 'materia'); assert.ok(blog.slugify('palavra '.repeat(40)).length <= 80);
    const html = blog.bodyHtml('<script>a</script>\n\n## Sub\n\n- um\n- dois\n\nfim');
    assert.equal(html, '<p>&lt;script&gt;a&lt;/script&gt;</p><h2>Sub</h2><ul><li>um</li><li>dois</li></ul><p>fim</p>');
    assert.equal(blog.httpUrl('javascript:alert(1)'), null);
  });

  it('a conferência acusa número que não está na fonte e frase copiada', () => {
    const w = (body) => ({ title: '', deck: '', practice: '', body });
    assert.deepEqual(blog.checks(w('Chega a 1.200 cidades por 45 mil reais.'), SOURCE), []);
    assert.match(blog.checks(w('Chega a 1.300 cidades.'), SOURCE).join(), /1\.300/);
    assert.match(blog.checks(w('Vai oferecer o teste molecular de HPV em 1.200 municípios a partir de março, com investimento.'), SOURCE).join(), /Trecho igual/);
    const none = (t, src) => assert.deepEqual(blog.checks(w(t), src), [], t); const warn = (t, src) => assert.match(blog.checks(w(t), src).join(), /Número/, t);
    warn('São 45 mil.', 'São 45 milhões.'); warn('São 2 bilhões.', 'São 2 milhões.'); warn('São 45.', 'São 45 mil.'); none('São 45.000.000.', 'São 45 milhões.'); none('São 1,5 milhão.', 'São 1.500.000.');
    assert.deepEqual(blog.checks(w('A pasta disse: "vai oferecer o teste molecular de HPV em 1.200 municípios a partir de março, com investimento".'), SOURCE), [], 'citação entre aspas pode');
  });

  it('a matéria nasce da notícia uma vez só, e a editada não é trocada', async () => {
    const { n, p } = await raw();
    assert.equal(p.gen_status, 'pronto'); assert.equal(p.status, 'rascunho'); assert.match(p.review, /ninguém da equipe conferiu/); assert.equal(blog.situation(p).key, 'conferir');
    await assert.rejects(() => blog.publish(p, null), /conferida/); assert.equal(p.source_url, n.url); assert.equal(p.kicker, 'Saúde pública');
    await blog.save(p, { ...p, body: 'Texto da equipe.' }, null);
    const before2 = asked; await blog.request(n);
    assert.equal(asked, before2); assert.equal((await blog.get(p.id)).body, 'Texto da equipe.'); assert.equal((await blog.get(p.id)).gen_status, 'pronto');
    assert.equal(await blog.write(p.id), null, 'trabalho repetido não troca o texto da equipe'); assert.equal((await blog.get(p.id)).body, 'Texto da equipe.');
    const other = await written();
    assert.equal(other.p.slug, `${p.slug}-2`, 'mesmo título, outro endereço');
  });

  it('número fora da fonte e fonte fechada pedem conferência antes de ir ao ar', async () => {
    answer = { ...good(), linha_fina: 'São 9.999 cidades.' };
    const { n, p } = await raw(); answer = null;
    assert.match(p.review, /9\.999/);
    await post(n, 'publicado');
    assert.ok(!(await blog.tick()).includes(p.id), 'com aviso, espera a equipe');
    await blog.save(p, { ...p, deck: 'São 1.200 cidades.' }, null);
    assert.ok((await blog.tick()).includes(p.id), 'salvar vale como conferência');
  });

  it('texto que ninguém leu não vai ao ar, mesmo com o post publicado', async () => {
    const { n, p } = await raw(); await post(n, 'publicado');
    assert.ok(!(await blog.tick()).includes(p.id));
    await blog.save(p, p, null); assert.ok((await blog.tick()).includes(p.id));
  });

  it('data própria: sai na hora marcada, sem esperar o post e só depois de conferida', async () => {
    const hour = 3600e3; const past = (id) => h.db.query("UPDATE blog_posts SET publish_at = now() - interval '1 minute' WHERE id = $1", [id]);
    const { n, p } = await raw();
    await assert.rejects(() => blog.setWhen(p, 'data', new Date(Date.now() - hour)), /já passou/); await assert.rejects(() => blog.setWhen(p, 'data', null), /dia e a hora/);
    await blog.setWhen(p, 'data', new Date(Date.now() + hour)); assert.equal(blog.situation(await blog.full(p.id)).key, 'conferir');
    await post(n, 'publicado'); await blog.save(p, p, null);
    assert.ok(!(await blog.tick()).includes(p.id), 'o post saiu, mas a data da matéria é depois'); assert.equal(blog.situation(await blog.full(p.id)).key, 'agendada');
    await past(p.id); assert.ok((await blog.tick()).includes(p.id)); assert.equal((await blog.get(p.id)).publish_at, null);
    const early = await raw(); await blog.setWhen(early.p, 'data', new Date(Date.now() + hour)); await past(early.p.id);
    assert.ok(!(await blog.tick()).includes(early.p.id), 'sem conferência não sai'); await blog.save(early.p, early.p, null); assert.ok((await blog.tick()).includes(early.p.id), 'sai sem o post');
    const mine = await blog.create({ projectId: 1, title: 'Escrita à mão' }); await blog.save(mine, { ...mine, deck: 'Linha.', body: 'Texto.' }, null);
    assert.ok(!(await blog.tick()).includes(mine.id)); await blog.setWhen(await blog.get(mine.id), 'data', new Date(Date.now() + hour)); await past(mine.id); assert.ok((await blog.tick()).includes(mine.id));
    const w = await written(); const when = (as2, f) => as2.act(`/blog/${w.p.id}/quando`, f, { from: `/blog/${w.p.id}` });
    await when(as.prod, { quando: 'data', data: '2099-01-01T07:00' }); assert.equal((await blog.get(w.p.id)).publish_at, null, 'produtora não marca data');
    await when(as.prod, { quando: 'nao' }); assert.equal((await blog.get(w.p.id)).on_blog, false);
    await when(as.gestao, { quando: 'data', data: '2099-01-01' }); assert.equal((await blog.get(w.p.id)).publish_at.toISOString(), '2099-01-01T10:00:00.000Z', 'sem hora, 7h de Brasília');
  });

  it('datas: notícia, post e matéria, cada uma com o nome do que é', async () => {
    const { n, p } = await written(); await h.db.query("UPDATE news_items SET published_at = '2026-12-16T12:00:00-03:00' WHERE id = $1", [n.id]);
    const read = async () => Object.fromEntries((await blog.datesByNews([n.id])).get(n.id).map((d) => [d.key, d]));
    let d = await read(); assert.deepEqual(Object.keys(d), ['noticia', 'post', 'materia']); assert.match(d.noticia.day, /^qua, 16 dez/); assert.equal(d.noticia.time, ''); assert.equal(d.post.state, 'A agendar'); assert.equal(d.materia.day, undefined);
    await post(n, 'agendado'); await h.db.query("UPDATE episode_publications SET scheduled_at = '2099-01-02T09:00:00-03:00' WHERE id = (SELECT max(id) FROM episode_publications)");
    d = await read(); assert.match(d.post.day, /2 jan 2099$/); assert.equal(d.post.time, '09:00'); assert.equal(d.materia.day, d.post.day, 'sem data própria, vai com o post'); assert.match(d.materia.where, /junto com o post/);
    const other = await written(); assert.equal((await blog.datesByNews([other.n.id])).get(other.n.id)[1].state, 'A agendar', 'o post de outra notícia não vaza');
    await blog.setWhen(await blog.get(p.id), 'data', new Date('2099-01-05T07:00:00-03:00')); d = await read(); assert.match(d.materia.day, /5 jan 2099$/); assert.match(d.post.day, /2 jan 2099$/);
    await blog.setWhen(await blog.get(p.id), 'nao'); d = await read(); assert.equal(d.materia.empty, 'Não vai ao blog'); assert.equal(d.materia.day, undefined);
    assert.deepEqual(blog.dates(await blog.create({ projectId: 1, title: 'À mão' })).map((x) => x.key), ['materia']);
    for (const u of ['/blog', `/blog/${p.id}`]) assert.match((await as.gestao.get(u)).text, /Matéria<\/(b|span)>/);
  });

  it('só o post que saiu de verdade põe a matéria no ar, uma vez', async () => {
    for (const status of ['revisao', 'recusado', 'agendado', 'enviando', 'erro', 'simulado']) {
      const { n, p } = await written(); await post(n, status);
      assert.ok(!(await blog.tick()).includes(p.id), status);
      if (status === 'agendado') assert.equal(blog.situation(await blog.full(p.id)).key, 'agendada');
      if (status === 'recusado') { await post(n, 'publicado'); assert.ok((await blog.tick()).includes(p.id), 'recusado antes, publicado depois'); assert.deepEqual(await blog.tick(), []); }
    }
    const off = await written(); await blog.setWhen(off.p, 'nao'); await post(off.n, 'publicado');
    assert.ok(!(await blog.tick()).includes(off.p.id), 'desligada fica só nas redes');
    const down = await written(); await post(down.n, 'parcial'); assert.ok((await blog.tick()).includes(down.p.id));
    await blog.takeDown(down.p, null); assert.ok(!(await blog.tick()).includes(down.p.id), 'tirada do ar não volta sozinha');
  });

  it('escrita depois de o post sair espera conferência; erro da IA fica na matéria', async () => {
    const n = await item(); await post(n, 'publicado');
    const p = await blog.write((await blog.request(n)).id);
    assert.match(p.review, /já saiu/); assert.ok(!(await blog.tick()).includes(p.id));
    answer = { ...good(), texto: 'curto' }; const m = await item(); const r = await blog.request(m);
    await assert.rejects(() => blog.write(r.id), /incompleta/); answer = null;
    const jobs = require('../src/services/jobs');
    assert.equal(jobs.retryDelay(new Error('Gemini recusou (402): Your prepayment credits are depleted. higher rate limits'), 1), null, 'sem crédito, repetir não adianta');
    assert.match(news.say(new Error('Your prepayment credits are depleted.'), 'x'), /créditos da IA acabaram/);
  });

  it('publicada: o endereço não muda e a correção aparece', async () => {
    const { p } = await written({ title: 'Outra' });
    const live = await blog.publish(await blog.get(p.id), null);
    const saved = await blog.save(live, { ...live, title: 'Título novo com <b>"aspas"</b> </script>', note: 'Corrigido o título.' }, null);
    assert.equal(saved.slug, live.slug); assert.ok(saved.corrected_at);
    await assert.rejects(() => blog.save(saved, { ...saved, body: '' }, null), /não podem ficar vazios/);
    const res = await pub(blog.pathOf(saved)); const html = await res.text();
    assert.equal(res.status, 200); assert.match(html, /Atualizada em .*Corrigido o título\./s); assert.ok(!html.includes('<b>"aspas"'));
    const ld = graph(html).find((x) => x['@type'] === 'NewsArticle'); assert.match(ld.headline, /<\/script>/);
    assert.ok(!(await (await pub('/feed.xml')).text()).includes('<b>'));
  });

  it('o endereço do blog mostra só o que está no ar, sem painel nem cookie', async () => {
    const { p } = await written({ line: 'profissional', title: 'Rascunho secreto' });
    const draft = await pub(blog.pathOf(p)); assert.equal(draft.status, 404); assert.equal((await pub(`/foto/${p.id}`)).status, 404);
    for (const path of ['/', '/saude', '/profissionais', '/?q=hpv', '/sobre', '/sitemap.xml', '/feed.xml', '/robots.txt', '/favicon.ico']) {
      const r = await pub(path); assert.equal(r.status, 200, path); assert.equal(r.headers.get('set-cookie'), null, path); assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
    }
    const home = await pub('/'); const html = await home.text();
    assert.match(home.headers.get('content-security-policy'), /default-src 'none'/); assert.match(home.headers.get('cache-control'), /public/);
    assert.match(html, /blog\.css\?v=\w/); assert.ok(!/ style=/.test(html));
    for (const path of ['/login', '/convidados/1', '/blog', '/healthz', '/convite/abc', '/?pagina=99', '/2026/nada', '/%E0%A4%A']) { const r = await pub(path); assert.equal(r.status, 404, path); assert.equal(r.headers.get('set-cookie'), null, path); }
    assert.equal((await pub('/login', { method: 'POST' })).status, 405);
    await blog.publish(await blog.get(p.id), null); const ok = blog.pathOf(await blog.get(p.id));
    assert.equal((await pub(ok)).status, 200); const wrong = await pub(ok.replace(/^\/\d{4}/, '/2001')); assert.equal(wrong.status, 301); assert.equal(wrong.headers.get('location'), ok);
    assert.ok((await (await pub('/profissionais')).text()).includes(ok)); assert.ok(!(await (await pub('/saude')).text()).includes(`${ok}"`));
    assert.match(await (await pub('/?q=zzzz')).text(), /Nenhuma notícia encontrada/);
    assert.equal((await as.gestao.get('/blog')).status, 200, 'o painel segue no endereço dele');
  });

  it('quem edita, quem publica e quem não vê', async () => {
    const { n, p } = await written({ title: 'Permissões' });
    assert.equal((await as.editor.get('/blog')).status, 403);
    assert.match((await as.prod.get(`/social/noticias/carrossel/${n.request_id}`)).text, /Matéria do blog/);
    const page = await as.prod.get(`/blog/${p.id}`); assert.equal(page.status, 200); assert.ok(!page.text.includes('/publicar"'));
    assert.equal((await as.prod.get(`/blog/${p.id}/previa`)).status, 200);
    const save = await as.prod.act(`/blog/${p.id}`, { titulo: 'Título da Produtora', linha_fina: 'Linha.', texto: 'Texto.', pratica: '', editoria: 'SUS', lista: 'saude' }, { from: `/blog/${p.id}` });
    assert.ok([302, 303].includes(save.status)); assert.equal((await blog.get(p.id)).title, 'Título da Produtora');
    const bad = await as.prod.act(`/blog/${p.id}`, { titulo: ' ', linha_fina: 'Linha digitada', texto: 'Texto digitado', pratica: '', editoria: '', lista: 'saude' }, { from: `/blog/${p.id}` });
    assert.equal(bad.status, 409); assert.match(bad.text, /Texto digitado/); assert.match(bad.text, /Escreva o título/);
    config.blogHost = ''; await assert.rejects(() => blog.publish(p, null), /endereço do blog/); assert.deepEqual(await blog.tick(), []); config.blogHost = HOST;
    assert.equal((await as.prod.act(`/blog/${p.id}/publicar`, {}, { from: `/blog/${p.id}` })).status, 403);
    await as.gestao.act(`/blog/${p.id}/publicar`, {}, { from: `/blog/${p.id}` }); assert.equal((await blog.get(p.id)).status, 'no_ar');
    await as.gestao.act(`/blog/${p.id}/tirar-do-ar`, {}, { from: `/blog/${p.id}` }); assert.equal((await blog.get(p.id)).status, 'fora');
    const other = await one("INSERT INTO blog_posts (project_id, slug, title) VALUES (2,'x','De outro projeto') RETURNING id");
    assert.equal((await as.gestao.get(`/blog/${other.id}`)).status, 404); assert.equal((await as.gestao.get('/blog/999999')).status, 404);
  });

  it('links no texto: só endereço de verdade, sempre escapado, e o do próprio blog abre no blog', () => {
    const html = blog.bodyHtml('Veja [o <b>piso</b>](/2026/piso) e [a "regra"](https://www.gov.br/x?a=1&b=2).\n\n- [item](https://a.com.br/b)');
    assert.equal(html, `<p>Veja <a href="${blog.base()}/2026/piso">o &lt;b&gt;piso&lt;/b&gt;</a> e <a href="https://www.gov.br/x?a=1&amp;b=2" rel="noopener">a &quot;regra&quot;</a>.</p><ul><li><a href="https://a.com.br/b" rel="noopener">item</a></li></ul>`);
    assert.equal(blog.bodyHtml(`[a](${blog.base()}/temas/saude-mental)`), `<p><a href="${blog.base()}/temas/saude-mental">a</a></p>`, 'sem rel, é link interno');
    for (const bad of ['[a](javascript:alert(1))', '[a](//evil.com)', '[a](data:text/html,x)', '[a](https://a.com" onclick="x)']) assert.ok(!/<a /.test(blog.bodyHtml(bad)), bad);
    assert.equal(blog.words('um [dois três](https://a.com.br/quatro/cinco)'), 3, 'o endereço não conta como palavra');
  });

  it('a IA preenche título curto, descrição e tema; link fora da lista vira texto; fonte de segunda mão avisa', async () => {
    const live = await written({ title: 'Para ligar' }); await blog.publish(await blog.get(live.p.id), null); const url = blog.pathOf(await blog.get(live.p.id));
    answer = { ...good(), titulo_google: 'Teste de HPV no SUS começa em março', descricao_google: 'O exame chega a 1.200 cidades. '.repeat(12), tema: 'sus-e-saude-publica', fonte_original: 'The Guardian',
      texto: `${good().texto}\n\nO assunto aparece em [outra matéria](${url}) e em [um site qualquer](https://inventado.com/x).` };
    const { p } = await raw(); answer = null;
    assert.equal(p.seo_title, 'Teste de HPV no SUS começa em março'); assert.ok(p.seo_desc.length <= 160 && p.seo_desc.endsWith('…')); assert.equal(p.topic, 'sus-e-saude-publica');
    assert.ok(p.body.includes(`[outra matéria](${url})`)); assert.ok(!p.body.includes('inventado.com')); assert.match(p.body, /em um site qualquer\./); assert.match(p.review, /reproduzir The Guardian/);
    answer = { ...good(), titulo_google: 'x'.repeat(80), tema: 'inventado' }; const odd = await raw(); answer = null;
    assert.equal(odd.p.seo_title, null, 'título longo demais não é cortado: vale o da matéria'); assert.equal(odd.p.topic, null);
  });

  it('o Google recebe título curto, descrição própria, dados certos e a foto sem texto; as redes, a capa com título', async () => {
    const { createCanvas } = require('@napi-rs/canvas'); const c = createCanvas(1600, 1000); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1600, 1000); const photo = c.toBuffer('image/jpeg');
    const b2 = require('../src/services/b2'); const real = b2.getObject; let opened = 0; b2.getObject = async () => { opened += 1; return new Response(photo, { headers: { 'content-type': 'image/jpeg' } }); };
    try {
      const { p } = await written({ title: 'Completa' });
      const saved = await blog.save(p, { ...p, seo_title: 'Título curto', seo_desc: 'Descrição para a busca.', topic: 'leis-e-regulacao', author: 'matheus-belo', reviewer: 'ane-karoline-ranzi' }, null);
      await blog.setPhoto(saved, { key: `blog/teste-${Date.now()}.jpg`, credit: 'Foto: Ana', alt: 'Sala' });
      assert.equal((await pub(`/compartilhar/${p.id}.jpg`)).status, 404, 'rascunho não mostra capa'); assert.equal((await pub(`/foto/${p.id}/16x9.jpg`)).status, 404);
      const live = await blog.publish(await blog.get(p.id), null); const html = await (await pub(blog.pathOf(live))).text();
      assert.match(html, /<title>Título curto<\/title>/); assert.match(html, /<meta name="description" content="Descrição para a busca\.">/); assert.match(html, /max-image-preview:large/); assert.equal((html.match(/<h1/g) || []).length, 1);
      assert.match(html, /Por <a href="[^"]+\/equipe\/matheus-belo"/); assert.match(html, /Revisada por <a href="[^"]+\/equipe\/ane-karoline-ranzi"/); assert.match(html, /\/temas\/leis-e-regulacao/);
      const g = graph(html); const art = g.find((n) => n['@type'] === 'NewsArticle'); const web = g.find((n) => n['@type'] === 'WebPage');
      assert.deepEqual(art.author, { '@type': 'Person', name: 'Matheus Belo', url: `${blog.base()}/equipe/matheus-belo` }); assert.equal(art.image.length, 3); assert.match(web.primaryImageOfPage.url, /\/foto\/\d+\/16x9\.jpg$/); assert.match(web.reviewedBy['@id'], /ane-karoline/);
      assert.ok(g.some((n) => n['@type'] === 'BreadcrumbList') && g.some((n) => n['@type'] === 'NewsMediaOrganization'));
      const og = html.match(/og:image" content="([^"]+)"/)[1]; assert.match(og, /\/compartilhar\/\d+\.jpg\?v=\w+$/); assert.ok(!art.image.includes(og), 'a capa com texto não vai para o Google');
      const { loadImage } = require('@napi-rs/canvas');
      const size = async (path) => { const r = await pub(path); assert.equal(r.status, 200, path); assert.equal(r.headers.get('content-type'), 'image/jpeg'); const i = await loadImage(Buffer.from(await r.arrayBuffer())); return [i.width, i.height]; };
      assert.deepEqual(await size(new URL(og).pathname), [1200, 630]); assert.deepEqual(await size(`/foto/${p.id}/16x9.jpg`), [1600, 900]); assert.deepEqual(await size(`/foto/${p.id}/4x3.jpg`), [1333, 1000]); assert.deepEqual(await size(`/foto/${p.id}/1x1.jpg`), [1200, 1200]);
      const n = opened; await pub(new URL(og).pathname); assert.equal(opened, n, 'feita uma vez, fica no disco');
      const edited = await blog.save(live, { ...live, seo_title: 'Outro título' }, null); assert.ok(!(await (await pub(blog.pathOf(edited))).text()).includes(og), 'título novo, endereço novo da capa');
      assert.deepEqual(await size('/compartilhar/leis-e-regulacao.jpg'), [1200, 630]); assert.equal((await pub('/compartilhar/inventado.jpg')).status, 404); assert.equal((await pub('/compartilhar/999999.jpg')).status, 404);
      assert.equal((await as.gestao.get(`/blog/${p.id}/capa.jpg`)).status, 200); assert.equal((await as.editor.get(`/blog/${p.id}/capa.jpg`)).status, 403);
    } finally { b2.getObject = real; }
  });

  it('a capa tem contraste em qualquer foto, com título curto ou no limite', async () => {
    const { createCanvas } = require('@napi-rs/canvas'); const card = require('../src/services/shareCard');
    const paint = (fn, w = 1500, h = 1000) => { const c = createCanvas(w, h); fn(c.getContext('2d'), w, h); return c.toBuffer('image/jpeg'); };
    const photos = { branca: paint((x, w, h) => { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }), listras: paint((x, w, h) => { for (let i = 0; i < w; i += 24) { x.fillStyle = i % 48 ? '#ff0' : '#000'; x.fillRect(i, 0, 24, h); } }), empe: paint((x, w, h) => { x.fillStyle = '#C8FF42'; x.fillRect(0, 0, w, h); }, 800, 1600), nenhuma: null };
    for (const [name, photo] of Object.entries(photos)) for (const title of ['HPV', 'Enfermeiros dizem que IA piora escalas', 'Otorrinolaringologistas e fisioterapeutas '.repeat(4).slice(0, 140)]) {
      const o = await card.draw({ title, kicker: 'SUS e saúde pública', photo }); // eslint-disable-line no-await-in-loop
      assert.ok(o.contrast.title >= card.MIN.title && o.contrast.small >= card.MIN.small, `${name}: ${JSON.stringify(o.contrast)}`); assert.ok(o.lines.length <= 5 && o.size >= 34); assert.equal(o.lines.join(' '), title.trim(), 'o título sai inteiro');
    }
  });

  it('mapa de notícias só com 48 horas; temas, equipe e páginas de confiança, cada uma com a sua descrição', async () => {
    const mine = async (title, fields = {}) => { const m = await blog.create({ projectId: 1, title }); await blog.save(m, { ...m, deck: `Linha de ${title}.`, body: 'Texto.', ...fields }, null); return blog.publish(await blog.get(m.id), null); };
    const fresh = await mine('Burnout em residentes <hoje>', { topic: 'saude-mental' }); const old = await mine('Burnout em enfermeiros', { topic: 'saude-mental' }); const other = await mine('Fusão de hospitais', { topic: 'negocios-da-saude' });
    await h.db.query("UPDATE blog_posts SET published_at = now() - interval '49 hours' WHERE id = $1", [old.id]);
    const map = await (await pub('/news-sitemap.xml')).text(); assert.match(map, /Burnout em residentes &lt;hoje&gt;/); assert.match(map, /<news:language>pt</); assert.ok(!map.includes('Burnout em enfermeiros'));
    const all = await (await pub('/sitemap.xml')).text(); for (const u of [old.slug, '/temas/saude-mental', '/politica-editorial', '/equipe/acaua-santos']) assert.ok(all.includes(u), u); assert.ok(!all.includes('/temas/pesquisa-e-tratamentos'), 'tema vazio fica fora');
    assert.equal((await blog.related(fresh))[0].id, old.id, 'leia também: o mesmo assunto vem antes do mais novo'); assert.ok(other.id);
    assert.match(await (await pub('/robots.txt')).text(), /news-sitemap\.xml/); assert.equal((await pub('/temas/pesquisa-e-tratamentos')).status, 404); assert.equal((await pub('/equipe/ninguem')).status, 404);
    const seen = new Map();
    for (const u of ['/', '/saude', '/profissionais', '/temas/saude-mental', '/sobre', '/equipe', '/equipe/matheus-belo', '/politica-editorial', '/contato', '/privacidade', blog.pathOf(fresh)]) {
      const r2 = await pub(u); assert.equal(r2.status, 200, u); const html = await r2.text(); const d = html.match(/name="description" content="([^"]+)"/)[1]; const t = html.match(/<title>([^<]+)</)[1];
      assert.ok(!seen.has(d) && !seen.has(t), `repetida em ${u}`); seen.set(d, u); seen.set(t, u); assert.ok(d.length <= 170, `${u}: ${d.length}`); assert.equal((html.match(/<h1/g) || []).length, 1, u); graph(html); assert.ok(!/ style=/.test(html));
    }
  });

  it('Google: código do Search Console e convite para os favoritos, só pela gestão', async () => {
    const save = (who, f) => who.act('/blog/google', f, { from: '/blog' }); const code = 'abcDEF_123-abcDEF_123-abcDEF_123-abcdefghi';
    assert.equal((await save(as.prod, { codigo: code })).status, 403); assert.ok(!(await as.prod.get('/blog')).text.includes('modal-google'));
    assert.ok(!(await (await pub('/')).text()).includes('google-site-verification'));
    await save(as.gestao, { codigo: `<meta name="google-site-verification" content="${code}" />`, favoritos: '1' });
    let html = await (await pub('/')).text(); assert.ok(html.includes(`<meta name="google-site-verification" content="${code}">`)); assert.match(html, /preferences\/favorites\?q=blog\.pulso\.test/);
    await save(as.gestao, { codigo: '"><script>' }); html = await (await pub('/')).text(); assert.ok(html.includes(code), 'código inválido não troca o que valia');
    await save(as.gestao, { codigo: '' }); html = await (await pub('/')).text(); assert.ok(!html.includes('google-site-verification') && !html.includes('preferences/favorites'));
  });
});
