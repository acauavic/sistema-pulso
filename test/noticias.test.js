const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { createCanvas } = require('@napi-rs/canvas');
const config = require('../src/config');
const news = require('../src/services/news');
const usage = require('../src/services/aiUsage');
const lp = require('../src/services/linkPreview');
const auto = require('../src/services/commentAutomation');
const nd = require('../src/services/newsDesigns');
const page = require('../src/services/newsPage');

// Notícias da saúde (pulso.news): busca do dia com o Claude, aprovação, carrossel por pedido de conteúdo e o Novo post com NEWS.
describe('notícias da saúde', () => {
  const as = {}; let app; let site;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch;
  const sent = []; let reply = null;
  const REAL = 'https://agenciabrasil.ebc.com.br/saude/noticia/2026-12/sus-teste-hpv';
  const REAL2 = 'https://www.gov.br/saude/pt-br/assuntos/noticias/2026/dezembro/vacina';
  // foto com textura (gradiente + manchas), como uma foto de verdade; a de uma cor só é um card e fica de fora
  const PHOTO = (() => { const c = createCanvas(1200, 800); const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 1200, 800); g.addColorStop(0, '#9fb8c4'); g.addColorStop(0.5, '#4f6f80'); g.addColorStop(1, '#1d2a33'); x.fillStyle = g; x.fillRect(0, 0, 1200, 800); for (let i = 0; i < 300; i += 1) { x.fillStyle = `hsl(${(i * 37) % 360} 40% ${20 + (i * 13) % 60}%)`; x.fillRect((i * 97) % 1200, (i * 53) % 800, 40, 30); } return c.toBuffer('image/jpeg'); })();
  const CARD = (() => { const c = createCanvas(1200, 630); const x = c.getContext('2d'); x.fillStyle = '#0f1a24'; x.fillRect(0, 0, 1200, 630); x.fillStyle = '#fff'; x.font = 'bold 60px sans-serif'; x.fillText('Título da matéria', 60, 300); return c.toBuffer('image/jpeg'); })();

  const searchReply = () => ({
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn',
    usage: { input_tokens: 40000, output_tokens: 2500, cache_read_input_tokens: 1000, server_tool_use: { web_search_requests: 3 } },
    content: [
      { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'notícias saúde hoje' } },
      { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [
        { type: 'web_search_result', url: `${REAL}?utm_source=x`, title: 'SUS amplia teste de HPV', encrypted_content: 'e', page_age: '21/12/2026' },
        { type: 'web_search_result', url: REAL2, title: 'Vacina nova no calendário', encrypted_content: 'e' },
      ] },
      { type: 'text', text: `Aqui está:\n\`\`\`json\n${JSON.stringify({ noticias: [
        { url: `${REAL}/`, titulo: 'SUS amplia teste de HPV para 1.200 municípios', fonte: 'Agência Brasil', publicada_em: '2026-12-21', resumo: 'O teste molecular chega em março.', por_que: 'Muda o rastreio.', editoria: 'Saúde pública', numero: '1.200' },
        { url: 'https://inventado.com.br/noticia-que-nao-existe', titulo: 'Notícia inventada', fonte: 'Ninguém', resumo: 'x', por_que: 'x', editoria: 'x', numero: '' },
        { url: REAL2, titulo: 'Vacina nova no calendário', fonte: 'Ministério da Saúde', publicada_em: '2026-12-20', resumo: 'Entra em fevereiro.', por_que: 'Rotina das UBS.', editoria: 'Vacinação', numero: '' },
      ] })}\n\`\`\`` },
    ],
  });
  const sentGemini = [];
  const MALARIA = 'https://agenciabrasil.ebc.com.br/saude/noticia/2026-12/brasil-deve-registrar-menor-numero-de-casos-de-malaria';
  const geminiReply = (body) => ({
    usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 700, totalTokenCount: 1600 },
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: body.tools ? `\`\`\`json\n${JSON.stringify({ noticias: [
      { url: MALARIA, titulo: 'Brasil deve registrar menor número de casos de malária em 48 anos', fonte: 'Agência Brasil', publicada_em: '2026-12-24', resumo: 'Queda forte.', por_que: 'Saúde pública.', editoria: 'Malária', numero: '48 anos' },
      { url: 'https://agenciabrasil.ebc.com.br/saude/noticia/2026-12/quebrado', titulo: 'Notícia com link errado', fonte: 'Agência Brasil', resumo: 'x', por_que: 'x', editoria: 'x', numero: '' },
      { url: 'https://exemplo.com.br/outro-assunto', titulo: 'Anvisa aprova remédio para obesidade', fonte: 'Exemplo', resumo: 'x', por_que: 'x', editoria: 'x', numero: '' },
      { url: 'https://exemplo.com.br/antiga-malaria', titulo: 'Brasil deve registrar menor número de casos de malária em 48 anos', fonte: 'Exemplo', resumo: 'x', por_que: 'x', editoria: 'x', numero: '' },
    ] })}\n\`\`\`` : JSON.stringify(JSON.parse(writeReply().content[0].text)) }] } }],
  });
  const writeReply = () => ({
    id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn',
    usage: { input_tokens: 5000, output_tokens: 1500 },
    content: [{ type: 'text', text: JSON.stringify({
      titulo_capa: 'SUS passa a oferecer teste rápido de HPV em 1.200 municípios', editoria: 'Saúde pública', numero: '1.200', titulo_numero: 'municípios vão oferecer o teste de HPV',
      slides: [
        { rotulo: 'O que aconteceu', numero: '', titulo: '', texto: 'O Ministério da Saúde anunciou o teste molecular de HPV na rede pública a partir de março.' },
        { rotulo: 'Por que importa', numero: '7 mil', titulo: 'casos por ano', texto: 'O teste encontra o vírus antes da lesão.' },
        { rotulo: 'O que muda', numero: '', titulo: '', texto: 'Mulheres de 25 a 64 anos podem pedir o teste na UBS.' },
      ],
      legenda: 'O SUS vai oferecer o teste molecular de HPV em 1.200 municípios a partir de março.\n\nFonte: Agência Brasil',
    }) }],
  });

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['prod', 'produtora'], ['editor', 'editor_video']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    Object.assign(config.anthropic, { key: 'sk-test' }); config.anthropicConfigured = true;
    global.fetch = async (url, opts = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) { const body = JSON.parse(opts.body); sentGemini.push(body); return Response.json(geminiReply(body)); }
      if (!String(url).startsWith('https://api.anthropic.com/')) return realFetch(url, opts);
      const body = JSON.parse(opts.body); sent.push(body);
      return Response.json(reply ? reply(body) : (body.tools ? searchReply() : writeReply()));
    };
    lp.setFetcher(site = async (u) => {
      if (/\.jpg$/.test(u)) return { status: 200, headers: { 'content-type': 'image/jpeg' }, body: PHOTO, url: u };
      if (/quebrado/.test(u)) return { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('não achei'), url: u };
      const title = /vacina/.test(u) ? 'Vacina nova no calendário' : /outro-assunto/.test(u) ? 'Câmara aprova reforma tributária' : /malaria/.test(u) ? 'Brasil deve registrar menor número de casos de malária em 48 anos' : 'SUS amplia teste de HPV para 1.200 municípios | Agência Brasil';
      const old = /antiga/.test(u) ? '<meta property="article:published_time" content="2026-11-01T10:00:00-03:00">' : '';
      const html = `<html><head>${old}<meta property="og:image" content="https://agenciabrasil.ebc.com.br/foto.jpg"><title>${title}</title></head><body><p>${'O Ministério da Saúde anunciou que o teste molecular de HPV entra na rede pública em março, em 1.200 municípios. '.repeat(3)}</p></body></html>`;
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html), url: u };
    });
  });
  after(async () => { global.fetch = realFetch; lp.setFetcher(null); config.anthropicConfigured = false; await app.close(); await h.db.close(); });

  it('a busca do dia só aceita link que a busca trouxe, sem repetir, e registra o consumo com as buscas', async () => {
    const r = await news.fetchDay(1, { day: '2026-12-21' });
    assert.equal(r.found, 2, 'o link inventado pelo texto fica de fora');
    const items = await q('SELECT * FROM news_items ORDER BY id');
    assert.equal(items[0].url, `${REAL}?utm_source=x`, 'o endereço é o que a busca trouxe');
    assert.equal(items[0].number, '1.200'); assert.equal(items[0].kicker, 'Saúde pública');
    assert.ok(!items.some((n) => /inventado/.test(n.url)));
    const tool = sent[0].tools[0];
    assert.equal(tool.type, 'web_search_20260318'); assert.equal(sent[0].model, 'claude-opus-5-5'); assert.equal(sent[0].fallbacks, 'default');
    const [u] = await q("SELECT * FROM ai_usage WHERE feature = 'noticias_busca'");
    assert.equal(u.provider, 'anthropic'); assert.equal(u.searches, 3); assert.equal(u.input_tokens, 40000); assert.equal(u.cached_tokens, 1000);
    assert.ok(Math.abs(usage.cost(u) - ((40000 * 4 + 2500 * 20 + 1000 * 0.2) / 1e6 + 0.03)) < 1e-9, 'preço do Opus 5.5 + US$ 10 por mil buscas');
    await news.fetchDay(1, { day: '2026-12-21', trigger: 'manual', force: true });
    assert.equal((await q('SELECT count(*)::int AS n FROM news_items'))[0].n, 2, 'buscar de novo não duplica');
    const [run] = await q('SELECT * FROM news_runs');
    assert.equal(run.status, 'pronta');
  });

  it('a rotina busca uma vez por dia, a partir da hora marcada', async () => {
    await q('DELETE FROM news_runs'); sent.length = 0;
    assert.deepEqual(await news.tick(new Date('2026-12-22T07:00:00Z')), [], 'antes das 6h em Brasília (04h) não busca');
    assert.equal((await news.tick(new Date('2026-12-22T10:00:00Z'))).length, 1);
    assert.equal((await news.tick(new Date('2026-12-22T11:00:00Z'))).length, 0, 'mesmo dia: não busca de novo');
  });

  it('a tela mostra os cartões; aprovar pede o carrossel e descartar some da conta', async () => {
    const t = (await as.prod.get('/social/noticias?dia=2026-12-21')).text;
    assert.match(t, /SUS amplia teste de HPV para 1\.200 municípios/);
    assert.match(t, />Gerar<\/button>/);
    assert.equal((await as.editor.get('/social/noticias')).status, 403, 'editor de vídeo não vê o Social');
    const [a, b] = await q('SELECT * FROM news_items ORDER BY id');
    let r = await as.prod.act(`/social/noticias/${b.id}/descartar`, {}, { from: '/social/noticias' });
    assert.equal(r.status, 302);
    assert.equal((await news.get(b.id)).status, 'descartada');
    r = await as.prod.act(`/social/noticias/${a.id}/aprovar`, { modelo: 'manchete', versao: 'completa' }, { from: '/social/noticias' });
    assert.equal(r.status, 302);
    const it1 = await news.get(a.id);
    assert.equal(it1.status, 'aprovada'); assert.equal(it1.gen_status, 'gerando'); assert.equal(it1.model, 'manchete');
    assert.equal((await q("SELECT count(*)::int AS n FROM jobs WHERE kind = 'noticia_carrossel' AND ref_id = $1", [a.id]))[0].n, 1);
  });

  it('o carrossel nasce como capas de um pedido, com a foto da matéria, e abre no editor', async () => {
    const [a] = await q("SELECT * FROM news_items WHERE status = 'aprovada'");
    await news.fillImages({ day: '2026-12-21', projectId: 1 });
    const out = await news.generate(a.id);
    assert.equal(out.slides, 5, 'completa: capa + 3 + chamada');
    const [req] = await q('SELECT * FROM content_requests WHERE id = $1', [out.requestId]);
    assert.equal(req.kind, 'carrossel'); assert.equal(req.status, 'revisao'); assert.equal(req.project_id, 1);
    const slides = await q("SELECT * FROM episode_covers WHERE request_id = $1 ORDER BY position", [out.requestId]);
    assert.equal(slides.length, 5); assert.ok(slides.every((s) => s.episode_id === null && s.width === 1080 && s.height === 1350));
    assert.match(slides[0].storage_key, /pedidos\//);
    const frames = await q('SELECT * FROM episode_frames WHERE request_id = $1', [out.requestId]);
    assert.equal(frames.length, 1, 'a foto da matéria vira quadro do pedido');
    assert.equal(slides[0].spec.layers.find((l) => l.type === 'photo').ref, `f${frames[0].id}`);
    assert.ok(slides[4].spec.layers.some((l) => l.type === 'tarja' && l.text === 'YOUTUBE'), 'último slide pede YOUTUBE');
    assert.ok(slides.every((s) => !JSON.stringify(s.spec).includes('Pulso Podcast')), 'assinatura pulso.news');
    const write = sent.find((b) => b.output_config?.format && /^Notícia aprovada/.test(b.messages[0].content));
    assert.equal(write.output_config.format.type, 'json_schema');
    assert.match(write.messages[0].content, /teste molecular de HPV/, 'o texto da matéria vai para o Claude');
    // editor: abre, mostra os 5 slides e salva
    const ed = await as.gestao.get(`/capas/${slides[0].id}/editar`);
    assert.equal(ed.status, 200);
    assert.match(ed.text, /Voltar ao carrossel/);
    assert.match(ed.text, /capas\/imagem\?pedido=/);
    const csrf = await as.gestao.csrf('/');
    const save = await fetch(`${app.base}/capas/${slides[1].id}`, { method: 'POST', headers: { cookie: as.gestao.cookie(), 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ spec: slides[1].spec, ctx: {} }) });
    assert.equal(save.status, 200);
    const page = (await as.prod.get(`/social/noticias/carrossel/${out.requestId}`)).text;
    assert.match(page, /Agendar no Novo post/); assert.match(page, /Fonte: Agência Brasil/); assert.match(page, /Confira se pode usar/);
  });

  it('agendar aprova o pedido e o Novo post nasce com os slides, a legenda e a automação NEWS; o post leva o projeto', async () => {
    const [a] = await q("SELECT * FROM news_items WHERE status = 'aprovada'");
    await auto.setLinks({ newsletter: 'https://newsletter.exemplo.com/assinar' });
    await as.gestao.act(`/social/noticias/carrossel/${a.request_id}/chamada`, { chamada: 'newsletter' }, { from: `/social/noticias/carrossel/${a.request_id}` }); // a newsletter continua como opção
    let r = await as.gestao.act(`/social/noticias/carrossel/${a.request_id}/agendar`, {}, { from: `/social/noticias/carrossel/${a.request_id}` });
    assert.equal(r.location, `/social/novo?noticia=${a.request_id}`);
    const ids = (await q('SELECT id FROM episode_covers WHERE request_id = $1 ORDER BY position', [a.request_id])).map((x) => x.id);
    const t = (await as.gestao.get(r.location)).text;
    assert.match(t, new RegExp(`value="${ids.join(',')}"[^>]*checked`), 'o carrossel já vem escolhido');
    assert.match(t, /value="NEWS"/); assert.match(t, /Comente NEWS e receba no direct o link da newsletter/); assert.match(t, /\{newsletter\}/);
    r = await as.gestao.act('/social/publicar', {
      tipo: 'carrossel', cover_ids: ids.join(','), platforms: 'instagram', title: 'SUS e o teste de HPV', description: 'O SUS vai oferecer o teste.', confirmar: '1',
      cta_on: '1', cta_instagram: 'Comente NEWS e receba no direct o link da newsletter do pulso.news.', auto_on: '1', auto_palavra: 'NEWS', auto_dias: '7', auto_mensagem: 'Aqui está: {newsletter}',
    }, { from: '/social/novo' });
    assert.equal(r.status, 302);
    const [pub] = await q('SELECT * FROM episode_publications ORDER BY id DESC LIMIT 1');
    assert.equal(pub.media, 'carrossel'); assert.equal(pub.project_id, 1, 'sem episódio, o projeto fica na publicação'); assert.deepEqual(pub.cover_ids, ids);
    const [rule] = await q('SELECT * FROM social_rules WHERE publication_id = $1', [pub.id]);
    assert.ok(rule, 'automação NEWS criada');
    assert.match(JSON.stringify(rule), /NEWS/);
    assert.equal(auto.render('Aqui está: {newsletter}', { linkSet: await auto.links(1) }), 'Aqui está: https://newsletter.exemplo.com/assinar');
    assert.equal(auto.render('Linha 1\nAqui: {newsletter}', { linkSet: {} }), 'Linha 1', 'sem link, a linha some');
  });

  it('com o post feito, refazer é recusado; o pedido e a publicação aparecem nas telas de sempre', async () => {
    const [a] = await q("SELECT * FROM news_items WHERE status = 'aprovada'");
    const [pub] = await q('SELECT * FROM episode_publications ORDER BY id DESC LIMIT 1');
    assert.equal(pub.status, 'simulado', 'modo de teste: só simulado, refazer ainda pode');
    await q("UPDATE episode_publications SET status = 'agendado', scheduled_at = now() + interval '1 day' WHERE id = $1", [pub.id]);
    await assert.rejects(news.approve(a, { model: 'boletim', version: 'curta', userId: null }), /já está num post/);
    for (const url of ['/conteudo', '/conteudo?vista=pedidos', `/conteudo/pedidos/${a.request_id}`, `/social/publicacoes/${pub.id}`, '/conteudo?vista=agenda', '/social/publicacoes', '/calendario']) {
      const r = await as.gestao.get(url);
      assert.equal(r.status, 200, url);
    }
    assert.match((await as.gestao.get(`/social/publicacoes/${pub.id}`)).text, /SUS e o teste de HPV/);
  });

  it('Destaque sai como post único; a produtora manda para a revisão da gestão, que aprova', async () => {
    const [b] = await q("SELECT * FROM news_items WHERE status = 'descartada'");
    await news.discard(b, null, true);
    await news.approve(await news.get(b.id), { model: 'destaque', version: 'completa', userId: null });
    assert.equal((await news.get(b.id)).version, 'curta', 'post único: a versão não se aplica');
    const out = await news.generate(b.id);
    assert.equal(out.slides, 1, 'só a capa');
    assert.match((await as.gestao.get(`/social/noticias/carrossel/${out.requestId}`)).text, /Post único/);
    const ag = await as.prod.act(`/social/noticias/carrossel/${out.requestId}/agendar`, {}, { from: `/social/noticias/carrossel/${out.requestId}` });
    assert.match(ag.location || '', /\/social\/novo\?noticia=/, 'post único também vai para o Novo post');
    const ids = (await q('SELECT id FROM episode_covers WHERE request_id = $1 ORDER BY position', [out.requestId])).map((x) => x.id);
    const novo = (await as.prod.get(`/social/novo?noticia=${out.requestId}`)).text;
    assert.match(novo, new RegExp(`name="cover_ids" value="${ids[0]}"[^>]*checked`), 'abre como Post com a imagem escolhida');
    const r = await as.prod.act('/social/publicar', { tipo: 'imagem', cover_ids: String(ids[0]), platforms: 'instagram', title: 'Vacina', description: 'Legenda da vacina.' }, { from: '/social/novo' });
    assert.equal(r.status, 302);
    const [pub] = await q('SELECT * FROM episode_publications ORDER BY id DESC LIMIT 1');
    assert.equal(pub.status, 'revisao'); assert.equal(pub.project_id, 1);
    const ok = await as.gestao.act(`/social/publicacoes/${pub.id}/aprovar`, {}, { from: `/social/publicacoes/${pub.id}` });
    assert.ok([200, 302].includes(ok.status));
    assert.notEqual((await q('SELECT status FROM episode_publications WHERE id = $1', [pub.id]))[0].status, 'revisao');
  });

  it('buscas manuais têm limite por dia', async () => {
    for (let i = 0; i < news.MANUAL_PER_DAY; i += 1) await h.db.query("INSERT INTO jobs (kind, ref_id, payload, status) VALUES ('noticia_busca', 1, '{}', 'done')");
    const r = await as.gestao.act('/social/noticias/buscar', {}, { from: '/social/noticias' });
    assert.equal(r.status, 302);
    assert.equal((await q("SELECT count(*)::int AS n FROM jobs WHERE kind = 'noticia_busca' AND status = 'queued'"))[0].n, 0, 'passou do limite: nada entra na fila');
  });

  it('sem a chave do Claude a tela avisa e não deixa aprovar', async () => {
    config.anthropicConfigured = false;
    try {
      const t = (await as.gestao.get('/social/noticias?dia=2026-12-21')).text;
      assert.match(t, /falta a chave da IA/);
      await assert.rejects(news.fetchDay(1, { day: '2026-12-23' }), /falta a chave/);
    } finally { config.anthropicConfigured = true; }
  });

  it('foto da matéria: card de texto fica de fora, crédito vem da página e agência restrita não entra', async () => {
    assert.equal(await news.isGraphic(CARD), true, 'card com fundo de uma cor só');
    assert.equal(await news.isGraphic(PHOTO), false);
    assert.equal(page.creditOf('<meta name="twitter:image:alt" content="Rio (RJ) – A gestante fala. Foto: Fernando Frazão/Agência Brasil" />'), 'Fernando Frazão/Agência Brasil');
    assert.equal(page.creditOf('<figcaption class="credito-foto">© Gustavo Gloria/MS</figcaption>'), 'Gustavo Gloria/MS');
    assert.equal(page.restricted('REUTERS/Arlette Bashizi/Proibida reprodução'), true);
    assert.equal(page.restricted('Reprodução/TV Globo'), true, 'imagem tirada da TV');
    assert.equal(page.restricted('Fernando Frazão/Agência Brasil'), false);
    assert.equal(page.restricted('Divulgação/Ministério da Saúde'), false);
    const [cover] = nd.buildCarousel('destaque', { headline: 'T', kicker: 'K', source: 'Agência Brasil', credit: 'Fernando Frazão/Agência Brasil', photo: { ref: 'p', w: 10, h: 10 } });
    assert.equal(cover.spec.layers.find((l) => l.id === 'fonte').text, 'Fonte: Agência Brasil · Foto: Fernando Frazão');
    // foto 2:1 no Destaque (mostra 40% da largura): rosto principal no meio, outro na ponta direita
    const crop = (faces) => nd.buildCarousel('destaque', { headline: 'T', kicker: 'K', source: 'S', photo: { ref: 'p', w: 1600, h: 800, faces } })[0].spec.layers.find((l) => l.id === 'foto');
    const seen = (c, f) => { const cx = -c.img.x / c.img.w; return f.x >= cx - 1e-6 && f.x + f.w <= cx + c.w / c.img.w + 1e-6; };
    const main = { x: 0.49, y: 0.23, w: 0.09, h: 0.2 }; const near = { x: 0.62, y: 0.3, w: 0.06, h: 0.15 }; const far = { x: 0.91, y: 0.12, w: 0.08, h: 0.16 };
    assert.ok(seen(crop([main, near]), main) && seen(crop([main, near]), near), 'os dois cabem: o corte pega os dois');
    assert.ok(seen(crop([main, far]), main), 'não cabem: o corte fica no maior');
  });

  it('sem chave da Anthropic, o Gemini busca (com o Google) e escreve; o Studio abre cada link e descarta o que não bate', async () => {
    const before = { a: config.anthropicConfigured, g: config.geminiConfigured, k: config.gemini.key };
    config.anthropicConfigured = false; config.geminiConfigured = true; config.gemini.key = 'g-test';
    try {
      assert.equal(await news.aiOn(), true);
      const r = await news.fetchDay(1, { day: '2026-12-24' });
      assert.equal(r.found, 1, 'link 404, link de outro assunto e matéria velha ficam de fora');
      const [n] = await q("SELECT * FROM news_items WHERE day = '2026-12-24'");
      assert.equal(n.url, MALARIA); assert.ok(n.image_url, 'a foto já vem da página');
      assert.deepEqual(sentGemini[0].tools, [{ google_search: {} }]);
      await news.approve(n, { model: 'manchete', version: 'completa', userId: null });
      const out = await news.generate(n.id);
      assert.equal(out.slides, 5);
      const write = sentGemini.find((b) => b.generationConfig?.responseMimeType === 'application/json');
      assert.equal(write.generationConfig.responseSchema.type, 'OBJECT');
      assert.ok(!JSON.stringify(write.generationConfig.responseSchema).includes('additionalProperties'));
      const uses = await q("SELECT feature FROM ai_usage WHERE feature IN ('noticias_busca', 'noticias_carrossel') AND provider = 'gemini'");
      assert.equal(uses.length, 5, 'as duas buscas, a segunda leitura de cada uma e a escrita');
    } finally { config.anthropicConfigured = before.a; config.geminiConfigured = before.g; config.gemini.key = before.k; }
  });

  it('linha dos profissionais: busca própria, chamada pelo episódio do assunto ou pelo canal, e trocar a chamada', async () => {
    const PRO = 'https://exemplo.com.br/robo-cirurgia'; const DUP = 'https://outro.com.br/sus-teste-hpv';
    const isPro = (b) => /só para quem trabalha na saúde/.test(JSON.stringify(b.system));
    let episodio = 12;
    lp.setFetcher(async (u) => (/\.jpg$/.test(u) ? { status: 200, headers: { 'content-type': 'image/jpeg' }, body: PHOTO, url: u } : {
      status: 200, headers: { 'content-type': 'text/html' }, url: u,
      body: Buffer.from(`<meta property="article:published_time" content="2027-02-01T08:00:00-03:00"><title>${u === PRO ? 'Robot performs remote brain surgery in China' : 'SUS amplia teste de HPV para 1.200 municípios'}</title><p>Texto da matéria.</p>`),
    }));
    reply = (b) => {
      if (!b.tools) { const w = writeReply(); w.content[0].text = JSON.stringify({ ...JSON.parse(w.content[0].text), episodio, gancho: 'O robô já opera. A conversa é sobre quem comanda.' }); return w; }
      if (!isPro(b)) return searchReply();
      const list = [
        { url: PRO, titulo: 'Robot performs remote brain surgery in China', titulo_pt: 'Robô faz cirurgia no cérebro a distância na China', fonte: 'Exemplo', publicada_em: '2027-02-01', resumo: 'x', por_que: 'x', editoria: 'Cirurgia', numero: '' },
        { url: DUP, titulo: 'SUS amplia teste de HPV para 1.200 municípios', fonte: 'Outro', publicada_em: '2027-02-01', resumo: 'x', por_que: 'x', editoria: 'x', numero: '' }];
      return { ...searchReply(), content: [{ type: 'web_search_tool_result', tool_use_id: 's', content: list.map((n) => ({ type: 'web_search_result', url: n.url, title: n.titulo, encrypted_content: 'e' })) }, { type: 'text', text: JSON.stringify({ noticias: list }) }] };
    };
    try {
      await q("DELETE FROM news_items WHERE request_id IS NULL OR day = '2026-12-21'"); // a saúde volta a achar a do HPV
      await news.fetchDay(1, { day: '2027-02-01' });
      const items = await q("SELECT * FROM news_items WHERE day = '2027-02-01' ORDER BY id");
      const pro = items.filter((n) => n.line === 'profissional');
      assert.ok(items.length && items.every((n) => n.cta_kind === 'youtube'), 'a chamada padrão é o canal');
      assert.deepEqual(pro.map((n) => n.title), ['Robô faz cirurgia no cérebro a distância na China', 'SUS amplia teste de HPV para 1.200 municípios'], 'confere pelo título original, mostra em português');
      assert.ok(!items.some((n) => n.line === 'saude' && /HPV/.test(n.title)), 'o fato que a linha dos profissionais trouxe não repete na outra');
      await q("INSERT INTO news_items (project_id, day, title, source, url) VALUES (1, '2027-02-01', 'Plano terá de cobrir exame', 'X', 'https://x.com.br/exame')"); // as duas linhas no dia: aparece o filtro
      const [g] = await q("INSERT INTO guests (name, email, project_id) VALUES ('Dra. Ana Lima', 'ana@x.com', 1) RETURNING id");
      const ep = async (n, title, status, url, guest = null) => (await q('INSERT INTO episodes (number, title, status, youtube_url, guest_id, project_id) VALUES ($1,$2,$3,$4,$5,1) RETURNING id', [n, title, status, url, guest]))[0].id;
      const e12 = await ep(12, 'Cirurgia robótica', 'publicado', 'https://youtu.be/doze', g.id); await ep(13, 'Ainda não saiu', 'gravado', null);
      await q("INSERT INTO episode_metadata (episode_id, suggestions) VALUES ($1, $2)", [e12, JSON.stringify({ resumo: 'Como o robô muda a rotina do cirurgião.', temas: ['robótica'] })]);
      // episódio da lista
      await news.approve(pro[0], { model: 'manchete', version: 'completa', userId: null });
      sent.length = 0;
      const out = await news.generate(pro[0].id);
      assert.match(sent[0].messages[0].content, /12: Cirurgia robótica \(com Dra\. Ana Lima\)\. Assunto: Como o robô muda a rotina do cirurgião\.\. robótica/); assert.doesNotMatch(sent[0].messages[0].content, /Ainda não saiu/);
      const last = async () => (await q('SELECT * FROM episode_covers WHERE request_id = $1 ORDER BY position DESC LIMIT 1', [out.requestId]))[0];
      assert.match(JSON.stringify((await last()).spec), /"EP12"/); assert.match(JSON.stringify((await last()).spec), /quem comanda/);
      await news.readyToPost(out.requestId);
      let d = await news.postDraft(out.requestId);
      assert.equal(d.keyword, 'EP12'); assert.equal(auto.withKeyword(d.cta, d.keyword), d.cta, 'a chamada já pede a palavra');
      assert.equal(auto.render(d.message, { linkSet: {} }), 'Oi, aqui está o episódio 12 do Pulso, com Dra. Ana Lima: https://youtu.be/doze', 'o link é o do episódio, não o do canal');
      // número fora da lista: canal
      episodio = 13; await news.approve(await news.get(pro[0].id), { model: 'manchete', version: 'completa', userId: null }); await news.generate(pro[0].id);
      assert.equal((await news.get(pro[0].id)).cta_kind, 'youtube', 'episódio que não está no ar não vira chamada');
      const word = (await last()).spec.layers.find((l) => l.id === 'palavra');
      assert.equal(word.text, 'YOUTUBE'); assert.ok(require('../src/services/covers').engine.layerBox(require('../src/services/covers').measureContext(), word).w <= 912, 'a palavra cabe na margem');
      // a pessoa troca pela tela, e refazer respeita
      const url = `/social/noticias/carrossel/${out.requestId}`;
      assert.match((await as.prod.get(url)).text, /Falta o link do canal do YouTube/);
      await as.prod.act(`${url}/chamada`, { chamada: 'episodio', episodio: String(e12) }, { from: url });
      assert.match((await as.prod.get(url)).text, /Comente EP12 e receba no direct/); assert.equal((await last()).label, 'Chamada EP12');
      await news.approve(await news.get(pro[0].id), { model: 'manchete', version: 'completa', userId: null }); await news.generate(pro[0].id);
      assert.equal((await news.get(pro[0].id)).cta_episode_id, e12, 'refazer não troca a escolha da pessoa');
      await assert.rejects(news.setCta(await news.get(pro[0].id), { kind: 'episodio', episodeId: 99999 }), /episódio publicado/);
      await news.readyToPost(out.requestId); d = await news.postDraft(out.requestId);
      assert.match((await as.gestao.get(`/social/novo?noticia=${out.requestId}`)).text, /value="EP12"/);
      assert.match((await as.prod.get('/social/noticias?dia=2027-02-01')).text, /data-value="profissional"/);
      // do comentário ao direct: a palavra do post leva o link do episódio; outro número não leva nada; YOUTUBE leva o canal
      await auto.setLinks({ newsletter: 'https://newsletter.exemplo.com/assinar', youtube_channel: 'https://www.youtube.com/@pulso' });
      const ids = (await q('SELECT id FROM episode_covers WHERE request_id = $1 ORDER BY position', [out.requestId])).map((x) => x.id);
      const comment = async (draft, ref, text) => {
        const [had] = await q("SELECT p.id FROM episode_publications p WHERE p.results @> $1::jsonb", [JSON.stringify([{ ref }])]);
        if (!had) {
          const r = await as.gestao.act('/social/publicar', { tipo: 'carrossel', cover_ids: ids.join(','), platforms: 'instagram', title: ref, description: 'x', confirmar: '1', cta_on: '1', cta_instagram: draft.cta, auto_on: '1', auto_palavra: draft.keyword, auto_dias: '7', auto_mensagem: draft.message }, { from: '/social/novo' });
          assert.match(r.location, /\/social\/publicacoes\/\d+/);
          await q('UPDATE episode_publications SET results = $2 WHERE id = $1', [r.location.split('/').pop(), JSON.stringify([{ platform: 'instagram', ref, post_id: ref }])]);
        }
        const [m] = await q("INSERT INTO social_inbox (provider, event, network, account_id, post_ref, platform_post_id, comment_id, author_username, text, payload) VALUES ('outstand', 'comment.received', 'instagram', '1', $1, $1, $2, 'seguidora', $3, '{}') RETURNING id, comment_id", [ref, `${ref}-${text}`, text]);
        await auto.handle({ ref_id: m.id });
        return (await q("SELECT reply, status FROM social_events WHERE external_id = $1 AND status <> 'ignorado'", [m.comment_id]))[0]?.reply || null;
      };
      assert.match(await comment(d, 'post-ep', 'ep 12 quero'), /https:\/\/youtu\.be\/doze/);
      assert.match(await comment(d, 'post-ep', '12'), /https:\/\/youtu\.be\/doze/);
      assert.equal(await comment(d, 'post-ep', 'atendo 12 pacientes'), null);
      await q('UPDATE episode_publications SET status = \'simulado\' WHERE cover_ids && $1::int[]', [ids]);
      await news.setCta(await news.get(pro[0].id), { kind: 'youtube' });
      assert.match(await comment(await news.postDraft(out.requestId), 'post-yt', 'Youtube'), /https:\/\/www\.youtube\.com\/@pulso/);
    } finally { reply = null; lp.setFetcher(site); }
  });

  it('o mesmo fato com outro título não repete na outra linha; se a comparação falhar, a busca vale assim mesmo', async () => {
    const A = 'Anvisa aprova ampliação de uso de medicamentos para pacientes pediátricos'; const B = 'Anvisa amplia uso de remédios para lúpus e hemofilia'; const C = 'Conselho de Medicina muda regra da telemedicina';
    const titles = { 'https://a.com.br/1': A, 'https://b.com.br/2': B, 'https://b.com.br/3': C };
    const list = (urls) => ({ ...searchReply(), content: [{ type: 'web_search_tool_result', tool_use_id: 's', content: urls.map((url) => ({ type: 'web_search_result', url, title: titles[url], encrypted_content: 'e' })) },
      { type: 'text', text: JSON.stringify({ noticias: urls.map((url) => ({ url, titulo: titles[url], fonte: 'X', publicada_em: '2027-03-01', resumo: `Resumo de ${url}`, por_que: 'x', editoria: 'x', numero: '' })) }) }] });
    lp.setFetcher(async (u) => ({ status: 200, headers: { 'content-type': 'text/html' }, url: u, body: Buffer.from(`<meta property="article:published_time" content="2027-03-01T08:00:00-03:00"><title>${titles[u]}</title><p>x</p>`) }));
    let answer; let asked;
    reply = (b) => {
      if (b.tools) return list(/só para quem trabalha na saúde/.test(JSON.stringify(b.system)) ? ['https://b.com.br/2', 'https://b.com.br/3'] : ['https://a.com.br/1']);
      asked = b.messages[0].content; return { ...writeReply(), content: [{ type: 'text', text: answer }] };
    };
    const run = async () => { await q("DELETE FROM news_items WHERE day = '2027-03-01'"); await news.fetchDay(1, { day: '2027-03-01', trigger: 'manual', force: true }); return (await q("SELECT title FROM news_items WHERE day = '2027-03-01' ORDER BY id")).map((n) => n.title); };
    try {
      answer = JSON.stringify({ repetidas: [{ nova: 1, antiga: 1 }, { nova: 2, antiga: 99 }] });
      assert.deepEqual(await run(), [B, C], 'sai a repetida (a dos profissionais é buscada antes); par com número que não existe é ignorado');
      assert.match(asked, /Resumo de https:\/\/a\.com\.br\/1/, 'compara também pelo resumo');
      answer = 'sem json';
      assert.deepEqual(await run(), [B, C, A]);
    } finally { reply = null; lp.setFetcher(site); }
  });

  it('segunda leitura: a genérica sai, a forte vem primeiro, e o cartão diz quem sente; se ela falhar, a busca vale como veio', async () => {
    const it4 = ['Casos de mpox sobem', 'Plano terá de cobrir exame', 'Piso da enfermagem sobe', 'Pulada pela IA'].map((title, i) => ({ title, source: 'X', summary: `r${i}`, why: 'da busca' }));
    let sys; let answer = JSON.stringify({ lidas: [
      { numero: 1, afeta: [], impacto: '', forca: 3 }, { numero: 2, afeta: ['paciente'], impacto: 'O exame passa a ser coberto.', forca: 2 },
      { numero: 3, afeta: ['empresa', 'profissional'], impacto: 'O salário sobe.', forca: 3 }, { numero: 99, afeta: ['paciente'], impacto: 'x', forca: 3 }] });
    reply = (b) => { sys = JSON.stringify(b.system); return { ...writeReply(), content: [{ type: 'text', text: answer }] }; };
    try {
      const saude = await news.sift(it4, 'saude');
      assert.deepEqual(saude.map((n) => n.title), ['Piso da enfermagem sobe', 'Plano terá de cobrir exame', 'Pulada pela IA'], 'sem ninguém afetado sai, mesmo com força alta');
      assert.deepEqual(saude[0].affects, ['profissional', 'empresa']); assert.equal(saude[0].why, 'O salário sobe.'); assert.equal(saude[2].why, 'da busca');
      assert.match(sys, /profissional desvalorizado/, 'o recorte vai na segunda leitura');
      assert.deepEqual((await news.sift(it4, 'profissional')).map((n) => n.title), ['Piso da enfermagem sobe', 'Pulada pela IA'], 'a que afeta só o paciente não entra na aba dos profissionais');
      answer = 'sem json';
      assert.equal((await news.sift(it4, 'saude')).length, 4);
    } finally { reply = null; }
    for (const s of Object.values(news.SYSTEMS)) assert.match(s, /não é um jornal de saúde geral/);
    assert.equal(news.affectsText({ affects: ['paciente', 'profissional', 'empresa'] }), 'paciente, profissional e empresa'); assert.equal(news.affectsText({}), '');
    const [n] = await q("INSERT INTO news_items (project_id, day, title, source, url, why, affects) VALUES (1, '2027-04-01', 'Piso sobe', 'X', 'https://x.com.br/piso', 'O salário sobe.', '{profissional,empresa}') RETURNING id");
    const html = (await as.gestao.get('/social/noticias?dia=2027-04-01')).text;
    assert.match(html, /<strong>Afeta profissional e empresa\.<\/strong> O salário sobe\./);
    await q('DELETE FROM news_items WHERE id = $1', [n.id]);
  });

  it('feeds dos veículos: matéria nova vai para a IA e o link dela vale; velha, sem data, fora do assunto ou já sugerida não', async () => {
    const feeds = require('../src/services/newsFeeds');
    const item = (t, link, date, d = '') => `<item><title><![CDATA[${t}]]></title><link>${link}</link><pubDate>${date}</pubDate><description>${d}</description></item>`;
    const xml = `<rss><channel><title>Site</title>${item('Glosa cai &#8211; clínicas recebem mais', 'https://medicinasa.com.br/glosa/', 'Tue, 01 Jun 2027 10:00:00 +0000', '&lt;p&gt;Resumo&lt;/p&gt;')}${item('Velha', 'https://medicinasa.com.br/velha', 'Tue, 01 Jan 2026 10:00:00 +0000')}${item('Sem data', 'https://medicinasa.com.br/x', '')}${item('Link ruim', 'javascript:alert(1)', 'Tue, 01 Jun 2027 10:00:00 +0000')}`;
    const since = Date.parse('2027-05-30T00:00:00Z'); const realNow = Date.now; Date.now = () => Date.parse('2027-06-01T12:00:00Z');
    try {
      const got = feeds.parse(xml, { source: 'Medicina S/A' }, since);
      assert.deepEqual(got.map((n) => [n.title, n.about, n.url]), [['Glosa cai – clínicas recebem mais', 'Resumo', 'https://medicinasa.com.br/glosa/']], 'item cortado no fim do arquivo não quebra');
      assert.equal(feeds.parse(xml, { source: 'JOTA', only: /tribut/ }, since).length, 0);
      const t0 = realNow(); feeds.parse('<item><title'.repeat(200000), { source: 'X' }, since); assert.ok(realNow() - t0 < 1500, 'feed hostil não prende o processo');
      let asked;
      lp.setFetcher(async (u) => {
        if (/medicinasa\.com\.br\/feed/.test(u)) return { status: 200, headers: {}, body: Buffer.from(`${xml}</channel></rss>`), url: u };
        if (/medicinasa\.com\.br\/glosa/.test(u)) return { status: 200, headers: { 'content-type': 'text/html' }, url: u, body: Buffer.from('<meta property="article:published_time" content="2027-06-01T07:00:00-03:00"><title>Glosa cai: clínicas recebem mais</title><p>x</p>') };
        throw new Error('fora do ar');
      });
      reply = (b) => {
        if (!b.tools) return { ...writeReply(), content: [{ type: 'text', text: JSON.stringify({ lidas: [{ numero: 1, afeta: ['empresa'], impacto: 'A clínica recebe mais.', forca: 3 }], repetidas: [] }) }] };
        if (/só para quem trabalha na saúde/.test(JSON.stringify(b.system))) asked = b.messages[0].content; const r = searchReply();
        r.content = [r.content[1], { type: 'text', text: JSON.stringify({ noticias: [{ url: 'https://medicinasa.com.br/glosa/', titulo: 'Glosa cai: clínicas recebem mais', fonte: 'Medicina S/A', publicada_em: '2027-06-01', resumo: 'r', por_que: 'p', editoria: 'Planos', numero: '' }] }) }]; return r;
      };
      await news.fetchDay(1, { day: '2027-06-01', trigger: 'manual', force: true });
      assert.match(asked, /Glosa cai – clínicas recebem mais \(Medicina S\/A\)/); assert.match(asked, /junho 2027/);
      const rows = await q("SELECT title, line, affects, why FROM news_items WHERE day = '2027-06-01'");
      assert.deepEqual(rows, [{ title: 'Glosa cai: clínicas recebem mais', line: 'profissional', affects: ['empresa'], why: 'A clínica recebe mais.' }], 'o link do feed vale mesmo fora da busca, e a dos profissionais vem primeiro');
      await news.fetchDay(1, { day: '2027-06-01', trigger: 'manual', force: true });
      assert.doesNotMatch(asked, /medicinasa\.com\.br\/glosa/, 'a já sugerida não volta na lista');
    } finally { Date.now = realNow; reply = null; lp.setFetcher(site); await q("DELETE FROM news_items WHERE day = '2027-06-01'"); }
  });

  it('mapa de notícias (sitemap) vale como feed, e o estudo do PubMed entra pela consulta oficial, no máximo dois por dia', async () => {
    const feeds = require('../src/services/newsFeeds');
    const map = '<urlset><url><loc>https://www.cnnbrasil.com.br/saude/ia-le-exame/</loc><news:news><news:publication_date>2027-07-01T09:00:00Z</news:publication_date><news:title>IA lê exame</news:title></news:news></url><url><loc>https://www.cnnbrasil.com.br/esportes/gol/</loc><news:news><news:publication_date>2027-07-01T09:00:00Z</news:publication_date><news:title>Gol do paciente</news:title></news:news></url></urlset>';
    const cnn = feeds.FEEDS.find((f) => f.source === 'CNN Brasil');
    const article = (id) => `<PubmedArticle><PMID Version="1">${id}</PMID><Journal><ISOAbbreviation>JAMA</ISOAbbreviation></Journal><ArticleTitle>AI study <i>number</i> ${id}.</ArticleTitle><Abstract><AbstractText Label="CONCLUSIONS">Finding ${id}.</AbstractText><CopyrightInformation>(c) X</CopyrightInformation></Abstract><PubMedPubDate PubStatus="entrez"><Year>2027</Year><Month>6</Month><Day>30</Day></PubMedPubDate></PubmedArticle>`;
    assert.equal(feeds.papers('<PubmedArticle><PMID>1</PMID></PubmedArticle>').length, 0, 'sem título, resumo ou data, não vale');
    assert.ok(feeds.isPaper('https://pubmed.ncbi.nlm.nih.gov/11/')); assert.ok(!feeds.isPaper('https://pubmed.ncbi.nlm.nih.gov.x.com/11/'));
    const opened = []; const realNow = Date.now; Date.now = () => Date.parse('2027-07-01T12:00:00Z');
    lp.setFetcher(async (u) => {
      opened.push(u); const ok = (body) => ({ status: 200, headers: {}, body: Buffer.from(body), url: u });
      if (/esearch/.test(u)) return ok('{"esearchresult":{"idlist":["11","12","13","x;y"]}}');
      if (/efetch/.test(u)) return ok(u.split('id=')[1].split(',').map(article).join(''));
      throw new Error('fora do ar');
    });
    reply = (b) => {
      if (!b.tools) return { ...writeReply(), content: [{ type: 'text', text: JSON.stringify({ lidas: [11, 12, 13].map((_, i) => ({ numero: i + 1, afeta: ['profissional'], impacto: 'Muda a conduta.', forca: 2 })), repetidas: [] }) }] };
      const r2 = searchReply(); r2.content = [r2.content[1], { type: 'text', text: JSON.stringify({ noticias: /só para quem trabalha/.test(JSON.stringify(b.system)) ? [11, 12, 13].map((id) => ({ url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, titulo: `AI study number ${id}`, titulo_pt: `Manchete ${id}`, fonte: 'PubMed', publicada_em: '2020-01-01', resumo: 'r', por_que: 'p', editoria: 'IA', numero: '' })) : [] }) }]; return r2;
    };
    try {
      assert.deepEqual(feeds.parse(map, cnn, Date.parse('2027-06-30T00:00:00Z')).map((n) => n.title), ['IA lê exame'], 'só a editoria de saúde');
      await news.fetchDay(1, { day: '2027-07-01', trigger: 'manual', force: true });
      const rows = await q("SELECT title, source, to_char(published_at, 'YYYY-MM-DD') AS dia FROM news_items WHERE day = '2027-07-01' ORDER BY id");
      assert.deepEqual(rows, [{ title: 'Manchete 11', source: 'JAMA', dia: '2027-06-30' }, { title: 'Manchete 12', source: 'JAMA', dia: '2027-06-30' }], 'revista e data são as da consulta');
      assert.ok(opened.some((u) => /efetch.*id=11,12,13$/.test(u)), 'número que não é número não vai na consulta');
      assert.match((await news.articlePage('https://pubmed.ncbi.nlm.nih.gov/11/')).text, /JAMA\nFinding 11\.$/);
      assert.ok(!opened.some((u) => /pubmed\.ncbi/.test(u)), 'a página do PubMed, que recusa robô, nunca é aberta');
    } finally { Date.now = realNow; reply = null; lp.setFetcher(site); await q("DELETE FROM news_items WHERE day = '2027-07-01'"); }
  });

  it('uma das duas buscas falha: a outra vale e a tela avisa', async () => {
    reply = (b) => (/só para quem trabalha na saúde/.test(JSON.stringify(b.system)) ? { ...searchReply(), content: [{ type: 'text', text: 'sem json' }] } : searchReply());
    try {
      await news.fetchDay(1, { day: '2027-02-02' });
      const [run] = await q("SELECT * FROM news_runs WHERE day = '2027-02-02'");
      assert.equal(run.status, 'pronta'); assert.match(run.error, /Profissionais da saúde/);
    } finally { reply = null; }
  });

  it('palavra com número de episódio: aceita as formas de escrever e não pega outro número', () => {
    const { has } = require('../src/services/social');
    for (const t of ['EP12', 'ep 12', 'Ep.012 por favor', '12', 'quero o episódio 12']) assert.equal(has(t, ['EP12']), true, t);
    for (const t of ['EP120', 'atendo 12 pacientes', 'atendo 120', 'step 12', 'ep 1']) assert.equal(has(t, ['EP12']), false, t);
  });

  it('foto pequena: acha a versão maior na matéria; sem ela, o destaque usa a foto só no alto', () => {
    assert.equal(nd.tooSmall('destaque', { w: 800, h: 421 }), false, 'o destaque usa a foto pequena só no alto');
    const [small] = nd.buildCarousel('destaque', { headline: 'T', kicker: 'K', source: 'S', photo: { ref: 'p', w: 800, h: 421 } });
    assert.ok(small.spec.layers.find((l) => l.id === 'foto').h < 1350, 'foto pequena não estica até o pé da capa');
    assert.equal(nd.tooSmall('destaque', { w: 400, h: 250 }), true, 'pequena demais: fica de fora');
    assert.equal(nd.tooSmall('boletim', { w: 800, h: 421 }), false, 'na moldura do boletim cabe');
    const html = '<meta property="og:image" content="https://x.gov.br/n/@@images/image-800.jpeg"><meta property="og:image:width" content="800"><meta property="og:image:height" content="421">'
      + '<img src="/n/@@images/image-4096.jpeg" width="4096" height="2160" srcset="/n/@@images/image-1600.jpeg 1600w, /n/@@images/image-2048.jpeg 2048w"><img src="/logo.png" width="300" height="80">';
    assert.equal(page.bestImage(html, 'https://x.gov.br/n'), 'https://x.gov.br/n/@@images/image-1600.jpeg', 'a mesma foto, maior, achada no corpo da matéria');
  });

  it('um número em destaque por post', () => {
    const out = news.oneNumber([{ number: '53', title: 'casos' }, { number: '3.291', title: 'no Brasil' }, { number: '24h', title: 'prazo' }]);
    assert.deepEqual(out.map((x) => x.number), ['', '3.291', '']);
    assert.equal(out[0].title, 'casos', 'a frase continua como título');
  });

  it('título da página: a editoria, a capa do site e a página de erro não passam por matéria', () => {
    const ai = 'Ministério da Saúde anuncia vacina nova contra a dengue para adolescentes';
    for (const t of ['Saúde | G1', 'Agência Brasil', 'Página não encontrada - Ministério da Saúde', 'Ministério da Saúde', '', null]) assert.equal(page.sameStory(t, ai), false, String(t));
    assert.equal(page.sameStory('Vacina nova contra a dengue chega a adolescentes, anuncia ministério | G1', ai), true);
    assert.equal(page.isHome('https://g1.globo.com/'), true); assert.equal(page.isHome('https://g1.globo.com/saude/noticia/x.ghtml'), false);
  });

  it('data da matéria: ISO, dd/mm/aaaa, <time> e JSON-LD; sem data na página vale a da IA; sem nenhuma, não entra', async () => {
    const d = (h) => page.publishedOf(h)?.toISOString().slice(0, 10) || null;
    assert.equal(d('<meta content="2026-12-10T10:00:00-03:00" property="article:published_time">'), '2026-12-10', 'content antes de property');
    assert.equal(d('<meta name="date" content="10/12/2026 às 09h30">'), '2026-12-10', 'dia antes do mês');
    assert.equal(d('<time class="x" datetime="2026-12-10">10 dez</time>'), '2026-12-10');
    assert.equal(d('<script type="application/ld+json">{"datePublished": "2026-12-10T08:00:00Z"}</script>'), '2026-12-10');
    assert.equal(d('<meta name="date" content="ontem">'), null);
    const url = 'https://agenciabrasil.ebc.com.br/saude/noticia/2026-12/sus-teste-hpv'; const title = 'SUS amplia teste de HPV para 1.200 municípios';
    const n = async (published_at) => (await news.checkPages([{ url, title, published_at }], '2026-12-21')).length;
    assert.equal(await n('2026-12-20T12:00:00-03:00'), 1); assert.equal(await n('2025-03-10T12:00:00-03:00'), 0); assert.equal(await n(null), 0);
    assert.equal((await news.checkPages([{ url: 'https://agenciabrasil.ebc.com.br/', title, published_at: '2026-12-21T12:00:00-03:00' }], '2026-12-21')).length, 0, 'capa do site');
  });

  it('crédito: reconhece os formatos dos sites e barra a foto restrita em qualquer deles', () => {
    const cap = (t) => page.read(`<figcaption>${t}</figcaption>`, 'https://x.com/a');
    for (const t of ['Dado Ruvic - 10.mar.2021/Reuters', 'Crédito, Getty Images', 'Reprodução/TV Globo', 'Créditos: AFP', 'Foto de Dado Ruvic/Reuters', 'Foto: Rebecca Blackwell/AP', 'Foto: Reprodu&ccedil;&atilde;o/Instagram', '© REUTERS/Arlette Bashizi/Proibida reprodução']) assert.ok(cap(t).blocked, t);
    assert.match(cap(`${'Remédio usado no tratamento de uma doença rara em crianças pequenas, '.repeat(2)}visto em um hospital de São Paulo (Reuters)`).blocked, /Reuters/, 'o aviso mostra a agência mesmo em legenda longa');
    for (const [t, c] of [['Rovena Rosa/Agência Brasil', 'Rovena Rosa/Agência Brasil'], ['Posto de saúde em Brasília. Foto: Marcelo Camargo/Agência Brasil', 'Marcelo Camargo/Agência Brasil'], ['Imagem: médico aplica vacina em criança no posto', ''], ['Clínica de reprodução assistida em São Paulo', ''], ['Equipe da UPA no CAPS', '']]) { assert.equal(cap(t).credit, c, t); assert.equal(cap(t).blocked, '', t); }
    assert.equal(page.creditOf(`<meta property="og:image:alt" content="Copo d'água > meio cheio. Foto: Ana Sá/MS">`), 'Ana Sá/MS', 'apóstrofo e > dentro das aspas');
  });

  it('foto maior: só a mesma foto; a de outra matéria da página não entra, e lazy ou http caem na og:image', () => {
    const og = '<meta property="og:image" content="https://s.com/img/posto-saude-800x450.jpg"><meta property="og:image:width" content="800">';
    const b = (h) => page.bestImage(og + h, 'https://s.com/a');
    assert.equal(b('<img src="/img/jogador-gol.jpg" width="1920" height="1080">'), 'https://s.com/img/posto-saude-800x450.jpg');
    assert.equal(b('<img src="/img/posto-saude-1920x1080.jpg" width="1920" height="1080">'), 'https://s.com/img/posto-saude-1920x1080.jpg');
    assert.equal(b('<img src="data:image/gif;base64,R0" width="1920" height="1080">'), 'https://s.com/img/posto-saude-800x450.jpg');
  });

  it('página hostil não prende o processo', () => {
    const t = Date.now();
    for (const h of ['<p>'.repeat(130000), '<meta x '.repeat(60000), '<img src="'.repeat(60000), '<'.repeat(600000)]) { page.read(h, 'https://x.com/a'); page.publishedOf(h); lp.parse(h, 'https://x.com/a'); }
    assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
  });

  it('a rotina retoma busca que parou no meio e repete a que falhou, até 3 vezes; a tela libera e o erro não sai cru', async () => {
    const day = '2026-12-28'; const now = new Date('2026-12-28T12:00:00Z'); const run = async () => (await q('SELECT * FROM news_runs WHERE day = $1', [day]))[0];
    const age = () => q("UPDATE news_runs SET started_at = now() - interval '1 hour', finished_at = now() - interval '1 hour' WHERE day = $1", [day]);
    await q("INSERT INTO news_runs (project_id, day, status, attempts, started_at) VALUES (1, $1, 'buscando', 1, now() - interval '1 hour')", [day]);
    assert.equal((await news.day([1], day)).run.status, 'erro', 'a tela não fica presa em "buscando"');
    reply = () => ({ ...writeReply(), content: [{ type: 'text', text: 'não consegui' }] });
    try {
      assert.equal((await news.tick(now)).length, 1, 'retoma a que parou');
      let r = await run(); assert.equal(r.status, 'erro', 'resposta ilegível é falha'); assert.equal(r.attempts, 2); assert.equal(r.error, 'A IA não respondeu no formato esperado.');
      assert.equal((await news.tick(now)).length, 0, 'espera 20 minutos'); await age();
      assert.equal((await news.tick(now)).length, 1); await age();
      assert.equal((await news.tick(now)).length, 0, 'três tentativas no máximo');
      assert.ok((await q("SELECT count(*)::int AS n FROM notifications WHERE title = 'A busca de notícias de hoje falhou'"))[0].n > 0, 'a equipe fica sabendo');
      assert.equal(news.parseList('{"noticias":[null,{"url":"x"}]}').length, 1, 'item inválido não derruba a lista');
    } finally { reply = null; }
  });

  it('trabalho que morre sem tentativas avisa: o post não fica "gerando" para sempre', async () => {
    const [a] = await q("SELECT id FROM news_items WHERE status = 'aprovada' LIMIT 1");
    await q("UPDATE news_items SET gen_status = 'gerando' WHERE id = $1", [a.id]);
    await q("INSERT INTO jobs (kind, ref_id, payload, status, attempts, max_attempts, heartbeat_at, started_at) VALUES ('noticia_carrossel', $1, '{}', 'running', 2, 2, now() - interval '10 minutes', now() - interval '10 minutes')", [a.id]);
    await require('../src/services/jobs').recoverStuck();
    assert.equal((await q('SELECT gen_status FROM news_items WHERE id = $1', [a.id]))[0].gen_status, 'erro');
  });

  it('refazer que falha no meio mantém as imagens antigas; post com nova tentativa marcada ou devolvido trava', async () => {
    const [n] = await q("SELECT * FROM news_items WHERE day = '2026-12-24'"); const store = require('../src/services/coverStore');
    const ids = async () => (await q('SELECT id FROM episode_covers WHERE request_id = $1 ORDER BY id', [n.request_id])).map((x) => x.id);
    const before = await ids(); const insert = store.insertCover; let k = 0;
    store.insertCover = async (...a) => { k += 1; if (k === 3) throw new Error('disco cheio'); return insert(...a); };
    try { await assert.rejects(news.generate(n.id), /disco cheio/); } finally { store.insertCover = insert; }
    assert.deepEqual(await ids(), before);
    await news.generate(n.id);
    const after = await ids(); assert.equal(after.length, before.length); assert.ok(!after.some((x) => before.includes(x)));
    const [p] = await q("INSERT INTO episode_publications (title, media, status, platforms, cover_ids, project_id) VALUES ('Malária', 'carrossel', 'erro', ARRAY['instagram'], $1, 1) RETURNING id", [after]);
    assert.equal(await news.inPost(n.request_id), false);
    await q("UPDATE episode_publications SET retry_at = now() + interval '5 minutes' WHERE id = $1", [p.id]); assert.equal(await news.inPost(n.request_id), true);
    await q("UPDATE episode_publications SET retry_at = NULL, status = 'recusado' WHERE id = $1", [p.id]); assert.equal(await news.inPost(n.request_id), true);
    await q("INSERT INTO social_comments (network, comment_id, publication_id, author_username, text, status, commented_at) VALUES ('instagram', 'c-news', $1, 'ana', 'NEWS', 'equipe', now())", [p.id]);
    const total = async (pids) => Object.values(await require('../src/services/commentReplies').counts({ pids })).reduce((x, y) => x + y, 0);
    assert.ok(await total([1]) > 0, 'o comentário do post de notícia aparece no recorte do projeto'); assert.equal(await total([999]), 0);
  });

  it('os modelos montam a capa, o miolo e a chamada (Destaque: só a capa), com e sem foto', () => {
    assert.deepEqual(Object.keys(nd.MODELS), ['manchete', 'boletim', 'destaque']);
    for (const model of Object.keys(nd.MODELS)) {
      for (const photo of [null, { ref: 'p', w: 1600, h: 1000 }]) {
        const slides = nd.buildCarousel(model, { headline: 'Título curto da notícia', kicker: 'Saúde', source: 'Agência Brasil', date: '21.12.2026', number: '37%', slides: [{ label: 'O que aconteceu', text: 'Texto do slide.' }], photo });
        assert.equal(slides.length, nd.MODELS[model].single ? 1 : 3);
        assert.ok(slides.every((s) => s.spec.width === 1080 && s.spec.height === 1350));
        assert.deepEqual(slides[0].issues, []);
      }
    }
  });
});
