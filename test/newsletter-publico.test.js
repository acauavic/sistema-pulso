const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../src/config');
const projects = require('../src/services/projects');
const nl = require('../src/services/newsletter');
const issues = require('../src/services/newsletterIssues');
const send = require('../src/services/newsletterSend');
const engine = require('../src/services/mailEngines/ses');

// A newsletter no endereço do blog: a pessoa assina, confirma, volta para a matéria, mexe nas preferências e sai. Sem JavaScript.
describe('newsletter: páginas públicas no blog', () => {
  let app; let user; let post; const HOST = 'blog.pulso.test'; const oldHost = config.blogHost;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = (sql, p) => q(sql, p).then((r) => r[0]);
  const pub = (path, { method = 'GET', body = null, headers = {} } = {}) => fetch(app.base + path, { method, redirect: 'manual', body: body ? new URLSearchParams(body) : undefined,
    headers: { 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https', 'user-agent': 'Mozilla/5.0 (iPhone) Safari', ...headers } });
  const path = (url) => String(url).replace(/^https?:\/\/[^/]+/, '');
  const linkIn = (html, re) => path(html.match(re)[1].replace(/&amp;/g, '&'));
  const last = () => engine.outbox[engine.outbox.length - 1];
  const BODY = ['Primeiro parágrafo da matéria, com o fato principal.', 'Segundo parágrafo, com o contexto.', 'Terceiro parágrafo, com os números.', `Quarto parágrafo. ${'Mais texto para a matéria ficar comprida o bastante. '.repeat(8)}`].join('\n\n');

  before(async () => {
    await h.resetDb(); app = await h.startServer(); config.blogHost = HOST; await projects.refresh(true);
    user = await h.createUser({ name: 'gestao', email: 'gestao@t.com', role: 'gestao' });
    post = await one("INSERT INTO blog_posts (project_id, slug, title, deck, body, practice, line, status, published_at) VALUES (1, 'ia-nas-escalas', 'IA piora as escalas', 'Linha fina.', $1, '- Muda a escala.', 'profissional', 'no_ar', now()) RETURNING *", [BODY]);
  });
  after(async () => { config.blogHost = oldHost; await app.close(); await h.db.close(); });

  it('a matéria e a capa do blog levam os blocos de inscrição; a página de assinatura existe', async () => {
    const art = await (await pub(`/${new Date().getFullYear()}/ia-nas-escalas`)).text();
    assert.match(art, /Terceiro parágrafo[^]*class="nl-inline"[^]*Quarto parágrafo/, 'o bloco do meio entra depois do terceiro parágrafo');
    assert.match(art, /name="origem" value="meio"/); assert.match(art, new RegExp(`name="post" value="${post.id}"`)); assert.match(art, /class="nl-fim"/); assert.match(art, /data-nl-bar[^>]*hidden/);
    assert.match(await (await pub('/')).text(), /name="origem" value="topo"/);
    const page = await pub('/newsletter?o=news&r=pub-12'); assert.equal(page.status, 200); const html = await page.text();
    assert.match(html, /A semana da saúde no seu e-mail/); assert.match(html, /name="origem" value="news"/); assert.match(html, /name="ref" value="pub-12"/); assert.match(html, /name="site"/);
    assert.match(page.headers.get('content-security-policy'), /form-action 'self'/);
    await nl.setConfig(1, { form: { key: 'meio', on: false } }); require('../src/routes/blogPublic').forgetNewsletter();
    assert.ok(!/class="nl-inline"/.test(await (await pub(`/${new Date().getFullYear()}/ia-nas-escalas`)).text()), 'bloco desligado some');
  });

  it('assinar → obrigado → confirmar → confirmado, com a volta para a matéria', async () => {
    assert.equal((await pub('/newsletter/assinar', { method: 'POST', body: { email: 'x@y.com', site: 'http://spam' } })).headers.get('location'), '/newsletter', 'campo-isca preenchido: nada acontece');
    assert.equal((await q('SELECT 1 FROM newsletter_subscribers')).length, 0);
    const bad = await pub('/newsletter/assinar', { method: 'POST', body: { email: 'errado' } }); assert.equal(bad.status, 422); assert.match(await bad.text(), /parece incompleto/);
    const r = await pub('/newsletter/assinar', { method: 'POST', body: { email: 'Ana@Gmail.com', origem: 'meio', post: String(post.id) } });
    assert.equal(r.status, 303); const thanks = r.headers.get('location'); assert.match(thanks, /^\/newsletter\/obrigado\//);
    const t = await pub(thanks); assert.equal(t.headers.get('cache-control'), 'no-store'); const th = await t.text();
    assert.match(th, /ana@gmail\.com/); assert.match(th, /Abrir o Gmail/); assert.match(th, /name="perfil" value="medico"/);
    assert.equal((await pub(thanks.replace('/obrigado/', '/perfil/'), { method: 'POST', body: { perfil: 'gestor' } })).status, 303);
    assert.equal((await nl.byEmail(1, 'ana@gmail.com')).profile, 'gestor');
    await pub(thanks.replace('/obrigado/', '/perfil/'), { method: 'POST', body: { perfil: 'fora' } }); assert.equal((await nl.byEmail(1, 'ana@gmail.com')).profile, 'gestor', 'pelo obrigado o perfil só é dito uma vez');
    const confirm = linkIn(last().html, /href="([^"]*\/newsletter\/confirmar\/[^"]+)"/);
    // abrir o endereço só mostra o botão: filtro de e-mail (com cara de robô ou de navegador) não confirma por ninguém
    const scan = await pub(confirm, { headers: { 'user-agent': 'python-requests/2.3' } }); assert.equal(scan.status, 200);
    const ask = await pub(confirm); assert.equal(ask.status, 200); assert.match(await ask.text(), /Confirmar meu e-mail/); assert.equal((await nl.byEmail(1, 'ana@gmail.com')).status, 'pendente', 'abrir o link não confirma');
    assert.equal((await pub(thanks.replace('/obrigado/', '/confirmado/'))).status, 404, 'o endereço do obrigado não diz se alguém já assina');
    const c = await pub(confirm, { method: 'POST' }); assert.equal(c.status, 303); assert.match(c.headers.get('location'), /\/newsletter\/confirmado\//); assert.equal((await nl.byEmail(1, 'ana@gmail.com')).status, 'ativo');
    await h.db.query("UPDATE newsletter_subscribers SET profile = NULL WHERE email = 'ana@gmail.com'");
    await pub(thanks.replace('/obrigado/', '/perfil/'), { method: 'POST', body: { perfil: 'fora' } }); assert.equal((await nl.byEmail(1, 'ana@gmail.com')).profile, null, 'depois de confirmar, o endereço do obrigado não mexe em mais nada');
    await pub(c.headers.get('location').replace('/confirmado/', '/perfil/'), { method: 'POST', body: { perfil: 'gestor', de: 'confirmado' } }); assert.equal((await nl.byEmail(1, 'ana@gmail.com')).profile, 'gestor');
    const done = await (await pub(c.headers.get('location'))).text();
    assert.match(done, /Assinatura confirmada/); assert.match(done, /data-nl-go="[^"]*\/ia-nas-escalas"/); assert.match(done, /data-nl-seconds="5"/);
    assert.equal((await pub('/newsletter/obrigado/1.aaaaaaaaaaaaaaaaaaaaaa')).status, 404);
  });

  it('preferências, pausa, sair em um clique e o caminho de volta', async () => {
    const sub = await nl.byEmail(1, 'ana@gmail.com'); const L = nl.links(sub); const prefs = path(L.prefs); const out = path(L.unsub);
    assert.match(await (await pub(prefs)).text(), /aria-pressed="true">Gestor/);
    assert.equal((await pub(prefs, { method: 'POST', body: { acao: 'perfil', perfil: 'constructor' } })).status, 303); assert.equal((await nl.get(sub.id)).profile, 'gestor', 'valor estranho não quebra nem grava');
    await pub(prefs, { method: 'POST', body: { acao: 'pausar' } }); assert.equal((await nl.get(sub.id)).status, 'pausado');
    assert.equal((await nl.subscribe({ projectId: 1, email: 'ana@gmail.com' })).action, 'ja'); assert.equal((await nl.get(sub.id)).status, 'pausado', 'digitar o e-mail de quem pausou não muda nada');
    await pub(prefs, { method: 'POST', body: { acao: 'voltar' } }); assert.equal((await nl.get(sub.id)).status, 'ativo');
    const ask = await pub(out); assert.match(await ask.text(), /Sair da lista\?/); assert.equal((await nl.get(sub.id)).status, 'ativo', 'abrir o endereço não tira ninguém');
    const click = await pub(out, { method: 'POST', body: { 'List-Unsubscribe': 'One-Click' } }); assert.equal(click.status, 200); assert.equal((await nl.get(sub.id)).status, 'saiu');
    assert.match(await (await pub(out)).text(), /Você saiu da lista[^]*name="motivo" value="demais"/);
    await pub(out, { method: 'POST', body: { motivo: 'demais' } }); assert.equal((await nl.get(sub.id)).unsub_reason, 'demais');
    const n = engine.outbox.length; const back = await pub(prefs, { method: 'POST', body: { acao: 'voltar' } });
    assert.match(back.headers.get('location'), /\/newsletter\/obrigado\//); assert.equal((await nl.get(sub.id)).status, 'pendente'); assert.equal(engine.outbox.length, n + 1, 'voltar pede nova confirmação');
    await nl.confirm(await nl.get(sub.id));
  });

  it('a edição no navegador, o clique, a abertura, a enquete e o bloco visto', async () => {
    let i = await issues.create({ projectId: 1, template: 'noticias', userId: user.id });
    await issues.save(i, { subject: 'As notícias da semana', preheader: 'Resumo.', blocks: [...i.blocks.map((b) => (b.tipo === 'abertura' ? { ...b, texto: 'Oi.' } : b)), { tipo: 'enquete', pergunta: 'Gostou?' }] }, user.id);
    await issues.arm(await issues.approve(await issues.get(i.id), user), { trigger: 'agora' });
    await send.triggerTick(); await send.sendTick(); await send.sendTick(); i = await issues.get(i.id); assert.equal(i.status, 'enviada');
    const m = last(); assert.equal(m.to, 'ana@gmail.com');
    const ed = await pub(`/newsletter/edicao/${i.slug}`); assert.equal(ed.status, 200); assert.match(ed.headers.get('content-security-policy'), /style-src 'unsafe-inline'/); assert.match(await ed.text(), /IA piora as escalas/);
    assert.match(await (await pub('/newsletter')).text(), new RegExp(`newsletter/edicao/${i.slug}`));
    await q("UPDATE newsletter_sends SET sent_at = now() - interval '5 minutes'");
    const go = await pub(linkIn(m.html, /href="([^"]*\/n\/c\/[^"]+)"[^>]*>(?:<img|Ler a matéria)/)); assert.equal(go.status, 302); assert.match(go.headers.get('location'), /ia-nas-escalas\?utm_source=newsletter&utm_medium=email$/);
    const gif = await pub(linkIn(m.html, /src="([^"]*\/n\/a\/[^"]+\.gif)"/)); assert.equal(gif.headers.get('content-type'), 'image/gif');
    assert.equal((await pub(linkIn(m.html, /href="([^"]*\/newsletter\/voto\/[^"]+\/sim)"/))).status, 200);
    const s = await issues.stats(i.id); assert.equal(s.clicked, 1); assert.equal(s.opened_real, 1); assert.equal(s.poll_yes, 1);
    assert.equal((await pub('/n/c/1.aaaaaaaaaaaaaaaaaaaaaa')).headers.get('location'), '/newsletter');
    const unsub = linkIn(m.html, /href="([^"]*\/newsletter\/sair\/[^"]+)"/); assert.match(unsub, /\?e=/);
    await pub(unsub.split('?')[0], { method: 'POST', body: { e: unsub.split('?e=')[1] } }); assert.equal((await issues.stats(i.id)).unsub, 1);
    assert.equal((await pub('/newsletter/visto', { method: 'POST', body: { f: 'meio', p: String(post.id) } })).status, 204);
    await pub('/newsletter/visto', { method: 'POST', body: { f: 'inventado' } }); assert.equal((await pub('/newsletter/visto', { method: 'POST', body: { f: 'meio', p: '1.5' } })).status, 204); await pub('/newsletter/visto', { method: 'POST', body: { f: 'meio', p: '987654' } }); await pub('/newsletter/visto', { method: 'POST', body: { f: 'meio' }, headers: { 'user-agent': 'Googlebot' } });
    assert.deepEqual(await q('SELECT form, post_id, views FROM newsletter_form_views'), [{ form: 'meio', post_id: post.id, views: 1 }]);
    assert.equal((await pub('/sobre', { method: 'POST' })).status, 405, 'o resto do blog continua só leitura');
  });
});
