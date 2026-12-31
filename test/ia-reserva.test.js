const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const ai = require('../src/services/ai');
const claude = require('../src/services/claude');
const gemini = require('../src/services/gemini');
const C = require('../src/services/aiCatalog');
const usage = require('../src/services/aiUsage');

// IA com principal e reserva: a mesma chamada funciona no Claude e no Gemini, a reserva assume quando a principal falha, e a gestão
// escolhe tudo em Gestão > Sistema > IA. As duas APIs são simuladas: nada sai daqui.
describe('IA: principal, reserva e a tela da gestão', () => {
  const as = {}; let app;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const realFetch = global.fetch;
  const sent = { claude: [], gemini: [] }; let onClaude; let onGemini;
  const CLAUDE = 'https://api.anthropic.com/'; const GEMINI = 'https://generativelanguage.googleapis.com/';
  const cMsg = (content, extra = {}) => ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, content, ...extra });
  const cText = (t, extra) => Response.json(cMsg([{ type: 'text', text: t }], extra));
  const cErr = (status, type, message) => Response.json({ type: 'error', error: { type, message } }, { status });
  const gText = (t) => Response.json({ candidates: [{ content: { parts: [{ text: t }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } });
  const gErr = (status, message) => Response.json({ error: { message } }, { status });
  const sse = (events) => new Response(events.map((e) => (e.type ? `event: ${e.type}\n` : '') + `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  const cStream = (texts, end = true) => sse([
    { type: 'message_start', message: cMsg([], { stop_reason: null }) }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...texts.map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
    ...(end ? [{ type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }, { type: 'message_stop' }]
      : [{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]),
  ]);
  const both = (on = true) => { h.config.anthropic.key = on ? 'sk-t' : ''; h.config.anthropicConfigured = on; h.config.gemini.key = 'g-t'; h.config.geminiConfigured = true; };
  const json = (feature = 'corte_textos', extra = {}) => ai.generateJson({ feature, parts: [{ text: 'oi' }], schema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'] }, attempts: 3, ...extra });

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['prod', 'produtora']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith(CLAUDE)) { const b = JSON.parse(opts.body); sent.claude.push(b); return onClaude(b, sent.claude.length); }
      if (u.startsWith(GEMINI)) { const b = JSON.parse(opts.body); b.url = u; sent.gemini.push(b); return onGemini(b, sent.gemini.length); }
      return realFetch(url, opts);
    };
  });
  beforeEach(async () => {
    ai.resetPauses(); both(); sent.claude.length = 0; sent.gemini.length = 0;
    onClaude = () => cText('{"ok":true}'); onGemini = () => gText('{"ok":true}');
    await q('DELETE FROM ai_usage'); await q("DELETE FROM app_settings WHERE key = 'ia_rotas'"); await q('DELETE FROM notifications');
  });
  after(async () => { global.fetch = realFetch; both(false); h.config.gemini.key = ''; h.config.geminiConfigured = false; await app.close(); await h.db.close(); });

  it('todo recomendado existe no catálogo, e a reserva é de outra conta', () => {
    for (const k of Object.keys(C.FEATURES)) {
      const r = C.recommended(k); const ids = C.modelsFor(k).map((m) => m.id);
      assert.ok(ids.includes(r.primary) && ids.includes(r.backup), k);
      if (C.FEATURES[k].needs === 'imagem') assert.notEqual(r.primary, r.backup); // só o Gemini desenha: a reserva é outro modelo da mesma conta
      else assert.notEqual(C.providerOf(r.primary), C.providerOf(r.backup), k);
      assert.ok(C.GROUPS[C.FEATURES[k].group], k);
    }
  });

  it('o mesmo pedido vai para o Claude no formato dele: esquema fechado, "pode ser vazio", imagem e sem temperatura', async () => {
    const schema = { type: 'OBJECT', required: ['t'], properties: { t: { type: 'STRING', nullable: true }, k: { type: 'STRING', enum: ['a', 'b'], nullable: true }, l: { type: 'ARRAY', maxItems: 3, items: { type: 'OBJECT', properties: { n: { type: 'NUMBER' } } } } } };
    const { data, model } = await ai.generateJson({ feature: 'corte_textos', system: 'S', parts: [{ text: 'veja' }, ai.imagePart(Buffer.from('jpg'))], schema, temperature: 0.7 });
    assert.deepEqual(data, { ok: true }); assert.equal(model, 'claude-sonnet-5-6'); assert.equal(sent.gemini.length, 0);
    const b = sent.claude[0];
    assert.equal(b.temperature, undefined); assert.equal(b.system, 'S'); assert.equal(b.output_config.effort, 'low'); assert.ok(b.max_tokens > 0);
    assert.deepEqual(b.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') } });
    const s = b.output_config.format.schema;
    assert.equal(s.additionalProperties, false); assert.deepEqual(s.properties.t.type, ['string', 'null']); assert.deepEqual(s.properties.k.enum, ['a', 'b', null]);
    assert.equal(s.properties.l.maxItems, undefined); assert.match(s.properties.l.description, /máximo de itens: 3/); assert.equal(s.properties.l.items.additionalProperties, false);
    const back = gemini.toGeminiSchema(s); // e de volta
    assert.equal(back.properties.t.type, 'STRING'); assert.equal(back.properties.t.nullable, true); assert.ok(!JSON.stringify(back).includes('additionalProperties'));
  });

  it('sem a chave do Claude, tudo segue no Gemini como antes', async () => {
    both(false);
    await json();
    assert.equal(sent.claude.length, 0); assert.equal(sent.gemini.length, 1);
    assert.equal(await ai.ready('corte_textos'), true);
    h.config.geminiConfigured = false;
    assert.match(await ai.whyOff('corte_textos'), /não está configurada/);
    await assert.rejects(json(), /não está configurada/);
  });

  it('conta sem crédito: a reserva atende na hora, a gestão recebe um aviso só, e a próxima chamada já vai direto na reserva', async () => {
    onClaude = () => cErr(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.');
    await json(); await json();
    assert.equal(sent.claude.length, 1, 'não insiste na conta parada'); assert.equal(sent.gemini.length, 2);
    const rows = await q('SELECT provider, ok, backup FROM ai_usage ORDER BY id');
    assert.deepEqual(rows, [{ provider: 'anthropic', ok: false, backup: false }, { provider: 'gemini', ok: true, backup: true }, { provider: 'gemini', ok: true, backup: true }]);
    await new Promise((r) => { setTimeout(r, 150); });
    const notes = await q('SELECT title, body, url FROM notifications');
    assert.equal(notes.length, 1); assert.match(notes[0].title, /conta do Claude ficou sem crédito/); assert.equal(notes[0].url, '/gestao/ia');
    assert.match((await usage.stops())[0].text, /créditos do Claude acabaram/);
  });

  it('as duas contas sem crédito: tenta as duas e o erro diz crédito, sem repetir à toa', async () => {
    onClaude = () => cErr(402, 'billing_error', 'low'); onGemini = () => gErr(402, 'Your prepayment credits are depleted.');
    await assert.rejects(json(), (e) => { assert.equal(e.kind, 'credito'); assert.equal(e.retryable, false); assert.match(ai.friendlyError(e), /créditos da IA acabaram/); return true; });
    assert.equal(sent.claude.length, 1); assert.equal(sent.gemini.length, 1);
    assert.equal(require('../src/services/jobs').retryDelay(await json().catch((e) => e), 1), null);
  });

  it('sobrecarga: duas tentativas na principal e depois a reserva; passageiro nas duas deixa o trabalho tentar mais tarde', async () => {
    onClaude = () => cErr(529, 'overloaded_error', 'Overloaded');
    await json();
    assert.equal(sent.claude.length, 2); assert.equal(sent.gemini.length, 1);
    ai.resetPauses(); onGemini = () => gErr(503, 'unavailable');
    const err = await json().catch((e) => e);
    assert.ok(require('../src/services/jobs').retryDelay(err, 1) > 0);
  });

  it('recusa, resposta cortada e texto fora do formato também passam para a reserva', async () => {
    onClaude = () => cText('', { stop_reason: 'refusal', content: [] });
    await json(); assert.equal(sent.claude.length, 1); assert.equal(sent.gemini.length, 1);
    onClaude = () => cText('{"ok":tr', { stop_reason: 'max_tokens' });
    await json(); assert.equal(sent.gemini.length, 2);
    onClaude = () => cText('não é json');
    assert.deepEqual((await json()).data, { ok: true }); assert.equal(sent.gemini.length, 3);
  });

  it('Gemini de principal e Claude de reserva: a leitura dos quadros troca de lado', async () => {
    onGemini = () => gErr(402, 'Your prepayment credits are depleted.');
    const { model } = await json('quadros');
    assert.equal(model, 'claude-sonnet-5-6'); assert.equal(sent.gemini.length, 1); assert.equal(sent.claude.length, 1);
  });

  const TOOL = { name: 'tarefas', description: 'd', parameters: { type: 'OBJECT', properties: { quem: { type: 'STRING' } } } };
  const useTool = () => Response.json(cMsg([{ type: 'thinking', thinking: 'x', signature: 'sig' }, { type: 'tool_use', id: 'tu_1', name: 'tarefas', input: { quem: 'eu' } }], { stop_reason: 'tool_use' }));
  const answer = (name) => ({ role: 'user', parts: [{ functionResponse: { name, response: { resultado: [1] } } }] });

  it('assistente com ferramenta: no mesmo modelo o turno volta intacto; se a reserva assume no meio, a conversa segue', async () => {
    const contents = [{ role: 'model', parts: [{ text: 'fala antiga' }] }, { role: 'user', parts: [{ text: 'minhas tarefas?' }] }];
    onClaude = () => useTool();
    const r = await ai.chat({ feature: 'assistente', system: 'S', contents, tools: [TOOL] });
    assert.deepEqual(r.calls, [{ name: 'tarefas', args: { quem: 'eu' } }]);
    assert.equal(sent.claude[0].messages[0].role, 'user', 'a conversa começa por quem pergunta');
    assert.deepEqual(sent.claude[0].tools[0].cache_control, { type: 'ephemeral' }); assert.equal(sent.claude[0].tools[0].input_schema.type, 'object');
    contents.push(r.turn, answer('tarefas'));
    onClaude = () => cText('Uma tarefa.');
    assert.equal((await ai.chat({ feature: 'assistente', contents, tools: [TOOL] })).text, 'Uma tarefa.');
    const m = sent.claude[1].messages;
    assert.equal(m[1].content[0].type, 'thinking'); assert.deepEqual(m[2].content[0], { type: 'tool_result', tool_use_id: 'tu_1', content: '{"resultado":[1]}' });
    // o Claude cai: o Gemini recebe a consulta como texto (ela não tem a assinatura dele)
    onClaude = () => cErr(402, 'billing_error', 'low'); onGemini = () => gText('Uma, pelo Gemini.');
    assert.equal((await ai.chat({ feature: 'assistente', contents, tools: [TOOL] })).text, 'Uma, pelo Gemini.');
    const g = JSON.stringify(sent.gemini[0].contents);
    assert.ok(!g.includes('functionCall') && !g.includes('functionResponse') && !g.includes('native')); assert.match(g, /Resultado de tarefas/);
  });

  it('consulta pedida pelo Gemini chega ao Claude com um id que casa com a resposta', () => {
    const m = claude.toMessages([{ role: 'user', parts: [{ text: 'a' }] }, { role: 'model', parts: [{ functionCall: { name: 'tarefas', args: {} } }], native: { provider: 'gemini', model: 'g' } }, answer('tarefas')], 'claude-sonnet-5-6');
    assert.equal(m[1].content[0].type, 'tool_use'); assert.equal(m[2].content[0].tool_use_id, m[1].content[0].id);
  });

  it('resposta ao vivo: chega aos pedaços; caindo no meio, a tela apaga e a reserva recomeça', async () => {
    const ask = async () => { const ev = []; const r = await ai.chatStream({ feature: 'assistente', contents: [{ role: 'user', parts: [{ text: 'oi' }] }], attempts: 1, onText: (t) => ev.push(t), onReset: () => ev.push('RESET') }); return { ev, r }; };
    onClaude = () => cStream(['Bom ', 'dia.']);
    let { ev, r } = await ask();
    assert.deepEqual(ev, ['Bom ', 'dia.']); assert.equal(r.text, 'Bom dia.');
    onClaude = () => cStream(['Bom '], false);
    onGemini = () => sse([{ candidates: [{ content: { parts: [{ text: 'Olá.' }] }, finishReason: 'STOP' }] }]);
    ({ ev, r } = await ask());
    assert.deepEqual(ev, ['Bom ', 'RESET', 'Olá.']); assert.equal(r.text, 'Olá.');
  });

  it('preço: Haiku acima de 100 mil tokens, busca na web, cache e a mudança do Gemini em 01/01/2027', () => {
    const base = { provider: 'anthropic', model: 'claude-haiku-5-5' };
    assert.ok(Math.abs(usage.cost({ ...base, input_tokens: 100_000 }) - 0.01) < 1e-9);
    assert.ok(Math.abs(usage.cost({ ...base, input_tokens: 200_000 }) - 0.1) < 1e-9);
    assert.ok(Math.abs(usage.cost({ ...base, searches: 2 }) - 0.02) < 1e-9);
    assert.ok(Math.abs(usage.cost({ provider: 'anthropic', model: 'claude-sonnet-5-6', input_tokens: 1e6, cache_write: 1e6, cached_tokens: 1e6 }) - 2.6) < 1e-9);
    assert.equal(C.priceOf('gemini-3.8-flash', new Date('2026-12-31T23:00:00-03:00')).input, 0.75);
    assert.equal(C.priceOf('gemini-3.8-flash', new Date('2027-01-01T00:30:00-03:00')).input, 1.5);
  });

  it('a tela: troca o modelo, desliga a função, desativa a conta, muda todas e volta ao recomendado; só para quem cuida das integrações', async () => {
    const post = (path, data) => as.gestao.act(path, data, { from: '/gestao/ia' });
    let t = (await as.gestao.get('/gestao/ia')).text;
    assert.match(t, /Textos dos cortes/); assert.match(t, /Claude Sonnet 5\.6/); assert.match(t, /reserva Gemini 3\.8 Flash/); assert.ok(!t.includes('sk-t') && !t.includes('g-t"'), 'a chave nunca aparece');
    assert.equal((await as.prod.get('/gestao/ia')).status, 403);
    assert.equal((await as.prod.act('/gestao/ia/funcao/ideias', { ativo: '0' }, { from: '/' })).status, 403);

    await post('/gestao/ia/funcao/corte_textos', { principal: 'gemini-3.8-flash', reserva: '' });
    onGemini = () => gErr(402, 'Your prepayment credits are depleted.');
    await assert.rejects(json(), /402/); assert.equal(sent.claude.length, 0, 'sem reserva: não passa para ninguém');
    onGemini = () => gText('{"ok":true}'); ai.resetPauses();
    await post('/gestao/ia/funcao/corte_textos', { principal: 'gemini-3.8-flash', reserva: 'gemini-3.8-flash' });
    assert.match((await as.gestao.get('/gestao/ia')).text, /precisa ser um modelo diferente/);
    await post('/gestao/ia/funcao/noticias_busca', { principal: 'claude-haiku-5-5', reserva: '' });
    assert.match((await as.gestao.get('/gestao/ia')).text, /Escolha um modelo da lista/);

    await post('/gestao/ia/funcao/sugerir_texto', { ativo: '0' });
    assert.match(await ai.whyOff('sugerir_texto'), /desligada em Gestão/); assert.equal(await ai.ready('ideias'), true, 'as outras seguem');
    const off = await as.gestao.act('/social/ia/texto', { campo: 'titulo', atalho: 'variar' }, { from: '/social/novo', json: true }).catch(() => null);
    if (off) assert.notEqual(off.status, 500);

    await post('/gestao/ia/provedor/anthropic', { ativo: '0' });
    sent.claude.length = 0; await json('ideias'); assert.equal(sent.claude.length, 0);
    t = (await as.gestao.get('/gestao/ia')).text; assert.match(t, /Hoje: Gemini 3\.8 Flash, porque o Claude está desativado/);
    await post('/gestao/ia/provedor/anthropic', { ativo: '1' });

    await post('/gestao/ia/todas', { principal: 'claude-haiku-5-5', reserva: 'gemini-3.8-flash' });
    let o = (await ai.overview()).features; const by = (k) => o.find((f) => f.key === k);
    assert.equal(by('assistente').primary, 'claude-haiku-5-5'); assert.notEqual(by('noticias_busca').primary, 'claude-haiku-5-5', 'busca na web fica como estava'); assert.equal(by('sugerir_texto').on, false);
    await post('/gestao/ia/recomendado', {});
    o = (await ai.overview()).features; assert.ok(o.every((f) => f.isRecommended)); assert.equal(by('sugerir_texto').on, false, 'desligado continua desligado');

    await post('/gestao/ia/provedor/anthropic/testar', {});
    assert.equal(sent.claude.at(-1).model, 'claude-haiku-5-5', 'testa com o mais barato'); assert.match((await as.gestao.get('/gestao/ia')).text, /Claude Haiku 5\.5 respondeu em/);
    const audits = (await q("SELECT action FROM audit_log WHERE action LIKE 'ia.%'")).map((r) => r.action);
    for (const a of ['ia.modelo', 'ia.desligada', 'ia.provedor', 'ia.todas', 'ia.recomendado']) assert.ok(audits.includes(a), a);
    const cons = await as.gestao.get('/gestao/consumo-ia'); assert.equal(cons.status, 200); assert.match(cons.text, /Por modelo/);
  });

  it('chave pelo painel: testa antes de salvar, fica cifrada, ganha da do servidor, sai e volta; nunca aparece em lugar nenhum', async () => {
    const keys = require('../src/services/aiKeys');
    const post = (path, data, who = as.gestao) => who.act(`/gestao/ia/provedor/${path}`, data, { from: who === as.gestao ? '/gestao/ia' : '/' });
    const page = async () => (await as.gestao.get('/gestao/ia')).text;
    const used = []; const inner = global.fetch;
    global.fetch = (url, opts = {}) => { const hd = new Headers(opts.headers); if ([CLAUDE, GEMINI].some((x) => String(url).startsWith(x))) used.push(hd.get('x-goog-api-key') || hd.get('x-api-key') || String(hd.get('authorization')).replace('Bearer ', '')); return inner(url, opts); };
    const logs = []; const real = { warn: console.warn, error: console.error, log: console.log };
    for (const k of Object.keys(real)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
    const A = 'sk-ant-api03-PRIMEIRA-chave-de-teste-AAaa'; const B = 'sk-ant-api03-SEGUNDA-chave-de-teste-BBbb';
    try {
      both(false); // o servidor só tem a do Gemini
      assert.equal((await post('anthropic/chave', { chave: A }, as.prod)).status, 403);
      assert.equal((await post('anthropic/chave/remover', {}, as.prod)).status, 403);
      assert.equal((await q('SELECT 1 FROM ai_keys')).length, 0);

      for (const bad of ['', 'sk-ant-curta', 'AIzaSyQualquerCoisaDoGoogle1234567', `${A} com espaço`, `${A}é`]) await post('anthropic/chave', { chave: bad });
      await post('gemini/chave', { chave: A });
      assert.equal(used.length, 0, 'chave errada nem sai daqui: a do Claude não vai para o Google'); assert.equal((await q('SELECT 1 FROM ai_keys')).length, 0);

      onClaude = () => cErr(401, 'authentication_error', 'invalid x-api-key');
      await post('anthropic/chave', { chave: A });
      assert.match(await page(), /O Claude recusou esta chave/); assert.equal((await q('SELECT 1 FROM ai_keys')).length, 0);
      assert.equal((await q('SELECT 1 FROM ai_usage')).length, 0, 'chave em teste não entra no consumo nem acusa a conta');

      onClaude = () => cText('{"ok":true}'); used.length = 0;
      await post('anthropic/chave', { chave: `  ${A}\n` });
      let t = await page(); assert.match(t, /Chave do Claude salva/); assert.match(t, /cadastrada aqui, final <span class="mono raw">AAaa/);
      const [row] = await q('SELECT * FROM ai_keys'); assert.ok(row.cipher.startsWith('v1.') && !row.cipher.includes('PRIMEIRA')); assert.ok(row.changed_by);
      await json(); assert.deepEqual([...new Set(used)], [A]); assert.equal(sent.gemini.length, 0, 'sem reiniciar, o Claude já é o principal');

      // conta parada: a chave nova tira a pausa e o aviso antigo some
      onClaude = () => cErr(402, 'billing_error', 'low'); await json(); assert.equal((await usage.stops()).length, 1);
      const n = sent.claude.length; await json(); assert.equal(sent.claude.length, n, 'em pausa');
      onClaude = () => cText('{"ok":true}'); used.length = 0;
      await post('anthropic/chave', { chave: B }); assert.equal((await usage.stops()).length, 0);
      await json(); assert.deepEqual([...new Set(used)], [B]);

      // sem crédito, salva e avisa
      onClaude = () => cErr(402, 'billing_error', 'low'); await post('anthropic/chave', { chave: A }); assert.match(await page(), /salva\. Mas a conta está sem crédito/);
      onClaude = () => cText('{"ok":true}');

      // a do painel ganha da do servidor; remover tira as duas; dá para voltar à do servidor
      both(true); assert.equal(await ai.ready('ideias'), true); assert.equal(keys.get('anthropic'), A);
      await post('anthropic/chave/remover', {});
      assert.equal(keys.has('anthropic'), false); t = await page(); assert.match(t, /Chave removida pelo painel/); assert.match(t, /usar a chave do servidor/);
      sent.claude.length = 0; await json(); assert.equal(sent.claude.length, 0); assert.equal((await q('SELECT cipher FROM ai_keys'))[0].cipher, null, 'nada fica guardado');
      await post('anthropic/chave/servidor', {}); assert.equal(keys.get('anthropic'), 'sk-t'); assert.equal((await q('SELECT 1 FROM ai_keys')).length, 0);
      await post('gemini/chave/remover', {}); await post('anthropic/chave/remover', {});
      assert.match(await ai.whyOff('ideias'), /não está configurada/);
      await q('DELETE FROM ai_keys');

      // trocaram o segredo do servidor: a salva não abre, vale a do servidor e a tela pede de novo
      await post('anthropic/chave', { chave: A }); const old = h.config.sessionSecret;
      h.config.sessionSecret = 'outro-segredo'; await q('UPDATE ai_keys SET cipher = cipher'); await q("INSERT INTO ai_keys (provider, cipher) VALUES ('gemini', 'v1.x.y.z')");
      await ai.ready('ideias'); assert.equal(keys.get('gemini'), 'g-t', 'cifra inválida: vale a do servidor'); assert.match(await page(), /não pôde ser lida/);
      h.config.sessionSecret = old;

      const audits = await q("SELECT * FROM audit_log WHERE action LIKE 'ia.chave%'");
      for (const a of ['ia.chave', 'ia.chave_removida', 'ia.chave_servidor']) assert.ok(audits.some((x) => x.action === a), a);
      const everywhere = JSON.stringify([audits, logs, await q('SELECT * FROM ai_usage'), await q('SELECT * FROM notifications'), await page(), (await as.gestao.get('/auditoria')).text]);
      for (const secret of ['PRIMEIRA', 'SEGUNDA', 'sk-ant-api03']) assert.ok(!everywhere.includes(secret), secret);
    } finally { Object.assign(console, real); global.fetch = inner; await q('DELETE FROM ai_keys'); await ai.ready('ideias'); }
  });

  it('nenhuma tela ou serviço fala direto com um modelo: tudo passa por services/ai.js', () => {
    const fs = require('fs'); const path = require('path'); const root = path.join(__dirname, '../src'); const bad = [];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((f) => {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (!['public', 'migrations'].includes(f.name)) walk(p); return; }
      if (!/\.js$/.test(f.name) || f.name.startsWith('._') || ['ai.js', 'aiCatalog.js', 'aiKeys.js', 'gemini.js', 'claude.js', 'config.js'].includes(f.name)) return;
      if (/geminiConfigured|anthropicConfigured|require\('[./\w]*\/(gemini|claude)'\)/.test(fs.readFileSync(p, 'utf8'))) bad.push(path.relative(root, p));
    });
    walk(root);
    assert.deepEqual(bad, []);
  });
});
