// Catálogo da IA: os provedores, os modelos (com o preço de tabela) e as funções do sistema que usam IA, com o modelo recomendado.
// Modelo novo = uma linha em MODELS. Função nova = uma linha em FEATURES. Quem escolhe na hora da chamada é services/ai.js; o que a
// gestão muda (Gestão > Sistema > IA) fica em app_settings e só guarda a diferença do que está aqui.
const config = require('../config');
const keys = require('./aiKeys');

const PROVIDERS = {
  anthropic: { label: 'Claude', company: 'Anthropic', env: 'ANTHROPIC_API_KEY', where: 'Claude Console', ready: () => keys.has('anthropic') },
  gemini: { label: 'Gemini', company: 'Google', env: 'GEMINI_KEY', where: 'Google AI Studio', ready: () => keys.has('gemini') },
};

// Contas que não são modelo de texto: aparecem em Contas, com chave e interruptor, e não entram nas funções.
const ACCOUNTS = {
  ...PROVIDERS,
  propria: { label: 'IA própria', company: 'Health Scale', env: 'IA_PROPRIA_KEY', where: 'servidor da IA própria', only: 'transcrição dos episódios', fem: true, ready: () => Boolean(config.ownAi.url) && keys.has('propria') },
};

const the = (p) => `${ACCOUNTS[p].fem ? 'A' : 'O'} ${ACCOUNTS[p].label}`; // "O Claude", "A IA própria"
const ofThe = (p) => `${ACCOUNTS[p].fem ? 'da' : 'do'} ${ACCOUNTS[p].label}`;

// Preço em US$ por milhão de tokens. `long`: acima de 100 mil tokens de entrada. `from`: preço que passa a valer num dia (AAAA-MM-DD).
// Escrever no cache do Claude custa 25% a mais que a entrada.
const MODELS = {
  'claude-opus-5-6': { provider: 'anthropic', label: 'Claude Opus 5.6', hint: 'o mais capaz e o mais caro', price: { input: 4, output: 20, cached: 0.2 } },
  'claude-sonnet-5-6': { provider: 'anthropic', label: 'Claude Sonnet 5.6', hint: 'escreve bem, metade do preço do Opus', price: { input: 2, output: 10, cached: 0.1 } },
  'claude-haiku-5-5': { provider: 'anthropic', label: 'Claude Haiku 5.5', hint: 'rápido e o mais barato', price: { input: 0.1, output: 0.5, cached: 0.01, long: { input: 0.5, output: 2.5, cached: 0.05 } } },
  'gemini-3.8-flash': { provider: 'gemini', label: 'Gemini 3.8 Flash', hint: 'rápido, bom com imagem', price: { input: 0.75, output: 3.75 }, from: [{ day: '2027-01-01', price: { input: 1.5, output: 7.5 } }] },
};
// Modelos que desenham: só servem à função "imagem". O preço é por imagem de 1K.
const IMAGE_MODELS = {
  'gemini-nano-banana-3': { provider: 'gemini', label: 'Gemini Nano Banana 3', hint: 'o mais novo', price: { image: 0.0336 } },
  'gemini-3.1-flash-lite-image': { provider: 'gemini', label: 'Gemini 3.1 Flash Lite Image', hint: 'rápido', price: { image: 0.0336 } },
  'gemini-3-pro-image': { provider: 'gemini', label: 'Gemini 3 Pro Image', hint: 'mais detalhe, quatro vezes o preço', price: { image: 0.134 } },
};
const EXTRA = { // só aparecem na lista se o servidor os usar (NEWS_MODEL, GEMINI_MODEL)
  'claude-opus-5-5': { provider: 'anthropic', label: 'Claude Opus 5.5', hint: 'o que as Notícias já usavam', price: { input: 4, output: 20, cached: 0.2 } },
  'claude-sonnet-5-5': { provider: 'anthropic', label: 'Claude Sonnet 5.5', hint: 'versão anterior do Sonnet', price: { input: 2, output: 10, cached: 0.1 } },
};

const providerOf = (id) => (/^claude/.test(String(id)) ? 'anthropic' : 'gemini');
function model(id) {
  const m = MODELS[id] || EXTRA[id] || IMAGE_MODELS[id];
  if (m) return { id, ...m };
  const provider = providerOf(id); // modelo do .env que o catálogo não conhece: vale o preço do mais caro da casa, para não subestimar
  return { id, provider, label: id, hint: 'definido no servidor', price: provider === 'anthropic' ? MODELS['claude-opus-5-6'].price : MODELS['gemini-3.8-flash'].price };
}
// Os modelos que a tela oferece: os do catálogo e os que o servidor já usa.
function models() {
  const ids = [...new Set([...Object.keys(MODELS).filter((id) => MODELS[id].provider === 'anthropic'), config.anthropic.model, config.anthropic.writeModel, config.gemini.model])];
  return ids.map(model);
}

const dayBR = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
// Preço que vale hoje. GEMINI_PRICE_IN e GEMINI_PRICE_OUT, no servidor, ganham do catálogo.
function priceOf(id, at = new Date()) {
  const m = model(id); const day = dayBR(at);
  let p = m.price;
  for (const f of m.from || []) if (day >= f.day) p = f.price;
  if (m.provider === 'gemini' && !p.image) {
    const env = (k) => { const v = process.env[k]; return v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
    p = { ...p, input: env('GEMINI_PRICE_IN') ?? p.input, output: env('GEMINI_PRICE_OUT') ?? p.output };
  }
  return p;
}

const GROUPS = { capas: 'Capas e vídeos', textos: 'Títulos, legendas e ideias', redes: 'Comentários nas redes', noticias: 'Notícias e blog', equipe: 'Assistente e equipe' };

const SONNET = 'claude-sonnet-5-6'; const HAIKU = 'claude-haiku-5-5'; const GEMINI = () => config.gemini.model;
const NEWS = () => config.anthropic.model; const NEWS_WRITE = () => config.anthropic.writeModel;
// what: o que a função faz, na tela. why: por que este é o recomendado. needs 'busca': só modelos com busca na web.
const FEATURES = {
  capas_ficha: { group: 'capas', label: 'Ficha das capas', what: 'Escolhe a credencial, os ângulos e as frases das capas do episódio.', primary: SONNET, backup: GEMINI, why: 'Lê a transcrição inteira e escreve frases curtas.' },
  quadros: { group: 'capas', label: 'Leitura dos quadros do vídeo', what: 'Acha os rostos e escolhe o melhor quadro para a capa.', primary: GEMINI, backup: SONNET, why: 'Já devolve a posição dos rostos do jeito que as capas usam. Aqui o Claude fica melhor como reserva.' },
  corte_textos: { group: 'textos', label: 'Textos dos cortes', what: 'Título, legenda, frases de capa e chamada de cada rede.', primary: SONNET, backup: GEMINI, why: 'É o texto que o público lê.' },
  episodio_textos: { group: 'textos', label: 'Textos do episódio (títulos, descrições)', what: 'Títulos, descrições, capítulos e tags do YouTube e do Spotify.', primary: SONNET, backup: GEMINI, why: 'Texto longo, com muitas regras de tamanho.' },
  sugerir_texto: { group: 'textos', label: 'Sugerir com IA', what: 'O botão que sugere três opções em cada campo de texto.', primary: SONNET, backup: GEMINI, why: 'Pedido curto, em que a escrita é o que conta.' },
  ideias: { group: 'textos', label: 'Ideias para as redes', what: 'Ideias de corte, story e carrossel a partir da conversa.', primary: SONNET, backup: GEMINI, why: 'Lê a conversa inteira e escolhe o que rende.' },
  dossie: { group: 'textos', label: 'Dossiê do convidado', what: 'Lê a conversa uma vez e resume quem é a pessoa, a história e o que ela defende. Todo texto usa esse resumo.', primary: SONNET, backup: GEMINI, why: 'Lê a conversa inteira; um resumo ruim piora todos os textos depois.' },
  copy_revisao: { group: 'textos', label: 'Revisor de copy', what: 'Confere título, capa, legenda e chamadas antes de salvar e reescreve o que ficou genérico.', primary: SONNET, backup: GEMINI, why: 'Julgar e reescrever pede o modelo que escreve melhor.' },
  imagem_pedido: { group: 'capas', label: 'Ideia da imagem', what: 'Lê a matéria e propõe o que buscar no banco de fotos e a cena para a IA desenhar.', primary: HAIKU, backup: GEMINI, why: 'Tarefa simples: o mais barato dá conta.' },
  imagem: { group: 'capas', label: 'Gerar imagem', what: 'Desenha a imagem da matéria ou do post quando não há foto.', primary: 'gemini-nano-banana-3', backup: 'gemini-3.1-flash-lite-image', needs: 'imagem', why: 'O Claude não gera imagem: as duas opções usam a conta do Gemini, e sem crédito nela a função para.' },
  comentarios: { group: 'redes', label: 'Respostas a comentários', what: 'Propõe a resposta, a reação ou o "precisa de você".', primary: HAIKU, backup: GEMINI, why: 'Muito volume e texto curto: o mais barato.' },
  comentarios_direct: { group: 'redes', label: 'Directs para quem comentou', what: 'Escreve o direct com o link da comunidade.', primary: HAIKU, backup: GEMINI, why: 'Muito volume e texto curto: o mais barato.' },
  noticias_busca: { group: 'noticias', label: 'Notícias da saúde: busca do dia', what: 'Busca na web as notícias da manhã.', primary: NEWS, backup: GEMINI, needs: 'busca', why: 'O modelo que já estava definido para as Notícias.' },
  noticias_carrossel: { group: 'noticias', label: 'Notícias da saúde: carrossel e legenda', what: 'Escreve os slides e a legenda.', primary: NEWS_WRITE, backup: GEMINI, why: 'O modelo que já estava definido para as Notícias.' },
  blog_materia: { group: 'noticias', label: 'Blog: matéria escrita da notícia', what: 'Escreve a matéria do pulso.news.', primary: NEWS_WRITE, backup: GEMINI, why: 'O modelo que já estava definido para as Notícias.' },
  assistente: { group: 'equipe', label: 'Assistente', what: 'Responde e age no painel, no botão do canto da tela.', primary: SONNET, backup: GEMINI, why: 'Consulta várias telas antes de responder.' },
  resumo_chat: { group: 'equipe', label: 'Resumo das mensagens', what: 'Resume uma conversa ou thread.', primary: HAIKU, backup: GEMINI, why: 'Tarefa simples: o mais barato dá conta.' },
  tarefa_voz: { group: 'equipe', label: 'Tarefa por voz ou mensagem', what: 'Transforma a fala ou a mensagem em tarefa.', primary: HAIKU, backup: GEMINI, why: 'Tarefa simples: o mais barato dá conta.' },
};
const OTHERS = 'Outros'; // chamada sem função conhecida (inclusive o botão Testar)
const label = (key) => FEATURES[key]?.label || OTHERS;
const idOf = (v) => (typeof v === 'function' ? v() : v);
const recommended = (key) => ({ primary: idOf(FEATURES[key].primary), backup: idOf(FEATURES[key].backup) });
const SEARCH_OK = /^claude-(opus|sonnet)|^gemini-/; // busca na web: fora do Haiku, que não foi feito para pesquisa longa
const modelsFor = (key) => (FEATURES[key].needs === 'imagem' ? Object.keys(IMAGE_MODELS).map(model) : models().filter((m) => FEATURES[key].needs !== 'busca' || SEARCH_OK.test(m.id)));

module.exports = { PROVIDERS, ACCOUNTS, the, ofThe, MODELS, GROUPS, FEATURES, OTHERS, model, models, modelsFor, priceOf, recommended, label, providerOf };
