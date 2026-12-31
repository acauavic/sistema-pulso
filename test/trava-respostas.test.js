const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const R = require('../src/services/commentReplies');
const { flawOf, flawOfDm } = require('../src/services/replyCheck');

describe('Trava do texto da IA nas respostas a comentários', () => {
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch; const sent = []; let pub; let user; let app; let gestao; let answer;
  const BAD = 'Qual conselho dele teve mais impacto na sua rotina? 💪🏼 (ops, no emojis in middle, lets make sure) -> Ter alguém que manda a real';
  const add = async (id, reply, extra = {}) => (await q(
    `INSERT INTO social_comments (network, post_ref, platform_post_id, publication_id, comment_id, author_username, author_id, text, commented_at, status, action, reply_text, ai_text, dm_text, dm_status, error)
     VALUES ('instagram','op1','1789',$1,$2,$2,$2,'Doeu demais',now(),$3,'responder',$4,$5,$6,$7,$8) RETURNING id`,
    [pub.id, id, extra.status || 'aprovada', reply, extra.ai === undefined ? reply : extra.ai, extra.dm || null, extra.dms || null, extra.error || null]))[0].id;
  const get = async (id) => (await q('SELECT * FROM social_comments WHERE id = $1', [id]))[0];

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    user = await h.createUser({ name: 'G', email: 'g@t.com', role: 'gestao' }); gestao = h.client(app.base); await gestao.login('g@t.com');
    [pub] = await q(`INSERT INTO episode_publications (project_id, platforms, title, status, results) VALUES ((SELECT min(id) FROM projects), '{instagram}', 'DIU sem anestesia', 'publicado', '[{"platform":"instagram","provider":"outstand","ref":"op1","post_id":"1789","ok":true}]') RETURNING *`);
    Object.assign(h.config.outstand, { key: 'ost', base: 'https://outstand.test', live: true }); h.config.outstandConfigured = true;
    Object.assign(h.config.gemini, { key: 'gem' }); h.config.geminiConfigured = true;
    require('../src/services/outstand').resetCache();
    global.fetch = async (url, opts = {}) => {
      const s = String(url);
      if (s.startsWith('https://generativelanguage.googleapis.com/')) {
        const text = JSON.parse(opts.body).contents[0].parts.map((p) => p.text || '').join('\n');
        const list = JSON.parse(text.slice(text.indexOf('Comentários (JSON):') + 'Comentários (JSON):'.length));
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ itens: list.map((k) => ({ id: k.id, acao: 'responder', motivo: 'relato', confianca: 0.9, ...answer(k) })) }) }] } }] });
      }
      if (!s.startsWith('https://outstand.test')) return realFetch(url, opts);
      if (opts.method === 'POST') { const b = JSON.parse(opts.body); sent.push(b); return Response.json({ success: true, reply_id: `rep-${sent.length}` }); }
      return Response.json({ success: true, data: [{ id: 'IG1', network: 'instagram', username: 'podcastpulso', isActive: 1 }] });
    };
    await R.setConfig({ on: '1' }, { onlyToggle: true });
    await R.setConfig({ mode: 'automatico', per_hour: '60', from: '0', to: '24', dm_on: '1', dm_per_day: '150', invite_on: '1', team_handles: '' });
  });
  after(async () => { global.fetch = realFetch; h.config.outstand.live = false; h.config.geminiConfigured = false; await app.close(); await h.db.close(); });

  it('reconhece os defeitos que foram para a fila de verdade', () => {
    for (const t of [BAD, 'Acompanhe o Pulso toda semana por aqui. {comunidade} Ei', 'O procedimento durou quantos minutos? convite: Toda semana trazemos médicos.',
      'Alguém duvidou de você quando disse o quanto doeu? 🫶--se você quer ser acolhida, nosso perfil aborda isso.', 'Conseguiu se recuperar bem? 🫶-01', 'Você prefere quem debate assim? ✨优质',
      'Toda semana tem reflexão nova por aqui.Você contou que quase não sentiu', 'Seu médico usou anestesia? Fica o convite para nos…', 'Ouvir que nao doi transfere culpa para quem sofre.',
      'Você acha que afasta o médico da prática ou aproxima do público contemporâneo da saúde hoje em dia no dia a dia geral afinal por aí agora hein conta pra gente aqui agora aí mesmo hein tudo bem assim então?']) assert.ok(flawOf(t), t);
  });
  it('deixa passar resposta boa, com emoji no fim, número, abreviação e aspas', () => {
    for (const t of ['Maromba com certeza! O que foi decisivo para você não desistir no meio do caminho?', 'É o Dr. Márcio Martins, médico conhecido por falar sem rodeios. Já tinha visto algum corte dele?',
      'Trocar e passar mal mostra o quanto isso importa. Te deram a opção de anestesiar? ✨ Toda semana debatemos saúde por aqui.', 'Chamar de "beliscão" deslegitima a dor. Avisaram você antes? 🫶',
      'São 2.500 médicos no podcastpulso.com. E você?', 'Que bom, né? Mas nem todo mundo é assim.']) assert.equal(flawOf(t), null, t);
    assert.equal(flawOfDm('Seu relato sobre o DIU ajuda muita gente. Fica o convite: {comunidade}'), null, 'no direct a marca do link é esperada');
    assert.ok(flawOfDm('Voce contou sobre os dias de colica: {comunidade}'));
  });

  it('triagem: resposta com defeito vai para a equipe sem texto; convite com defeito fica de fora', async () => {
    const a = await add('ana', null, { status: 'nova' }); const b = await add('bia', null, { status: 'nova' }); const c = await add('caio', null, { status: 'nova' });
    answer = (k) => (k.usuario === 'ana' ? { resposta: BAD } : k.usuario === 'bia' ? { resposta: 'Passar por isso desgasta. Te avisaram antes?', convite: 'convite: siga {comunidade}', direct: 'Li o que voce contou -> {comunidade}' } : { resposta: `${'Uma frase boa e completa. '.repeat(3)}${'Outra ideia diferente aqui, número um. Mais uma. '.repeat(6)}` });
    await R.classifyPublication(pub.id);
    const ra = await get(a); assert.equal(ra.status, 'equipe'); assert.equal(ra.reply_text, null); assert.match(ra.reason, /veio com defeito/);
    const rb = await get(b); assert.equal(rb.status, 'aprovada'); assert.equal(rb.reply_text, 'Passar por isso desgasta. Te avisaram antes?'); assert.equal(rb.invited, false); assert.equal(rb.dm_text, null);
    const rc = await get(c); assert.equal(rc.status, 'equipe', 'comprida demais: não corta com reticências'); assert.match(rc.reason, /comprido demais/);
    await q('DELETE FROM social_comments');
  });

  it('envio: rascunho antigo na fila não sai, a IA escreve outro; o que a equipe escreveu sai', async () => {
    const old = await add('dani', BAD, { dm: 'Vem: {comunidade}', dms: 'aprovada' });
    const human = await add('eli', 'Nossa, que bom que tudo ficou bem...', { ai: BAD });
    const t0 = new Date('2026-12-24T15:00:00Z');
    assert.equal(Number((await R.sendTick({ now: t0 })).id), Number(human));
    assert.equal(sent.at(-1).content, 'Nossa, que bom que tudo ficou bem...');
    let r = await get(old); assert.equal(r.status, 'nova'); assert.equal(r.reply_text, null); assert.equal(r.dm_status, null);
    assert.equal((await q("SELECT count(*)::int n FROM jobs WHERE kind = 'comentarios_ia' AND ref_id = $1 AND status = 'queued'", [pub.id]))[0].n, 1);
    answer = () => ({ resposta: 'Isso assusta mesmo. Você teve apoio na hora?' });
    await R.classifyPublication(pub.id);
    r = await get(old); assert.equal(r.status, 'aprovada'); assert.equal(r.reply_text, 'Isso assusta mesmo. Você teve apoio na hora?');
    assert.ok(!sent.some((x) => /emojis|->/.test(x.content)));
    await q('DELETE FROM social_comments');
  });

  it('Tentar de novo todas: as boas voltam para a fila e as com defeito são escritas de novo', async () => {
    const good = await add('fe', 'Dez dias com dor é muito. Te orientaram?', { status: 'erro', error: 'x' });
    const bad = await add('gi', BAD, { status: 'erro', error: 'x' });
    const res = await gestao.act('/social/comentarios/tentar-todas', {}, { from: '/social/comentarios' });
    assert.equal(res.status, 302);
    assert.equal((await get(good)).status, 'aprovada'); assert.equal((await get(bad)).status, 'nova');
    const page = (await gestao.get('/social/comentarios')).text;
    assert.match(page, /1 resposta voltou para a fila/); assert.match(page, /A IA vai escrever de novo 1 resposta que tinha defeito no texto/);
  });

  it('à mão: a resposta pública não aceita a marca {comunidade}', async () => {
    const id = await add('hugo', null, { status: 'equipe' });
    assert.match((await R.setReply(id, 'Vem com a gente {comunidade}', user.id)).error, /não leva marca/);
    assert.equal((await get(id)).status, 'equipe');
  });
});
