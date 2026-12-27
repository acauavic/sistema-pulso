const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../src/config');
const projects = require('../src/services/projects');
const nl = require('../src/services/newsletter');
const issues = require('../src/services/newsletterIssues');
const send = require('../src/services/newsletterSend');
const R = require('../src/services/newsletterRender');
const engine = require('../src/services/mailEngines/ses');

// Newsletter: quem assina, a edição em blocos, a fila de envio e a medição. Nada sai de verdade: o motor fica em modo de teste.
describe('newsletter: assinantes, edição, envio e medição', () => {
  let app; let user; const HOST = 'blog.pulso.test'; const oldHost = config.blogHost; const ids = {};
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const one = (sql, p) => q(sql, p).then((r) => r[0]);
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + n * 86400_000));
  const mk = (title, status) => one("INSERT INTO blog_posts (project_id, slug, title, deck, body, practice, line, source, status, published_at) VALUES (1, $1, $2, 'Linha fina da matéria.', 'Texto.', '- Muda a escala.', 'profissional', 'Agência', $3, CASE WHEN $3 = 'no_ar' THEN now() END) RETURNING *",
    [title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, status]);
  const sub = async (email, profile = null) => { const r = await nl.subscribe({ projectId: 1, email, source: 'meio', postId: ids.p1 }); const c = await nl.confirm(r.sub); if (profile) await nl.setProfile(c.sub, profile); return nl.get(r.sub.id); };
  const last = () => engine.outbox[engine.outbox.length - 1];

  before(async () => {
    await h.resetDb(); app = await h.startServer(); config.blogHost = HOST; await projects.refresh(true);
    user = await h.createUser({ name: 'gestao', email: 'gestao@t.com', role: 'gestao' });
    await h.createUser({ name: 'prod', email: 'prod@t.com', role: 'produtora' });
    const g = await one("INSERT INTO guests (name, profile, status) VALUES ('Elainne Rocha', 'medico', 'gravado') RETURNING id");
    ids.ep = (await one("INSERT INTO episodes (number, title, status, guest_id, aired_on) VALUES (34, 'Conversa com Elainne', 'em_finalizacao', $1, $2) RETURNING id", [g.id, day(1)])).id;
    const g2 = await one("INSERT INTO guests (name, profile, status) VALUES ('Luiza Cureau', 'medico', 'gravado') RETURNING id");
    ids.next = (await one("INSERT INTO episodes (number, title, status, guest_id, aired_on) VALUES (35, 'Conversa com Luiza', 'em_edicao', $1, $2) RETURNING id", [g2.id, day(8)])).id;
    ids.p1 = (await mk('IA piora as escalas dos enfermeiros', 'no_ar')).id; ids.p2 = (await mk('Tribunal condena equipe de saude', 'no_ar')).id; ids.p3 = (await mk('FDA aprova tratamento novo', 'rascunho')).id;
  });
  after(async () => { config.blogHost = oldHost; await app.close(); await h.db.close(); });

  it('endereço assinado: quem não tem o segredo não monta um válido', () => {
    const t = nl.sign('s', 42); assert.deepEqual(nl.verify('s', t), [42]);
    assert.equal(nl.verify('e', t), null, 'outro tipo não vale'); assert.equal(nl.verify('s', t.replace(/.$/, 'x')), null); assert.equal(nl.verify('s', '16.aaaa'), null); assert.equal(nl.verify('s', ''), null);
    assert.deepEqual(nl.verify('c', nl.sign('c', 7, 9)), [7, 9]);
  });

  it('pedir, confirmar, preferências e sair', async () => {
    assert.match((await nl.subscribe({ projectId: 1, email: 'sem-arroba' })).error, /incompleto/);
    const r = await nl.subscribe({ projectId: 1, email: ' Ana@Exemplo.com ', source: 'meio', postId: ids.p1, ip: '200.10.20.30' });
    assert.equal(r.action, 'novo'); assert.equal(r.sub.status, 'pendente'); assert.equal(r.sub.email, 'ana@exemplo.com'); assert.equal(r.sub.source_post_id, ids.p1); assert.equal(r.sub.consent_ip, '200.10.20.0');
    assert.equal(last().to, 'ana@exemplo.com'); assert.match(last().html, /newsletter\/confirmar\//); assert.equal(last().tags.kind, 'confirmar');
    const n = engine.outbox.length;
    assert.equal((await nl.subscribe({ projectId: 1, email: 'ana@exemplo.com' })).action, 'reenviado'); assert.equal(engine.outbox.length, n + 1);
    const c = await nl.confirm(r.sub); assert.equal(c.now, true); assert.equal(c.sub.status, 'ativo');
    assert.equal(last().tags.kind, 'boas-vindas'); assert.ok(last().headers['List-Unsubscribe-Post']); assert.equal((await nl.confirm(c.sub)).now, false, 'confirmar de novo não repete as boas-vindas');
    assert.equal((await nl.subscribe({ projectId: 1, email: 'ana@exemplo.com' })).action, 'ja'); assert.equal(engine.outbox.length, n + 2, 'quem já assina não recebe outro e-mail');
    assert.equal((await nl.setProfile(c.sub, 'medico')).profile, 'medico'); assert.equal((await nl.setProfile(c.sub, 'inventado')).profile, 'medico');
    assert.equal((await nl.pause(c.sub)).status, 'pausado'); assert.equal((await nl.resume(c.sub)).status, 'ativo');
    const out = await nl.unsubscribe(c.sub, 'demais'); assert.equal(out.status, 'saiu'); assert.equal(out.unsub_reason, 'demais');
    const back = await nl.subscribe({ projectId: 1, email: 'ana@exemplo.com' }); assert.equal(back.action, 'voltou'); assert.equal(back.sub.status, 'pendente');
    assert.equal((await nl.confirm(back.sub)).sub.status, 'ativo');
    const after = await nl.afterUrl(await nl.get(r.sub.id)); assert.match(after.url, /\/\d{4}\/ia-piora-as-escalas-dos-enfermeiros$/); assert.equal(after.seconds, 5);
  });

  it('a edição nasce em blocos, a conferência trava matéria fora do ar, e mexer derruba a aprovação', async () => {
    const i = await issues.create({ projectId: 1, template: 'semana', userId: user.id });
    assert.equal(i.episode_id, ids.ep); assert.equal(i.status, 'montagem'); assert.deepEqual(i.blocks.map((b) => b.tipo), ['abertura', 'episodio', 'destaque', 'resumao', 'agenda', 'enquete']);
    await assert.rejects(() => issues.create({ projectId: 1, template: 'semana', episodeId: ids.ep }), /já tem uma edição/);
    const blocks = i.blocks.map((b) => (b.tipo === 'abertura' ? { ...b, texto: 'A semana teve IA e tribunal.' } : b.tipo === 'episodio' ? { ...b, porque: 'Ela conta como saiu do zero.' } : b.tipo === 'resumao' ? { ...b, post_ids: [...b.post_ids, ids.p3] } : b));
    blocks.push({ tipo: 'texto', titulo: 'Recado', texto: 'Linha 1\n<b>sem html</b>' }, { tipo: 'inventado' }, { tipo: 'botao', texto: 'Ver', url: 'javascript:alert(1)' });
    let { issue } = await issues.save(i, { subject: 'Elainne no Pulso, e a IA nas escalas', preheader: 'O episódio e as notícias da semana.', blocks }, user.id);
    assert.equal(issue.blocks.length, 8, 'tipo desconhecido fica de fora'); assert.equal(issue.blocks.at(-1).url, '', 'só https');
    const built = await issues.build(issue);
    assert.match(built.html, /Elainne Rocha/); assert.match(built.html, /&lt;b&gt;sem html&lt;\/b&gt;/); assert.match(built.html, /Luiza Cureau/, 'agenda com a próxima estreia'); assert.ok(built.empty.length >= 1, 'botão sem endereço não aparece');
    assert.ok(!/href="javascript/.test(built.html)); assert.match(built.text, /O EPISÓDIO DA SEMANA/);
    let list = await issues.checks(issue); assert.match(issues.blocking(list)[0].title, /ainda não está no ar/);
    await assert.rejects(() => issues.approve(issue, user), /Antes de aprovar/);
    ({ issue } = await issues.save(issue, { blocks: issue.blocks.map((b) => (b.tipo === 'resumao' ? { ...b, post_ids: b.post_ids.filter((x) => x !== ids.p3) } : b)) }, user.id));
    list = await issues.checks(issue); assert.equal(issues.blocking(list).length, 0); assert.ok(list.some((c) => /Nenhum teste/.test(c.title)));
    await send.sendTest(issue, 'gestao@t.com'); assert.match(last().subject, /^\[TESTE\] Elainne/); assert.ok(!/\{\{/.test(last().html), 'sem marcador sobrando');
    issue = await issues.approve(await issues.get(issue.id), user); assert.equal(issue.status, 'aprovada');
    const r = await issues.save(issue, { subject: 'Outro assunto' }, user.id); assert.equal(r.back, true); assert.equal(r.issue.status, 'montagem', 'mudou o conteúdo: pede nova aprovação');
    ids.issue = issue.id;
  });

  it('só sai quando alguém finaliza o episódio; cada pessoa recebe uma vez', async () => {
    await sub('bia@exemplo.com', 'gestor'); await sub('caio@gmail.com'); await nl.subscribe({ projectId: 1, email: 'pendente@exemplo.com' });
    let issue = await issues.approve(await issues.get(ids.issue), user);
    await assert.rejects(() => issues.arm(issue, { trigger: 'hora', scheduledAt: new Date(Date.now() - 3600_000) }), /ainda não passaram/);
    issue = await issues.arm(issue, { trigger: 'episodio', audience: 'todos' }); assert.equal(issue.status, 'pronta');
    assert.equal(await send.triggerTick(), 0, 'episódio ainda não finalizado');
    await q("UPDATE episodes SET status = 'publicado' WHERE id = $1", [ids.ep]); assert.equal(await send.triggerTick(), 0, 'publicado sem o link ainda não dispara');
    await q("UPDATE episodes SET youtube_url = 'https://youtu.be/abcdefghijk', spotify_url = 'https://open.spotify.com/episode/x' WHERE id = $1", [ids.ep]);
    assert.equal(await send.triggerTick(), 1);
    issue = await issues.get(ids.issue); assert.equal(issue.status, 'enviando'); assert.equal(issue.recipients, 3, 'só os ativos'); assert.match(issue.html, /No ar agora/); assert.equal(issue.slug, day(1));
    const before = engine.outbox.length; assert.equal(await send.sendTick(), 3); assert.equal(engine.outbox.length, before + 3);
    const m = engine.outbox.slice(before).find((x) => x.to === 'caio@gmail.com');
    assert.match(m.html, /\/n\/c\//); assert.match(m.html, /\/n\/a\/[^"]+\.gif/); assert.ok(!/\{\{/.test(m.html + m.text)); assert.equal(m.tags.issue, issue.id); assert.match(m.headers['List-Unsubscribe'], /newsletter\/sair/);
    assert.equal(await send.sendTick(), 0); assert.equal((await issues.get(ids.issue)).status, 'enviada'); assert.equal(engine.outbox.length, before + 3, 'não repete');
    assert.equal(await send.triggerTick(), 0);
    const pub = await issues.publicHtml(await issues.get(ids.issue)); assert.match(pub, /https:\/\/youtu\.be\/abcdefghijk/); assert.ok(!/\/n\/c\//.test(pub) && !/\{\{/.test(pub));
  });

  it('clique, abertura e enquete: o que é de gente conta; robô e abertura automática ficam à parte', async () => {
    const d = await one("SELECT d.* FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE s.email = 'caio@gmail.com'");
    const l = await one("SELECT * FROM newsletter_links WHERE issue_id = $1 AND block_type = 'episodio' ORDER BY n LIMIT 1", [ids.issue]);
    await q("UPDATE newsletter_sends SET sent_at = now() - interval '5 minutes' WHERE id = $1", [d.id]);
    const token = nl.sign('c', d.id, l.id); const UA = 'Mozilla/5.0 (iPhone) AppleWebKit Safari';
    assert.equal(await send.click(token, { ua: 'Barracuda link scanner' }), 'https://youtu.be/abcdefghijk'); assert.equal((await one('SELECT clicks FROM newsletter_links WHERE id = $1', [l.id])).clicks, 0, 'filtro de segurança não conta');
    assert.equal(await send.click(token, { ua: UA }), 'https://youtu.be/abcdefghijk'); await send.click(token, { ua: UA });
    assert.deepEqual(await one('SELECT clicks, people FROM newsletter_links WHERE id = $1', [l.id]), { clicks: 2, people: 1 });
    assert.equal(await send.click(nl.sign('c', d.id, 99999), { ua: UA }), null); assert.equal(await send.click('lixo', { ua: UA }), null);
    const other = await one("SELECT d.* FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE s.email = 'bia@exemplo.com'");
    await send.open(nl.sign('e', other.id), { ua: 'Mozilla/5.0' }); assert.equal((await one('SELECT open_auto FROM newsletter_sends WHERE id = $1', [other.id])).open_auto, true);
    assert.equal(await send.poll(nl.sign('e', other.id), 'nao', { ua: 'Barracuda link scanner' }), true); assert.equal((await one('SELECT poll FROM newsletter_sends WHERE id = $1', [other.id])).poll, null, 'filtro de link não vota');
    assert.equal(await send.poll(nl.sign('e', d.id), 'sim', { ua: UA }), true); assert.equal(await send.poll(nl.sign('e', d.id), 'talvez', { ua: UA }), false);
    const s = await issues.stats(ids.issue);
    assert.equal(s.sent, 3); assert.equal(s.opened, 2); assert.equal(s.opened_real, 1); assert.equal(s.clicked, 1); assert.equal(s.poll_yes, 1); assert.equal(s.click_rate, 33.3);
    const blocks = await issues.blockClicks(ids.issue); assert.equal(blocks[0].block_type, 'episodio'); assert.equal(blocks[0].clicks, 2);
    assert.match(issues.insights({ s, avg: null, blocks, prov: await issues.providers(ids.issue) }).join(' '), /O episódio levou 2 cliques, 100%/);
  });

  it('o SES avisa devolução e reclamação: a pessoa sai da lista para sempre; aviso sem assinatura é recusado', async () => {
    const d = await one("SELECT d.*, s.email FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE s.email = 'bia@exemplo.com'");
    assert.equal(await send.sesEvent({ eventType: 'Delivery', mail: { tags: { send: [String(d.id)] } } }), 'entregue');
    assert.equal(await send.sesEvent({ eventType: 'Bounce', bounce: { bounceType: 'Permanent', bounceSubType: 'NoEmail' }, mail: { tags: { send: [String(d.id)] } } }), 'devolvido');
    assert.equal((await nl.byEmail(1, 'bia@exemplo.com')).status, 'devolvido'); assert.equal((await nl.subscribe({ projectId: 1, email: 'bia@exemplo.com' })).action, 'ja', 'não volta por formulário');
    assert.equal((await nl.unsubscribe(await nl.byEmail(1, 'bia@exemplo.com'))).status, 'devolvido');
    assert.equal((await send.receive('{"Type":"Notification","Message":"{}"}')).status, 403);
    send.setSnsVerifier(async () => true);
    const c = await one("SELECT d.id FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE s.email = 'caio@gmail.com'");
    const TOPIC = 'arn:aws:sns:us-east-2:123456789012:newsletter'; const complaint = (topic) => JSON.stringify({ Type: 'Notification', TopicArn: topic, Message: JSON.stringify({ eventType: 'Complaint', mail: { tags: { send: [String(c.id)] } } }) });
    assert.equal((await send.receive(complaint(TOPIC))).status, 403, 'sem tópico cadastrado, nenhum aviso vale');
    assert.match((await nl.setConfig(1, { sns_topic: 'qualquer coisa' })).error, /ARN/); await nl.setConfig(1, { sns_topic: TOPIC });
    assert.equal((await send.receive(complaint('arn:aws:sns:us-east-2:999999999999:de-outra-conta'))).status, 403, 'aviso assinado pela Amazon, mas de outro tópico, é recusado'); assert.equal((await nl.byEmail(1, 'caio@gmail.com')).status, 'ativo');
    assert.equal((await send.receive(JSON.stringify({ Type: 'SubscriptionConfirmation', TopicArn: 'arn:aws:sns:us-east-2:999999999999:de-outra-conta', SubscribeURL: 'https://sns.us-east-2.amazonaws.com/?Action=ConfirmSubscription' }))).status, 403, 'inscrição de outro tópico não é confirmada');
    const r = await send.receive(complaint(TOPIC));
    assert.deepEqual(r, { status: 200, note: 'reclamou' }); assert.equal((await nl.byEmail(1, 'caio@gmail.com')).status, 'reclamou');
    // a confirmação que devolve: sem linha de envio, vale a etiqueta "sub"
    const p = (await nl.subscribe({ projectId: 1, email: 'naoexiste@exemplo.com' })).sub; assert.equal(last().tags.sub, p.id);
    assert.equal(await send.sesEvent({ eventType: 'Bounce', bounce: { bounceType: 'Permanent', bounceSubType: 'NoEmail' }, mail: { tags: { sub: [String(p.id)], kind: ['confirmar'] } } }), 'devolvido'); assert.equal((await nl.get(p.id)).status, 'devolvido');
    send.setSnsVerifier(null);
    assert.equal(send.snsText({ Type: 'Notification', Message: 'm', MessageId: 'i', Timestamp: 't', TopicArn: 'a' }), 'Message\nm\nMessageId\ni\nTimestamp\nt\nTopicArn\na\nType\nNotification\n');
  });

  it('devolução demais pausa o envio; números de crescimento e a lista', async () => {
    const i = await issues.create({ projectId: 1, template: 'noticias', sendOn: day(2), userId: user.id });
    await issues.save(i, { subject: 'Só notícias', preheader: 'Resumo.', blocks: i.blocks.map((b) => (b.tipo === 'abertura' ? { ...b, texto: 'Oi.' } : b)) }, user.id);
    await issues.arm(await issues.approve(await issues.get(i.id), user), { trigger: 'agora' });
    for (let n = 0; n < 60; n += 1) await q("INSERT INTO newsletter_subscribers (project_id, email, status, confirmed_at, source) VALUES (1, $1, 'ativo', now(), 'news')", [`p${n}@exemplo.com`]);
    assert.equal(await send.triggerTick(), 1); await send.sendTick(); await send.sendTick(); // dois lotes: passa do mínimo em que a trava vale
    await q("UPDATE newsletter_sends SET status = 'devolvido' WHERE issue_id = $1 AND id IN (SELECT id FROM newsletter_sends WHERE issue_id = $1 AND status = 'aceito' LIMIT 6)", [i.id]);
    assert.equal(await send.safety(await issues.get(i.id)), true); const paused = await issues.get(i.id); assert.equal(paused.status, 'pausada'); assert.match(paused.pause_reason, /voltaram/);
    assert.equal((await q("SELECT 1 FROM notifications WHERE type = 'newsletter' AND title LIKE '%pausado%'")).length >= 1, true);
    await send.resume(paused); assert.equal((await issues.get(i.id)).status, 'enviando');
    const c = await nl.counts(1); assert.ok(c.active >= 60); assert.equal(c.pending, 1);
    const g = await nl.growth(1, 30); assert.ok(g.find((r) => r.key === 'news').confirmed >= 60); assert.ok(g.find((r) => r.key === 'meio').asked >= 1);
    assert.equal((await nl.topPosts(1))[0].id, ids.p1);
    const page = await nl.list(1, { filter: 'pendentes' }); assert.deepEqual(page.rows.map((r) => r.email), ['pendente@exemplo.com']);
    assert.equal((await nl.list(1, { q: 'caio' })).rows.length, 1); assert.ok(Array.isArray(await nl.cohorts(1))); assert.ok((await nl.profiles(1)).rows.length === 5);
    const before = await nl.byEmail(1, 'ana@exemplo.com'); await nl.erase(before); assert.equal(await nl.byEmail(1, 'ana@exemplo.com'), null, 'o e-mail some'); const gone = await nl.get(before.id); assert.equal(gone.status, 'saiu'); assert.equal(gone.profile, null); assert.match(gone.email, /^apagado-\d+@apagado\.invalid$/);
  });

  it('nada é dado como enviado sem sair: envio desligado, erro de conta e a marca do que foi aprovado', async () => {
    while (await send.sendTick()); assert.equal((await q("SELECT 1 FROM newsletter_issues WHERE status = 'enviando'")).length, 0, 'a edição retomada no teste anterior termina (a trava não pausa de novo a cada lote)');
    // o tipo de erro decide o que acontece com a fila
    const C = engine.classify;
    assert.equal(C({ code: 'EAUTH', responseCode: 535, message: 'Invalid login' }), 'conta'); assert.equal(C({ responseCode: 454, message: 'Throttling failure: Daily message quota exceeded' }), 'conta');
    assert.equal(C({ responseCode: 554, message: 'Message rejected: Email address is not verified' }), 'conta'); assert.equal(C({ responseCode: 454, message: 'Throttling failure: Maximum sending rate exceeded' }), 'tentar');
    assert.equal(C({ code: 'ETIMEDOUT', command: 'CONN', message: 'Connection timeout' }), 'tentar'); assert.equal(C({ responseCode: 550, message: 'Mailbox does not exist' }), 'destino');
    assert.equal(C({ code: 'ECONNRESET', command: 'DATA', message: 'socket hang up' }), 'incerto', 'caiu no meio: não repete');
    // a marca do conteúdo não muda por causa da ordem das chaves no banco: salvar sem mudar nada não derruba a aprovação
    let i = await issues.create({ projectId: 1, template: 'especial', sendOn: day(3), userId: user.id });
    i = (await issues.save(i, { subject: 'Edição especial', preheader: 'Um recado.', blocks: [{ tipo: 'texto', titulo: 'Recado', texto: 'Um parágrafo.' }] }, user.id)).issue;
    const seen = issues.hashOf(i);
    await assert.rejects(issues.approve(i, user, 'marca-de-outra-versao'), /mudou depois/);
    i = await issues.approve(i, user, seen); assert.equal(i.status, 'aprovada'); assert.equal(i.content_hash, seen);
    const same = await issues.save(i, { subject: i.subject, preheader: i.preheader, blocks: i.blocks }, user.id); assert.equal(same.changed, false); assert.equal(same.issue.status, 'aprovada');
    // envio desligado (fora do modo de teste do servidor): a edição pronta não começa, e a que estava saindo pausa sem marcar ninguém como enviado
    await sub('dora@exemplo.com'); await issues.arm(i, { trigger: 'agora' });
    config.mailDryRun = false;
    try {
      assert.equal(engine.can(await nl.smtp(1)), false); assert.equal((await nl.subscribe({ projectId: 1, email: 'nova@exemplo.com' })).error, 'As inscrições ainda não abriram. Volte em alguns dias.');
      assert.equal(await send.triggerTick(), 0); assert.equal((await issues.get(i.id)).status, 'aprovada', 'volta para aprovada'); assert.equal((await q('SELECT 1 FROM newsletter_sends WHERE issue_id = $1', [i.id])).length, 0);
      assert.ok((await q("SELECT 1 FROM notifications WHERE type = 'newsletter' AND title LIKE '%envio está desligado%'")).length >= 1);
    } finally { config.mailDryRun = true; }
    await issues.arm(await issues.get(i.id), { trigger: 'agora' }); assert.equal(await send.triggerTick(), 1);
    const n = engine.outbox.length; config.mailDryRun = false;
    try { assert.equal(await send.sendTick(), 0); } finally { config.mailDryRun = true; }
    const p = await issues.get(i.id); assert.equal(p.status, 'pausada'); assert.equal(p.pause_kind, 'desligado'); assert.equal(engine.outbox.length, n);
    assert.equal((await q("SELECT 1 FROM newsletter_sends WHERE issue_id = $1 AND status <> 'fila'", [i.id])).length, 0, 'ninguém foi marcado como enviado');
    // retomar segue de onde parou; quem falhou pode ser mandado de novo, a pedido
    await send.resume(p); assert.equal((await issues.get(i.id)).safety_ack, false, 'só a pausa da trava dobra o limite');
    while (await send.sendTick()); assert.equal((await issues.get(i.id)).status, 'enviada');
    const d = await one("SELECT d.id FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE d.issue_id = $1 AND s.email = 'dora@exemplo.com'", [i.id]);
    await q("UPDATE newsletter_sends SET status = 'erro', error = '550 recusado' WHERE id = $1", [d.id]); const st = await issues.stats(i.id); assert.equal(st.errors, 1);
    assert.equal(await send.requeue(await issues.get(i.id), 'erro'), 1); assert.equal((await issues.get(i.id)).status, 'enviando');
    while (await send.sendTick()); assert.equal((await issues.get(i.id)).status, 'enviada'); assert.equal((await one('SELECT status FROM newsletter_sends WHERE id = $1', [d.id])).status, 'aceito');
    // a rotina não monta de novo a edição que alguém apagou
    assert.equal(R.cleanBlocks([{ tipo: 'constructor' }, { tipo: 'texto', texto: 'Oi', bg: 'constructor' }]).length, 1); assert.equal(R.cleanBlocks([{ tipo: 'texto', texto: 'Oi', bg: 'constructor' }])[0].bg, 'branco');
  });

  it('o montador só aceita o que conhece', () => {
    assert.deepEqual(R.cleanBlocks('x'), []); assert.equal(R.cleanBlocks(Array.from({ length: 60 }, () => ({ tipo: 'divisor' }))).length, R.MAX_BLOCKS);
    const [b] = R.cleanBlocks([{ tipo: 'resumao', post_ids: ['3', 3, 'x', -1, 4], bg: 'rosa', extra: 'fora' }]); assert.deepEqual(b.post_ids, [3, 4]); assert.equal(b.bg, 'branco'); assert.equal(b.extra, undefined);
    const out = R.render({ blocks: R.cleanBlocks([{ tipo: 'texto', texto: 'Oi', bg: 'preto' }, { tipo: 'divisor' }]) }); assert.match(out.html, /background:#0A0A0A/); assert.match(out.html, /\{\{UNSUB\}\}/);
  });
});
