const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const gate = require('../src/services/copyGate');
const dossier = require('../src/services/guestDossier');
const clipsSvc = require('../src/services/clips');
const fin = require('../src/services/finalization');
const A = require('../src/services/commentAutomation');
const ai = require('../src/services/ai');
const jobs = require('../src/services/jobs');

// Dossiê do convidado e portão de qualidade de copy: a IA escreve sabendo quem é a pessoa, e um revisor reescreve o que ficou
// genérico antes de guardar. As chamadas de IA são simuladas e separadas pela função (dossiê, redator, revisor).
describe('Copy: dossiê do convidado, conferência fixa e revisor', () => {
  const as = {}; let app; let ep; let guest; const realFetch = global.fetch;
  const q = (sql, p) => h.db.query(sql, p).then((r) => r.rows);
  const drain = async () => { for (let i = 0; i < 10 && await jobs.runNext(); i += 1); };
  const asked = { dossie: [], redator: [], revisor: [], outro: [] }; let answer = {};
  const FALA = 'Eu fazia plantão de domingo a domingo. Um dia minha esposa falou: ou você larga os plantões ou a gente se separa. Foi o ultimato. Em 2019 eu abri a primeira clínica com 40 mil reais emprestados e quebrei em dois anos. Hoje são três unidades e 120 funcionários. Médico que não entende de negócio vira refém do plantão. ';
  const BRIEF = { quem: 'médico que largou os plantões depois de um ultimato da esposa e hoje tem três clínicas', credenciais: ['três unidades', '120 funcionários'], historia: ['Fazia plantão de domingo a domingo', 'Em 2019 abriu a primeira clínica com 40 mil reais emprestados e quebrou em dois anos'],
    teses: ['Médico que não entende de negócio vira refém do plantão'], numeros: [{ valor: '40 mil', contexto: 'dinheiro emprestado para a primeira clínica' }, { valor: '700 mil', contexto: 'faturamento que ninguém disse' }], publico: 'médico que vive de plantão e quer sair', promessa: 'ele conta o ultimato que recebeu em casa e por que quebrou a primeira clínica.', buscas: ['Como sair do plantão', 'abrir clínica médica'], expressoes: ['refém do plantão'], cuidado: '' };
  const GOOD = { titulo: 'O ultimato que me tirou dos plantões', legenda: 'Plantão de domingo a domingo quase custou o casamento dele. Sandro abriu a primeira clínica com 40 mil emprestados e quebrou em dois anos. O que fez você repensar o plantão?', textos_capa: ['Ou eu ou o plantão', 'Quebrei em dois anos', 'Refém do plantão'],
    gancho_capa: 'O ultimato que acabou com os plantões', destaque_capa: 'ultimato', apoio_capa: 'Ele abriu a clínica com 40 mil emprestados', frase_literal: 'ou você larga os plantões ou a gente se separa', hashtags: ['plantaomedico', 'Gestão de Clínica', 'reels', 'carreiramedica'], motivo_direct: 'o episódio em que ele conta como quebrou a primeira clínica.',
    chamadas: { instagram: 'Manda para o colega que está no terceiro plantão da semana e segue o Pulso.', tiktok: 'Segue o Pulso: no próximo corte ele conta como quebrou a primeira clínica.', youtube: 'Inscreva-se e veja no canal o episódio em que ele conta por que quebrou em dois anos.', facebook: 'Compartilhe com o médico que vive de plantão.', linkedin: 'O que fez você rever a rotina de plantões?', threads: 'Qual foi o seu ultimato para mudar de rotina?', x: 'Médico sem noção de negócio vira refém do plantão. Episódio completo no canal do Pulso.' } };
  const BAD = { ...GOOD, titulo: 'O verdadeiro valor do tempo na carreira', legenda: 'Sandro Ferraz fala sobre a importância de equilibrar carreira e família. O que você acha?', chamadas: { ...GOOD.chamadas, instagram: 'Siga o Pulso para mais conversas sobre carreira e saúde.' } };

  before(async () => {
    await h.resetDb(); app = await h.startServer();
    for (const [k, role] of [['gestao', 'gestao'], ['editor', 'editor_video']]) { await h.createUser({ name: k, email: `${k}@t.com`, role }); as[k] = h.client(app.base); await as[k].login(`${k}@t.com`); }
    [guest] = await q("INSERT INTO guests (name, status, instagram) VALUES ('Sandro Ferraz', 'gravado', 'sandroferraz') RETURNING *");
    [ep] = await q("INSERT INTO episodes (number, title, status, guest_id) VALUES (26, 'Conversa com Sandro Ferraz', 'em_finalizacao', $1) RETURNING *", [guest.id]);
    h.config.gemini.key = 'g-t'; h.config.geminiConfigured = true;
    global.fetch = async (url, opts = {}) => {
      if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, opts);
      const b = JSON.parse(opts.body); const sys = b.systemInstruction?.parts?.[0]?.text || ''; const text = b.contents[0].parts[0].text;
      const who = /dossiê de um convidado/.test(sys) ? 'dossie' : /revisor de copy/.test(sys) ? 'revisor' : /UM corte vertical/.test(text) ? 'redator' : 'outro';
      asked[who].push(text);
      const out = typeof answer[who] === 'function' ? answer[who](asked[who].length, text) : answer[who];
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(out || {}) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
    };
  });
  beforeEach(async () => { for (const k of Object.keys(asked)) asked[k].length = 0; answer = { dossie: BRIEF, redator: GOOD, revisor: { nota: 9, problemas: [], ...GOOD } }; require('../src/services/postMetrics').resetExamples(); });
  after(async () => { global.fetch = realFetch; h.config.gemini.key = ''; h.config.geminiConfigured = false; await app.close(); await h.db.close(); });

  it('conferência fixa: reprova o genérico, o relato, a chamada sem motivo, a repetição e o número que ninguém disse; aprova o específico', () => {
    const codes = (p, ctx) => gate.lint(p, ctx).map((i) => `${i.campo}:${i.codigo}`);
    assert.deepEqual(codes({ titulo: GOOD.titulo, capas: GOOD.textos_capa, gancho_capa: GOOD.gancho_capa, legenda: GOOD.legenda, chamadas: GOOD.chamadas }, { transcript: FALA, brief: BRIEF }), [], 'texto específico e fiel passa limpo');
    assert.deepEqual(codes({ legenda: 'Sandro Ferraz fala sobre a importância de equilibrar carreira e família. O que você acha?' }), ['legenda:generico', 'legenda:relato', 'legenda:pergunta_vaga']);
    assert.deepEqual(codes({ chamadas: { instagram: 'Siga o Pulso para mais conversas sobre carreira e saúde.', youtube: 'Inscreva-se para acompanhar os episódios completos.', tiktok: GOOD.chamadas.tiktok } }), ['chamadas.instagram:chamada_generica', 'chamadas.youtube:chamada_generica']);
    assert.deepEqual(codes({ titulo: 'Liderança', capas: ['Descubra o segredo'] }), ['titulo:curto', 'capas.0:generico']);
    assert.deepEqual(codes({ titulo: 'Ou eu ou o plantão', capas: ['Ou eu ou o plantão'], legenda: 'Ou eu, ou o plantão. E ele largou.' }), ['capas.0:repete', 'legenda:repete']);
    assert.deepEqual(codes({ titulo: 'Como faturei 700 mil com três clínicas' }, { transcript: FALA }), ['titulo:numero'], '700 mil ninguém disse; três, sim (por extenso)');
    assert.deepEqual(codes({ titulo: 'Abri a clínica com 40 mil emprestados em 2019' }, { transcript: FALA }), []);
    assert.deepEqual(codes({ legenda: 'Esse protocolo cura a ansiedade de quem vive de plantão, garantido.' }), ['legenda:promessa']);
    assert.deepEqual(codes({ legenda: 'Ela tinha um cargo garantido de procuradora e largou. Quem procura estabilidade entende o medo.' }), [], 'cargo garantido e procura não são promessa de cura');
    assert.deepEqual(codes({ legenda: 'O renomado médico conta por que largou o plantão em 2019.' }, { transcript: FALA }), ['legenda:autoridade_vazia']);
    assert.equal(gate.fieldLabel('chamadas.youtube', { youtube: 'YouTube' }), 'chamada do YouTube'); assert.equal(gate.fieldLabel('capas.1'), 'texto de capa 2');
  });

  it('dossiê: sai das falas dos cortes, tira número que ninguém disse, é refeito quando a conversa inteira chega e o da equipe nunca é trocado', async () => {
    assert.equal(await dossier.ensure(ep.id), null, 'sem material, sem dossiê (e sem chamada)'); assert.equal(asked.dossie.length, 0);
    await q("INSERT INTO episode_clips (title, source, status, episode_id, transcript) SELECT 'Corte ' || i, 'upload', 'pronto', $1, 'Parte ' || i || '. ' || $2 FROM generate_series(1, 6) i", [ep.id, FALA]);
    await q("INSERT INTO episode_clips (title, source, status, episode_id, transcript) VALUES ('Corte 1 (teste)', 'upload', 'pronto', $1, 'Parte 1. ' || $2)", [ep.id, FALA]); // versão de teste do mesmo corte: conta uma vez
    const [a, b] = await Promise.all([dossier.ensure(ep.id), dossier.ensure(ep.id)]);
    assert.equal(asked.dossie.length, 1, 'dois cortes chegando juntos esperam o mesmo dossiê'); assert.deepEqual(a, b);
    assert.match(asked.dossie[0], /falas dos cortes já separados/); assert.equal((asked.dossie[0].match(/Parte 1\./g) || []).length, 1); assert.match(asked.dossie[0], /Nome no cadastro: Sandro Ferraz/);
    assert.equal(a.source, 'cortes'); assert.equal(a.by, 'ia'); assert.deepEqual(a.numeros.map((n) => n.valor), ['40 mil'], '700 mil não foi dito');
    assert.deepEqual(a.buscas, ['como sair do plantão', 'abrir clínica médica']); assert.equal(a.promessa, 'ele conta o ultimato que recebeu em casa e por que quebrou a primeira clínica.');
    await dossier.ensure(ep.id); assert.equal(asked.dossie.length, 1, 'pronto e atual: não chama de novo');
    await q('INSERT INTO episode_transcripts (episode_id, text, segments, duration_ms) VALUES ($1, $2, $3, 600000)', [ep.id, FALA.repeat(8), JSON.stringify([{ start_ms: 0, end_ms: 5000, text: FALA }])]);
    const full = await dossier.ensure(ep.id);
    assert.equal(asked.dossie.length, 2); assert.equal(full.source, 'episodio'); assert.match(asked.dossie[1], /Conversa inteira:/);
    const block = dossier.forPrompt(full);
    assert.match(block, /DOSSIÊ DO CONVIDADO/); assert.match(block, /Quem é: médico que largou os plantões/); assert.match(block, /O que o episódio inteiro entrega: ele conta o ultimato/); assert.match(block, /Números que disse: 40 mil/);
    assert.equal(dossier.forPrompt(null), '');
  });

  it('corte: o redator recebe o dossiê e a régua; com tudo bom, o revisor aprova sem mexer e as hashtags e o motivo do direct ficam no corte', async () => {
    const t = await clipsSvc.writeTexts({ episode: ep, guest, transcript: FALA, hashtags: ['saude'] });
    assert.equal(asked.redator.length, 1); assert.equal(asked.revisor.length, 1);
    assert.match(asked.redator[0], /DOSSIÊ DO CONVIDADO/); assert.match(asked.redator[0], /TESTE DA TROCA/); assert.match(asked.redator[0], /Convidado\(a\): Sandro Ferraz/);
    assert.match(asked.revisor[0], /TEXTOS DO REDATOR/); assert.match(asked.revisor[0], /FALA DO CORTE/); assert.match(asked.revisor[0], /DOSSIÊ DO CONVIDADO/);
    assert.equal(t.post_title, 'O ultimato que me tirou dos plantões');
    assert.match(t.caption, /#plantaomedico #gestaodeclinica #carreiramedica$/, 'hashtags do assunto do corte, sem a genérica');
    assert.equal(t.ctas.direct, 'o episódio em que ele conta como quebrou a primeira clínica'); assert.match(t.ctas.instagram, /^Manda para o colega/);
    assert.deepEqual({ nota: t.copy_review.nota, mudou: t.copy_review.mudou, pendencias: t.copy_review.pendencias, revisor: t.copy_review.revisor, dossie: t.copy_review.dossie }, { nota: 9, mudou: [], pendencias: [], revisor: true, dossie: true });
  });

  it('corte genérico: o revisor reescreve só o que reprovou e conta o porquê; o que ele deixar passar aparece como pendência', async () => {
    answer.redator = BAD;
    answer.revisor = { nota: 4, problemas: [{ campo: 'titulo', motivo: 'serviria para qualquer corte sobre carreira' }, { campo: 'legenda', motivo: 'relata o vídeo em vez de dar a cena' }], ...GOOD, chamadas: { ...GOOD.chamadas, instagram: BAD.chamadas.instagram } };
    const t = await clipsSvc.writeTexts({ episode: ep, guest, transcript: FALA });
    assert.equal(asked.redator.length, 1, 'com o revisor, o redator não é chamado de novo');
    assert.match(asked.revisor[0], /A conferência automática já achou:/); assert.match(asked.revisor[0], /legenda: relata o vídeo/);
    assert.equal(t.post_title, GOOD.titulo); assert.doesNotMatch(t.caption, /fala sobre/);
    assert.deepEqual(t.copy_review.mudou, ['título', 'legenda']); assert.equal(t.copy_review.nota, 4); assert.equal(t.copy_review.problemas.length, 2);
    assert.deepEqual(t.copy_review.pendencias, ['chamada do Instagram: o motivo serve para qualquer corte ("para mais conversas sobre…")']);
    // revisor fora do ar: os textos do redator ficam, com as pendências, e nada quebra
    answer.revisor = { nota: 'x' };
    const u = await clipsSvc.writeTexts({ episode: ep, guest, transcript: FALA });
    assert.equal(u.post_title, 'O verdadeiro valor do tempo na carreira'); assert.equal(u.copy_review.revisor, false); assert.ok(u.copy_review.pendencias.length >= 2);
  });

  it('tela do corte: mostra o que o revisor fez e o que falta; "Reescrever os textos" troca a copy sem ler o vídeo', async () => {
    const [clip] = await q("INSERT INTO episode_clips (title, post_title, caption, source, status, episode_id, storage_key, size_bytes, content_type, width, height, duration_ms, transcript, copy_review) VALUES ('Corte 9', 'Título velho', 'Legenda velha.', 'upload', 'pronto', $1, 'pp/c9.mp4', 3000, 'video/mp4', 1080, 1920, 30000, $2, $3) RETURNING *",
      [ep.id, FALA, JSON.stringify({ nota: 4, problemas: [{ campo: 'titulo', motivo: 'serviria para qualquer corte' }], mudou: ['título'], pendencias: ['chamada do Instagram: o motivo serve para qualquer corte'], revisor: true, dossie: true })]);
    const page = (await as.gestao.get(`/cortes/${clip.id}`)).text;
    assert.match(page, /A copy ainda precisa de você/); assert.match(page, /REVISOR DE COPY<\/span> reescreveu título/); assert.match(page, /CHEGOU COM NOTA 4/); assert.match(page, /Reescrever os textos/);
    const r = await as.editor.act(`/cortes/${clip.id}/reescrever`, {}, { from: `/cortes/${clip.id}` });
    assert.equal(r.status, 302); await drain();
    const [now] = await q('SELECT * FROM episode_clips WHERE id = $1', [clip.id]);
    assert.equal(now.post_title, GOOD.titulo); assert.match(now.caption, /^Plantão de domingo a domingo/); assert.equal(now.ctas.direct, 'o episódio em que ele conta como quebrou a primeira clínica'); assert.equal(now.copy_review.nota, 9);
    assert.ok((await q("SELECT 1 FROM audit_log WHERE action = 'corte.textos_reescritos'")).length);
    const clean = (await as.gestao.get(`/cortes/${clip.id}`)).text;
    assert.doesNotMatch(clean, /A copy ainda precisa de você/); assert.match(clean, /aprovou sem mudar nada/);
  });

  it('automação: a chamada do Instagram e o direct dizem o que a pessoa recebe, com o assunto do corte e a promessa do episódio', async () => {
    assert.equal(A.ctaFor('SANDRO', 'o episódio em que ele conta como saiu dos plantões.'), 'Comente SANDRO e receba no direct o episódio em que ele conta como saiu dos plantões.');
    assert.equal(A.ctaFor('SANDRO'), 'Comente SANDRO e receba no direct o link do episódio completo.');
    const [clip] = await q("SELECT * FROM episode_clips WHERE title = 'Corte 9'");
    const prep = await A.prepare({ keyword: 'SANDRO' }, { platforms: ['instagram', 'youtube'], ctas: { instagram: 'Manda para um colega.', youtube: 'Inscreva-se.' }, clipId: clip.id });
    assert.equal(prep.ctas.instagram, 'Comente SANDRO e receba no direct o episódio em que ele conta como quebrou a primeira clínica.'); assert.equal(prep.ctas.youtube, 'Inscreva-se.');
    assert.match((await as.gestao.get(`/cortes/${clip.id}`)).text, /data-auto-reason="o episódio em que ele conta como quebrou a primeira clínica"/);
    const brief = await dossier.get(ep.id);
    const msg = A.render(A.DEFAULT_MESSAGE, { episode: { youtube_url: 'https://youtu.be/ep26' }, guest: { name: 'Sandro Ferraz' }, linkSet: { whatsapp_community: 'https://chat.whatsapp.com/x' }, brief });
    assert.equal(msg, 'Oi! Aqui está a conversa completa com Sandro Ferraz: https://youtu.be/ep26\nNo episódio: ele conta o ultimato que recebeu em casa e por que quebrou a primeira clínica.\n\nE vem para a nossa comunidade no WhatsApp: https://chat.whatsapp.com/x');
    assert.equal(A.render(A.DEFAULT_MESSAGE, { episode: { youtube_url: 'https://youtu.be/ep26' }, guest: { name: 'X' }, linkSet: {} }), 'Oi! Aqui está a conversa completa com X: https://youtu.be/ep26', 'sem dossiê e sem comunidade, as linhas não vão');
  });

  it('episódio: o pedido leva o dossiê e os três caminhos de título; o revisor reescreve títulos e abertura e o resultado fica guardado', async () => {
    const p = fin.suggestMetadata; const raw = {
      resumo: 'Sandro conta como largou os plantões.', temas: ['plantão'], titulos_youtube: [{ texto: 'Como equilibrar carreira e família com Sandro Ferraz', angulo: 'tema' }, { texto: 'O ultimato que me tirou dos plantões | com Sandro Ferraz', angulo: 'história' }, { texto: 'Médico sem negócio vira refém | com Sandro Ferraz', angulo: 'tese' }],
      textos_thumbnail: [{ texto: 'Ou eu ou o plantão', angulo: 'frase' }, { texto: 'Quebrei em 2 anos', angulo: 'número' }, { texto: 'Refém do plantão', angulo: 'tese' }], titulo_spotify: 'O ultimato que me tirou dos plantões, com Sandro Ferraz',
      abertura_youtube: 'Sandro Ferraz explica como equilibrar carreira e família na medicina.', topicos: ['Por que largar o plantão', 'Como quebrar uma clínica em dois anos', 'O que mudou na terceira unidade'], sobre_convidado: 'Sandro Ferraz é médico e tem três clínicas.',
      abertura_spotify: 'Plantão de domingo a domingo quase custou o casamento dele.', tags: ['plantão médico', 'sandro ferraz', 'sandro ferras'], hashtags: ['#plantao', '#clinica', '#medicina'],
      capitulos: [{ inicio: '0:00', titulo: 'O ultimato em casa' }, { inicio: '1:00', titulo: 'Quanto custa abrir clínica' }, { inicio: '2:00', titulo: 'Por que quebrei em dois anos' }], citacoes: [{ frase: 'Médico que não entende de negócio vira refém do plantão', inicio: '0:30', quem: 'Sandro Ferraz' }], momentos: [] };
    answer.outro = raw;
    answer.revisor = { nota: 6, problemas: [{ campo: 'titulos_youtube', motivo: 'o primeiro serve para qualquer convidado' }, { campo: 'abertura_youtube', motivo: 'relata o vídeo' }],
      titulos_youtube: [{ texto: 'Como sair do plantão: o que três clínicas me ensinaram | com Sandro Ferraz', angulo: 'busca' }, raw.titulos_youtube[1], raw.titulos_youtube[2]], textos_thumbnail: raw.textos_thumbnail, titulo_spotify: raw.titulo_spotify,
      abertura_youtube: 'Como sair do plantão e abrir clínica sem quebrar: o que deu errado na primeira.', abertura_spotify: raw.abertura_spotify };
    const brief = await dossier.get(ep.id);
    const r = await p({ episode: ep, guest, sponsors: [], transcript: { text: FALA, segments: [{ start_ms: 0, end_ms: 180000, text: FALA }] }, durationMs: 200000, brief });
    const prompt = asked.outro[0];
    assert.match(prompt, /DOSSIÊ DO CONVIDADO/); assert.match(prompt, /\(1\) BUSCA/); assert.match(prompt, /\(2\) HISTÓRIA/); assert.match(prompt, /\(3\) TESE/); assert.match(prompt, / \| com Nome/); assert.match(prompt, /o YouTube e o Google indexam os capítulos/); assert.match(prompt, /SAÚDE: se o convidado defende/);
    assert.equal(asked.revisor.length, 1); assert.match(asked.revisor[0], /O QUE FOI DITO NO EPISÓDIO/); assert.match(asked.revisor[0], /abertura: abre relatando o vídeo/);
    assert.equal(r.suggestions.youtube_titles[0].texto, 'Como sair do plantão: o que três clínicas me ensinaram | com Sandro Ferraz'); assert.match(r.suggestions.youtube_description, /^Como sair do plantão e abrir clínica sem quebrar/);
    assert.deepEqual(r.copy.mudou, ['títulos do YouTube', 'abertura do YouTube']); assert.equal(r.copy.nota, 6); assert.deepEqual(r.copy.pendencias, []);
    assert.equal(asked.outro.length, 1, 'sem problema de limite e com o revisor, não há segunda rodada');
  });

  it('tela do episódio: o dossiê aparece na Finalização, a equipe corrige e a IA não troca mais; só quem cuida dos textos edita', async () => {
    let page = (await as.gestao.get(`/episodios/${ep.id}`)).text;
    assert.match(page, /Dossiê do convidado/); assert.match(page, /médico que largou os plantões depois de um ultimato/); assert.match(page, /É o que a IA sabe da pessoa/);
    assert.equal((await as.editor.act(`/episodios/${ep.id}/dossie`, { quem: 'x' }, { from: `/episodios/${ep.id}` })).status, 403);
    await as.gestao.act(`/episodios/${ep.id}/dossie`, { quem: 'médico que trocou 20 anos de plantão por três clínicas!', historia: 'Fez plantão por 20 anos\r\n\r\nAbriu a primeira clínica em 2019', teses: 'Plantão não é carreira', credenciais: '', buscas: 'Como sair do plantão', publico: 'médico plantonista', promessa: 'ele conta quanto perdeu na primeira clínica', cuidado: '' }, { from: `/episodios/${ep.id}` });
    const saved = await dossier.get(ep.id);
    assert.equal(saved.by, 'equipe'); assert.equal(saved.quem, 'médico que trocou 20 anos de plantão por três clínicas'); assert.deepEqual(saved.historia, ['Fez plantão por 20 anos', 'Abriu a primeira clínica em 2019']);
    const n = asked.dossie.length; await q('UPDATE episode_transcripts SET text = text || text WHERE episode_id = $1', [ep.id]);
    assert.equal((await dossier.ensure(ep.id)).quem, saved.quem); assert.equal(asked.dossie.length, n, 'o da equipe não é refeito sozinho');
    page = (await as.gestao.get(`/episodios/${ep.id}`)).text; assert.match(page, /editado pela equipe/);
    await as.gestao.act(`/episodios/${ep.id}/dossie/refazer`, {}, { from: `/episodios/${ep.id}` }); await drain();
    assert.equal((await dossier.get(ep.id)).by, 'ia', 'refazer é por pedido'); assert.equal(asked.dossie.length, n + 1);
  });

  it('Sugerir com IA: leva o dossiê e a régua, pede 5 e devolve as 3 que passam na conferência; o revisor pode ser desligado em Gestão > IA', async () => {
    const [clip] = await q("SELECT * FROM episode_clips WHERE title = 'Corte 9'");
    answer.outro = { opcoes: ['O verdadeiro poder de mudar de carreira', 'Descubra o segredo dos plantões', 'O ultimato que me tirou dos plantões', 'Quebrei a clínica em dois anos', 'Plantão não é carreira'] };
    const r = await require('../src/services/aiText').suggest({ field: 'titulo', shortcut: 'variar', clipId: clip.id });
    assert.deepEqual(r.opcoes, ['O ultimato que me tirou dos plantões', 'Quebrei a clínica em dois anos', 'Plantão não é carreira']);
    assert.match(asked.outro[0], /DOSSIÊ DO CONVIDADO/); assert.match(asked.outro[0], /TESTE DA TROCA/); assert.match(asked.outro[0], /EXATAMENTE 5 opções/);
    const t = (await as.gestao.get('/gestao/ia')).text; assert.match(t, /Revisor de copy/); assert.match(t, /Dossiê do convidado/);
    await as.gestao.act('/gestao/ia/funcao/copy_revisao', { ativo: '0' }, { from: '/gestao/ia' });
    assert.equal(await ai.ready('copy_revisao'), false);
    for (const k of Object.keys(asked)) asked[k].length = 0;
    await clipsSvc.writeTexts({ episode: ep, guest, transcript: FALA }); assert.equal(asked.revisor.length, 0, 'desligado: só a conferência fixa');
    await ai.setOn('copy_revisao', true);
  });
});
