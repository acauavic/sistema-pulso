const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../src/config');
const projects = require('../src/services/projects');
const nl = require('../src/services/newsletter');
const issues = require('../src/services/newsletterIssues');
const send = require('../src/services/newsletterSend');
const engine = require('../src/services/mailEngines/ses');

// A newsletter no Studio: quem pode o quê, e o caminho inteiro de uma edição (montar, revisar, aprovar, enviar, resultado).
describe('newsletter: o painel', () => {
  let app; let gestao; let produtora; let editor; const oldHost = config.blogHost;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = (sql, p) => q(sql, p).then((r) => r[0]);
  const enter = async (email) => { const c = h.client(app.base); await c.login(email); return c; };
  const json = async (c, path, form) => { const r = await c.req('POST', path, { form, headers: { 'x-csrf-token': await c.csrf('/blog/newsletter'), accept: 'application/json' } }); let body = null; try { body = JSON.parse(r.text); } catch { body = { html: r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300) }; } return { status: r.status, body }; };
  const subscriber = async (email) => { const r = await nl.subscribe({ projectId: 1, email, source: 'pagina' }); await nl.confirm(r.sub); return nl.get(r.sub.id); };

  before(async () => {
    await h.resetDb(); app = await h.startServer(); config.blogHost = 'blog.pulso.test'; await projects.refresh(true);
    await h.createUser({ name: 'Gestora', email: 'gestao@t.com', role: 'gestao' }); await h.createUser({ name: 'Yasmin', email: 'produtora@t.com', role: 'produtora' }); await h.createUser({ name: 'Adriel', email: 'editor@t.com', role: 'editor_video' });
    gestao = await enter('gestao@t.com'); produtora = await enter('produtora@t.com'); editor = await enter('editor@t.com');
    await one("INSERT INTO blog_posts (project_id, slug, title, deck, body, practice, line, status, published_at) VALUES (1, 'teste-de-hpv', 'SUS amplia o teste de HPV', 'O exame passa a valer em todo o país.', 'Texto da matéria.', '- Muda o rastreio.', 'saude', 'no_ar', now()) RETURNING *");
    await one("INSERT INTO blog_posts (project_id, slug, title, deck, body, line, status, published_at) VALUES (1, 'piso-da-enfermagem', 'Piso da enfermagem tem novo prazo', 'O repasse muda em janeiro.', 'Texto.', 'profissional', 'no_ar', now()) RETURNING id");
  });
  after(async () => { config.blogHost = oldHost; await app.close(); await h.db.close(); });

  it('cada função alcança só o que a permissão dela dá', async () => {
    assert.equal((await editor.get('/blog/newsletter')).status, 403, 'o editor não vê a newsletter');
    assert.equal((await produtora.get('/blog/newsletter')).status, 200); assert.equal((await produtora.get('/blog/newsletter/crescimento')).status, 200);
    assert.equal((await produtora.get('/blog/newsletter/assinantes')).status, 403, 'a lista de e-mails é só da gestão'); assert.equal((await produtora.get('/blog/newsletter/envio')).status, 403);
    assert.equal((await produtora.get('/blog/newsletter/assinantes.csv')).status, 403);
    const page = await gestao.get('/blog/newsletter'); assert.equal(page.status, 200); assert.match(page.text, /Nova edição/); assert.match(page.text, /modo de teste/);
    for (const p of ['/blog/newsletter/assinantes', '/blog/newsletter/crescimento', '/blog/newsletter/envio']) assert.equal((await gestao.get(p)).status, 200, p);
    assert.match((await gestao.get('/blog')).text, /href="\/blog\/newsletter"/, 'a aba aparece no Blog');
    assert.ok(!/href="\/blog\/newsletter\/envio"/.test((await produtora.get('/blog/newsletter')).text), 'a produtora não vê a aba Envio');
  });

  it('montar, revisar, testar, aprovar, enviar e ver o resultado', async () => {
    const made = await produtora.act('/blog/newsletter', { modelo: 'noticias' }, { from: '/blog/newsletter' });
    assert.equal(made.status, 302); const id = Number(made.location.match(/\/blog\/newsletter\/(\d+)/)[1]);
    const edit = await produtora.get(`/blog/newsletter/${id}`); assert.equal(edit.status, 200);
    assert.match(edit.text, /data-nl-editor/); assert.match(edit.text, /data-nl-add="apoio"/); assert.match(edit.text, /SUS amplia o teste de HPV/); assert.match(edit.text, /static\/newsletter\.js/);
    assert.ok(!/ style="/.test(edit.text.replace(/<template[^]*?<\/template>/g, '')), 'a tela do painel não leva estilo na própria tag');

    // salvar sozinho: o que a tela manda volta limpo, com os blocos que o sistema conhece
    const i0 = await issues.get(id);
    const blocks = [...i0.blocks, { id: 'bnovo001', tipo: 'texto', titulo: 'Recado da redação', texto: 'Um parágrafo escrito à mão.' }, { id: 'bruim', tipo: 'inventado', texto: 'x' }];
    const saved = await json(produtora, `/blog/newsletter/${id}/salvar`, { assunto: 'O que mudou na saúde esta semana', previa: 'HPV no SUS e o piso da enfermagem', blocos: JSON.stringify(blocks) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.ok, true); assert.equal(saved.body.blocking, 0); assert.ok(saved.body.ids.includes('bnovo001')); assert.ok(!saved.body.ids.includes('bruim'));
    assert.equal((await json(produtora, `/blog/newsletter/${id}/salvar`, { blocos: '{quebrado' })).status, 400);
    // duas abas na mesma edição: quem salva em cima de uma versão antiga não apaga o que a outra fez
    const old = await json(produtora, `/blog/newsletter/${id}/salvar`, { assunto: 'Assunto da aba velha', versao: '2020-01-01T00:00:00.000Z' }); assert.equal(old.status, 409); assert.equal(old.body.conflict, true);
    assert.equal((await issues.get(id)).subject, 'O que mudou na saúde esta semana'); assert.equal((await json(produtora, `/blog/newsletter/${id}/salvar`, { assunto: 'O que mudou na saúde esta semana', versao: saved.body.versao })).status, 200);
    assert.equal((await json(editor, `/blog/newsletter/${id}/salvar`, { assunto: 'x' })).status, 403);

    // a prévia é um documento só dela, com regra própria (estilo na tag) e sem script
    const prev = await produtora.get(`/blog/newsletter/${id}/previa`); assert.equal(prev.status, 200);
    assert.match(prev.headers.get('content-security-policy'), /default-src 'none'/); assert.match(prev.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.match(prev.text, /Recado da redação/); assert.match(prev.text, /SUS amplia o teste de HPV/); assert.ok(!/<script/i.test(prev.text));
    assert.match((await produtora.get(`/blog/newsletter/${id}/previa?texto=1`)).text, /RECADO DA REDAÇÃO\nUm parágrafo escrito à mão/);

    // revisar: conferência, teste e comentário
    const rev = await produtora.get(`/blog/newsletter/${id}?aba=revisar`); assert.match(rev.text, /Conferência automática/); assert.match(rev.text, /Aprovar edição/); assert.match(rev.text, /id="comentarios"/);
    const mark = rev.text.match(/name="marca" value="([0-9a-f]{32})"/)[1]; assert.equal(mark, issues.hashOf(await issues.get(id)));
    const n = engine.outbox.length;
    const t = await produtora.act(`/blog/newsletter/${id}/teste`, { email: 'produtora@t.com' }, { from: `/blog/newsletter/${id}?aba=revisar` }); assert.equal(t.status, 302);
    assert.equal(engine.outbox.length, n + 1); assert.match(engine.outbox[n].subject, /^\[TESTE\] O que mudou/); assert.ok((await issues.get(id)).tested_at);
    const c = await produtora.act('/comentarios', { tipo: 'newsletter', id, texto: 'Troquei a ordem das notícias.', voltar: `/blog/newsletter/${id}?aba=revisar#comentarios` }, { from: `/blog/newsletter/${id}?aba=revisar` });
    assert.equal(c.status, 302); assert.match((await produtora.get(`/blog/newsletter/${id}?aba=revisar`)).text, /Troquei a ordem das notícias/);

    // aprovar é permissão: o editor não aprova; a produtora aprova
    assert.equal((await editor.act(`/blog/newsletter/${id}/aprovar`, {}, { from: '/' })).status, 403);
    await produtora.act(`/blog/newsletter/${id}/aprovar`, { marca: '0'.repeat(32) }, { from: `/blog/newsletter/${id}?aba=revisar` }); assert.equal((await issues.get(id)).status, 'montagem', 'aprovar o que não está mais na tela é recusado');
    await produtora.act(`/blog/newsletter/${id}/aprovar`, { marca: mark }, { from: `/blog/newsletter/${id}?aba=revisar` }); assert.equal((await issues.get(id)).status, 'aprovada');

    // sem o envio ligado, a edição não fica pronta
    await subscriber('ana@gmail.com'); await subscriber('caio@outlook.com');
    await produtora.act(`/blog/newsletter/${id}/armar`, { quando: 'agora', publico: 'todos' }, { from: `/blog/newsletter/${id}?aba=enviar` });
    assert.equal((await issues.get(id)).status, 'aprovada'); assert.match((await produtora.get(`/blog/newsletter/${id}?aba=enviar`)).text, /modo de teste/);

    // a gestão cadastra o envio: a senha nunca volta para a tela
    const SECRET = 'SenhaDeEnvio+Teste/1234567890abcdef';
    await gestao.act('/blog/newsletter/envio', { nome: 'pulso.news', email: 'news@pulsopodcast.com', responder: '', usuario: 'AKIATESTE1234567', senha: SECRET, conjunto: 'newsletter', por_segundo: '8' }, { from: '/blog/newsletter/envio' });
    const env = await gestao.get('/blog/newsletter/envio'); assert.ok(!env.text.includes(SECRET)); assert.match(env.text, /cadastrada \(não aparece aqui\)/); assert.ok(!env.text.includes('AKIATESTE1234567".'), 'o usuário aparece abreviado');
    const stored = (await one("SELECT value FROM app_settings WHERE key LIKE 'newsletter%' AND value LIKE '%smtp_pass%'")).value; assert.ok(!stored.includes(SECRET), 'a senha fica cifrada no banco');
    assert.equal((await nl.smtp(1)).pass, SECRET);
    await gestao.act('/blog/newsletter/envio', { parte: 'ligar', ligado: '1' }, { from: '/blog/newsletter/envio' }); assert.equal((await nl.config(1)).live, true);
    // trocar o servidor sem digitar a senha de novo é recusado (a senha guardada não vai para outro servidor)
    await gestao.act('/blog/newsletter/envio', { nome: 'pulso.news', email: 'news@pulsopodcast.com', usuario: 'AKIATESTE1234567', senha: '', servidor: 'smtp.outro-servidor.exemplo.com', topico: '' }, { from: '/blog/newsletter/envio' });
    assert.equal((await nl.smtp(1)).host, 'email-smtp.us-east-2.amazonaws.com');
    await gestao.act('/blog/newsletter/envio', { nome: 'pulso.news', email: 'news@pulsopodcast.com', usuario: 'AKIATESTE1234567', senha: '', topico: 'arn:aws:sns:us-east-2:123456789012:newsletter' }, { from: '/blog/newsletter/envio' });
    assert.equal((await nl.config(1)).sns_topic, 'arn:aws:sns:us-east-2:123456789012:newsletter'); assert.equal((await nl.smtp(1)).pass, SECRET, 'salvar sem senha mantém a que estava');
    assert.equal((await produtora.act('/blog/newsletter/envio', { parte: 'ligar', ligado: '0' }, { from: '/' })).status, 403);

    // agora sai: uma mensagem por pessoa, e a página do resultado mostra os números
    const before = engine.outbox.length;
    await produtora.act(`/blog/newsletter/${id}/armar`, { quando: 'agora', publico: 'todos' }, { from: `/blog/newsletter/${id}?aba=enviar` });
    assert.equal((await issues.get(id)).status, 'enviando'); assert.match((await produtora.get(`/blog/newsletter/${id}?aba=enviar`)).text, /Saindo agora/);
    await send.sendTick(); await send.sendTick();
    const done = await issues.get(id); assert.equal(done.status, 'enviada'); assert.equal(engine.outbox.length, before + 2);
    assert.equal((await json(produtora, `/blog/newsletter/${id}/salvar`, { assunto: 'outro' })).status, 409, 'edição enviada não muda mais');
    const d = await one("SELECT d.id FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE d.issue_id = $1 AND s.email = 'ana@gmail.com'", [id]);
    const l = await one('SELECT id FROM newsletter_links WHERE issue_id = $1 ORDER BY n LIMIT 1', [id]); await q("UPDATE newsletter_sends SET sent_at = now() - interval '5 minutes' WHERE id = $1", [d.id]);
    await send.click(nl.sign('c', d.id, l.id), { ua: 'Mozilla/5.0 (iPhone) AppleWebKit Safari' });
    const res = await produtora.get(`/blog/newsletter/${id}`); assert.match(res.text, /Cliques por bloco/); assert.match(res.text, /Por provedor de e-mail/); assert.match(res.text, /Gmail/);
    assert.match((await gestao.get('/blog/newsletter')).text, /2 entregues/);
  });

  it('assinantes: lista, busca, planilha, a história de cada um e o pedido de exclusão', async () => {
    const list = await gestao.get('/blog/newsletter/assinantes'); assert.match(list.text, /ana@gmail\.com/); assert.match(list.text, /caio@outlook\.com/);
    assert.ok(!/caio@outlook/.test((await gestao.get('/blog/newsletter/assinantes?q=ana')).text));
    const sheet = await gestao.get('/blog/newsletter/assinantes.csv'); assert.equal(sheet.status, 200); assert.match(sheet.headers.get('content-disposition'), /assinantes-newsletter-/); assert.match(sheet.text, /ana@gmail\.com;ativo/i);
    const n = engine.outbox.length;
    await gestao.act('/blog/newsletter/assinantes', { email: 'nova@clinica.com.br' }, { from: '/blog/newsletter/assinantes' });
    assert.equal((await nl.byEmail(1, 'nova@clinica.com.br')).status, 'pendente', 'incluir pelo painel só pede a confirmação'); assert.equal(engine.outbox.length, n + 1);
    const ana = await nl.byEmail(1, 'ana@gmail.com'); const page = await gestao.get(`/blog/newsletter/assinantes/${ana.id}`);
    assert.match(page.text, /O que a pessoa aceitou/); assert.match(page.text, /O que mudou na saúde esta semana/, 'a edição recebida aparece na história');
    const data = await gestao.get(`/blog/newsletter/assinantes/${ana.id}/dados.json`); assert.equal(JSON.parse(data.text).assinante.email, 'ana@gmail.com');
    await gestao.act(`/blog/newsletter/assinantes/${ana.id}/apagar`, {}, { from: `/blog/newsletter/assinantes/${ana.id}` });
    assert.equal(await nl.byEmail(1, 'ana@gmail.com'), null); assert.match((await gestao.get(`/blog/newsletter/assinantes/${ana.id}`)).text, /Dados apagados/);
    assert.equal((await gestao.get('/blog/newsletter/assinantes/999999')).status, 404);
  });

  it('crescimento: os blocos de inscrição ligam, desligam e mudam de texto; quem não gerencia só olha', async () => {
    const page = await gestao.get('/blog/newsletter/crescimento'); assert.match(page.text, /De onde vieram/); assert.match(page.text, /Meio da matéria/); assert.match(page.text, /modal-bloco-meio/);
    assert.ok(!/modal-bloco-meio/.test((await produtora.get('/blog/newsletter/crescimento')).text));
    await gestao.act('/blog/newsletter/crescimento', { bloco: 'meio', ligado: '0' }, { from: '/blog/newsletter/crescimento' }); assert.equal((await nl.config(1)).forms.meio.on, false);
    await gestao.act('/blog/newsletter/crescimento', { bloco: 'meio', ligado: ['0', '1'] }, { from: '/blog/newsletter/crescimento' }); assert.equal((await nl.config(1)).forms.meio.on, true);
    await gestao.act('/blog/newsletter/crescimento', { bloco: 'topo', titulo: 'Receba a semana da saúde', texto: 'Uma vez por semana.' }, { from: '/blog/newsletter/crescimento' });
    const f = (await nl.config(1)).forms.topo; assert.equal(f.title, 'Receba a semana da saúde'); assert.equal(f.on, true, 'mudar o texto não desliga o bloco');
    await gestao.act('/blog/newsletter/crescimento', { parte: 'depois', depois: 'edicao', endereco: '', segundos: '0' }, { from: '/blog/newsletter/crescimento' }); assert.equal((await nl.config(1)).after, 'edicao');
    assert.equal((await produtora.act('/blog/newsletter/crescimento', { bloco: 'topo', ligado: '0' }, { from: '/' })).status, 403);
  });

  it('o aviso do SES tem endereço próprio e recusa o que não vem assinado pela Amazon', async () => {
    const r = await fetch(`${app.base}/webhooks/ses`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ Type: 'Notification', Message: '{}', TopicArn: 'arn:aws:sns:us-east-2:1:x' }) });
    assert.ok([400, 403].includes(r.status)); assert.equal((await fetch(`${app.base}/webhooks/ses`, { method: 'POST', body: 'lixo' })).status, 400);
  });

  it('edição de outro projeto ou que não existe não abre; apagar só o que não saiu', async () => {
    assert.equal((await gestao.get('/blog/newsletter/999999')).status, 404);
    const made = await gestao.act('/blog/newsletter', { modelo: 'especial' }, { from: '/blog/newsletter' }); const id = Number(made.location.match(/(\d+)$/)[1]);
    assert.match((await gestao.get(`/blog/newsletter/${id}`)).text, /A edição está vazia/);
    await gestao.act(`/blog/newsletter/${id}/excluir`, {}, { from: `/blog/newsletter/${id}` }); assert.equal(await issues.get(id), null);
    const sent = await one("SELECT id FROM newsletter_issues WHERE status = 'enviada' LIMIT 1"); await gestao.act(`/blog/newsletter/${sent.id}/excluir`, {}, { from: '/blog/newsletter' }); assert.ok(await issues.get(sent.id), 'a enviada fica');
  });
});
