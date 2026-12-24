// Portão de qualidade de copy. Todo texto que a IA escreve para ir ao ar (título, capa, legenda, chamadas, títulos e abertura do
// YouTube) passa por aqui antes de ser guardado. Duas camadas:
//  1) lint(): regras fixas, sem IA: frase genérica, texto que só descreve o vídeo, chamada com motivo que serve para qualquer corte,
//     peças que se repetem, número que ninguém disse. Barato, roda sempre (inclusive no "Sugerir com IA").
//  2) review(): o revisor. Outra chamada de IA, com a régua abaixo, que dá nota a cada peça e reescreve só o que reprovou.
// O portão nunca trava a publicação: reescreve o que consegue, e o que sobrar aparece para a equipe na tela do corte.
// Função "copy_revisao" em Gestão > Sistema > IA (desligada, fica só a camada 1).
const ai = require('./ai');
const L = require('./platformLimits');

const fold = (s) => String(s || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s) => fold(s).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
const STOP = new Set('a o as os um uma de da do das dos em no na nos nas e ou que por para pra com sem ao aos se sua seu suas seus como mais muito ja nao sim e eh ser estar ter isso isto esse essa este esta ele ela voce voces quem qual quando onde porque'.split(' '));
const content = (s) => words(s).filter((w) => w.length > 2 && !STOP.has(w));
// Quanto de `a` está em `b` (0 a 1), pelas palavras que carregam sentido.
function overlap(a, b) { const x = [...new Set(content(a))]; const y = new Set(content(b)); return x.length ? x.filter((w) => y.has(w)).length / x.length : 0; }

const same = (a, b) => words(a).join(' ') === words(b).join(' ') && words(a).length > 0;

// Frases que servem para qualquer vídeo. Achou, reprova.
const GENERIC = [
  'veja o momento', 'momento de reflexao', 'assista ao trecho', 'assista o trecho', 'confira o trecho', 'confira esse', 'confira este', 'confira', 'neste corte', 'nesse corte',
  'neste trecho', 'nesse trecho', 'neste video', 'nesse video', 'neste episodio', 'nao perca', 'imperdivel', 'link na bio', 'reflexao de', 'reflexao sobre', 'vale a pena assistir',
  'da o play', 'aperte o play', 'voce nao vai acreditar', 'o segredo', 'os segredos', 'descubra', 'desvende', 'mergulhe', 'saiba mais', 'saiba tudo', 'tudo o que voce precisa saber',
  'o poder de', 'o poder da', 'o poder do', 'a importancia de', 'a importancia da', 'a importancia do', 'dicas valiosas', 'insights', 'aprendizados', 'licoes valiosas', 'bate-papo',
  'conversa incrivel', 'conversa inspiradora', 'historia inspiradora', 'uma verdadeira aula', 'transforme sua', 'transformar sua', 'mude sua vida', 'jornada de', 'na pratica',
];
// Verbos de quem relata o vídeo em vez de fisgar: "Fulano fala sobre X", "aborda", "discute"...
const REPORT = /\b(fala|falou|comenta|conversa|reflete|discorre)\s+(sobre|a respeito|d[aeo]s?\b)|\b(aborda|discute|analisa|debate|compartilha (sua|a|as|seus|suas)|traz (uma|sua|a)\s+(visao|reflexao|analise)|explica a relacao)\b/;
// Chamada cujo motivo serve para qualquer corte: "Siga o Pulso para mais conversas sobre saúde".
const CTA_GENERIC = /\bpara\s+(mais|acompanhar|ver|ouvir|assistir|conferir|nao perder|entender mais)\b[^.]{0,40}\b(conversas?|debates?|discussoes|reflexoes|conteudos?|episodios?|videos?|cortes?|insights)\b|\bconversas?\s+(reais|profundas|como essa|assim|completas)\b|\b(toda semana|conversa nova)\b|\be muito mais\b|\btemas relevantes\b/;
// Pergunta final que qualquer post poderia fazer.
const VAGUE_QUESTION = /(^|[.!?]\s+)(e voce\??|o que voce acha\??|concorda\??|voce concorda\??|qual a sua opiniao\??|o que achou\??|faz sentido( para voce)?\??|ja passou por isso\??)\s*$/;
// Adjetivo de autoridade vazio no lugar da credencial.
const EMPTY_AUTHORITY = /\b(renomad[ao]|referencia (no|na|em)|especialista renomad|um dos maiores|uma das maiores|grande nome)\b/;
// saúde: promessa de cura ou de resultado ("cargo garantido" e "procura" não entram)
const PROMISE = /\b(cura (a|o|as|os|qualquer|de vez|definitiva)\b|curou (a|o|as|os)\b|resultados? garantid|garantia de (resultado|cura)|100% (eficaz|garantid|segur)|milagros[ao]s?\b|milagre\b|sem esforco\b|elimina de vez\b|revolucionari[ao]s?\b)/;

// "Sandro Ferraz explica como…": a abertura começa pelo nome do convidado e um verbo de relato.
const TELL = /^(explica|conta|debate|analisa|fala|mostra|revela|compartilha|discute|aborda|comenta|detalha|apresenta|relata|traz)\b/;
function opensWithGuest(text, guestName) {
  const name = words(guestName).filter((w) => !/^(dr|dra|prof|profa)$/.test(w)); if (!name.length) return false;
  const t = words(text).filter((w) => !/^(o|a|dr|dra|prof|profa)$/.test(w));
  let i = 0; while (i < name.length && t[i] === name[i]) i += 1;
  return i > 0 && TELL.test(t[i] || '');
}

const numbersIn = (s) => (String(s || '').match(/\d[\d.,]*\d|\d/g) || []).map((n) => n.replace(/[.,]/g, ''));
// O número aparece na fala ou no dossiê? (algarismo, ou por extenso até vinte, e dezenas e "mil")
const SPELLED = { 1: 'um|uma', 2: 'dois|duas', 3: 'tres', 4: 'quatro', 5: 'cinco', 6: 'seis', 7: 'sete', 8: 'oito', 9: 'nove', 10: 'dez', 11: 'onze', 12: 'doze', 13: 'treze', 14: 'catorze|quatorze', 15: 'quinze', 16: 'dezesseis', 17: 'dezessete', 18: 'dezoito', 19: 'dezenove', 20: 'vinte', 30: 'trinta', 40: 'quarenta', 50: 'cinquenta', 60: 'sessenta', 70: 'setenta', 80: 'oitenta', 90: 'noventa', 100: 'cem', 1000: 'mil' };
function numberBacked(n, source) {
  const flat = fold(source); const digits = flat.replace(/[.,\s]/g, '');
  if (digits.includes(n)) return true;
  const v = Number(n);
  if (SPELLED[v] && new RegExp(`\\b(${SPELLED[v]})\\b`).test(flat)) return true;
  if (v >= 1000 && v % 1000 === 0 && numberBacked(String(v / 1000), source) && /\bmil\b/.test(flat)) return true; // "20 mil" -> 20000
  if (v >= 1e6 && v % 1e6 === 0 && numberBacked(String(v / 1e6), source) && /\bmilh/.test(flat)) return true;
  return false;
}

const genericIn = (text) => { const t = ` ${fold(text)} `; return GENERIC.filter((g) => t.includes(g)); };

// Confere um pacote de textos. Só as chaves presentes são conferidas:
//   { titulo, capas: [..], gancho_capa, apoio_capa, legenda, chamadas: { rede: texto }, titulos: [..] (YouTube), abertura }
// ctx: { transcript, brief (dossiê), guestName, brand: 'Pulso' }. Devolve [{ campo, codigo, motivo }].
function lint(p, { transcript = '', brief = null, guestName = '' } = {}) {
  const out = []; const add = (campo, codigo, motivo) => out.push({ campo, codigo, motivo });
  const source = [transcript, brief ? JSON.stringify(brief) : '', guestName].join(' ');
  const each = (campo, text, fn) => { if (String(text || '').trim()) fn(String(text), campo); };
  const basics = (text, campo) => {
    const g = genericIn(text); if (g.length) add(campo, 'generico', `usa frase que serve para qualquer vídeo: ${g.slice(0, 3).map((x) => `"${x}"`).join(', ')}`);
    if (PROMISE.test(fold(text))) add(campo, 'promessa', 'promete cura ou resultado garantido');
    if (EMPTY_AUTHORITY.test(fold(text))) add(campo, 'autoridade_vazia', 'usa adjetivo de autoridade ("renomado", "referência") em vez da credencial concreta');
    if (transcript) { const bad = numbersIn(text).filter((n) => !numberBacked(n, source)); if (bad.length) add(campo, 'numero', `traz número que não está na fala nem no dossiê: ${bad.join(', ')}`); }
  };
  each('titulo', p.titulo, (t, c) => {
    basics(t, c);
    if (words(t).length < 3) add(c, 'curto', 'tem menos de 3 palavras: vira rótulo de tema');
    if (guestName && fold(t).trim() === fold(guestName).trim()) add(c, 'so_nome', 'é só o nome do convidado');
  });
  (p.titulos || []).forEach((t, i) => each(`titulos.${i}`, t, basics));
  (p.capas || []).forEach((t, i) => each(`capas.${i}`, t, (x, c) => {
    basics(x, c);
    if (p.titulo && (same(x, p.titulo) || (overlap(x, p.titulo) >= 0.99 && content(x).length >= 2))) add(c, 'repete', 'repete o título: a capa precisa acrescentar');
  }));
  each('gancho_capa', p.gancho_capa, basics); each('apoio_capa', p.apoio_capa, basics); each('abertura', p.abertura, (t, c) => { basics(t, c); if (REPORT.test(fold(t).slice(0, 160)) || opensWithGuest(t, guestName)) add(c, 'relato', 'abre relatando o vídeo ("Fulano explica", "fala sobre", "aborda") em vez de dizer o que a pessoa leva'); });
  each('legenda', p.legenda, (t, c) => {
    basics(t, c);
    const body = t.split(/\n\s*\n/)[0]; const first = body.split(/(?<=[.!?])\s+/)[0] || '';
    if (REPORT.test(fold(body))) add(c, 'relato', 'relata o vídeo ("fala sobre", "aborda", "discute") em vez de dar a ideia');
    if (p.titulo && (same(first, p.titulo) || (overlap(first, p.titulo) >= 0.8 && content(first).length >= 3))) add(c, 'repete', 'a primeira linha repete o título');
    if (first.length > 125) add(c, 'gancho_longo', `a primeira frase tem ${first.length} caracteres: o gancho precisa caber antes do "mais" (125)`);
    if (VAGUE_QUESTION.test(fold(body).trim())) add(c, 'pergunta_vaga', 'termina com uma pergunta que qualquer post poderia fazer');
  });
  for (const [net, t] of Object.entries(p.chamadas || {})) each(`chamadas.${net}`, t, (x, c) => {
    basics(x, c);
    if (CTA_GENERIC.test(fold(x))) add(c, 'chamada_generica', 'o motivo serve para qualquer corte ("para mais conversas sobre…")');
  });
  return out;
}

// ---------------------------------------------------------------- o revisor (IA)
// A régua. É a mesma para quem escreve (entra no pedido) e para quem revisa.
const RUBRIC = [
  'RÉGUA DE COPY (cada peça precisa passar em todos os testes):',
  '1. TESTE DA TROCA: se o texto servir para outro vídeo ou outro convidado sem mudar uma palavra, é genérico e reprova. Toda peça precisa de uma âncora que só existe nesta fala: um objeto, uma situação, um número dito, um nome, uma frase literal, uma consequência concreta.',
  '2. GANCHO NA FRENTE: as 3 a 5 primeiras palavras já carregam a tensão. Sem aquecimento ("Você sabia que", "Hoje vamos falar", "Muita gente"), sem começar por substantivo abstrato ("A importância de", "O verdadeiro valor de", "O poder de").',
  '3. MOSTRA, NÃO RELATA: o texto dá a ideia ou a cena; não descreve o vídeo. Reprova "Fulano fala sobre X", "aborda", "discute", "analisa", "compartilha sua visão".',
  '4. PROMESSA CUMPRIDA: tudo o que o texto promete está na fala. Nenhum número, fato, cargo ou resultado que não esteja na fala ou no dossiê. Sem promessa de cura nem de resultado garantido.',
  '5. A PESSOA: quando quem fala aumenta o interesse, a credencial entra de forma concreta, tirada do dossiê ("ginecologista há 40 anos"), nunca "especialista", "renomado", "referência". Trecho da história pessoal usa o detalhe da história (ano, valor, lugar, o que deu errado).',
  '6. PARA QUEM: o leitor certo se reconhece na situação (o médico de plantão, a dona de clínica, quem acabou de abrir o consultório), sem "profissionais da saúde" como plateia genérica.',
  '7. CADA PEÇA ACRESCENTA: capa, título e primeira linha da legenda não se repetem; juntas contam mais do que cada uma.',
  '8. CHAMADA COM MOTIVO PRÓPRIO: diz o que fazer na rede e por quê, com um motivo que só vale para este corte ou para este episódio (o que a pessoa ainda não viu e vai ver). Reprova "para mais conversas sobre saúde", "para não perder os próximos".',
  '9. VOZ DA MARCA: direta, adulta, sem exclamação, sem urgência falsa, sem superlativo vazio, sem emoji.',
].join('\n');

const str = { type: 'STRING' };
const REVIEW_SCHEMA = (networks) => ({
  type: 'OBJECT', required: ['nota', 'problemas', 'titulo', 'textos_capa', 'legenda', 'chamadas'],
  properties: {
    nota: { type: 'NUMBER' },
    problemas: { type: 'ARRAY', items: { type: 'OBJECT', required: ['campo', 'motivo'], properties: { campo: str, motivo: str } } },
    titulo: str, textos_capa: { type: 'ARRAY', items: str }, gancho_capa: str, destaque_capa: str, apoio_capa: str, legenda: str,
    chamadas: { type: 'OBJECT', properties: Object.fromEntries(networks.map((n) => [n, str])), required: networks },
  },
});

const REVIEWER = `Você é o revisor de copy do Pulso: o último par de olhos antes de um texto ir ao ar. Você recebe a fala de um corte, o dossiê do convidado e os textos que outro redator escreveu.
Seu trabalho: julgar cada peça pela régua e REESCREVER só as que reprovam. Peça boa volta IGUAL, letra por letra: não troque texto bom por gosto.
Seja duro com texto genérico e fiel à fala: a reescrita usa o que foi dito e o que está no dossiê, nunca inventa.

Devolva:
- nota: de 0 a 10 para o conjunto COMO CHEGOU (antes das suas mudanças). 9 ou 10 só se nada precisou mudar.
- problemas: uma linha por peça que você reprovou: campo (titulo, capa, gancho_capa, legenda, chamada_instagram...) e o motivo em até 14 palavras, concreto ("serviria para qualquer corte sobre liderança"). Lista vazia se tudo passou.
- os textos finais, no mesmo formato e com os mesmos limites do pedido original.`;

// Revisa o pacote de um corte. `writerPrompt` são as regras de formato que o redator recebeu (limites de cada campo).
// Devolve { data (os textos finais), review: { nota, problemas, modelo } } ou null se o revisor está desligado ou falhou.
async function reviewClip({ data, rules, transcript, context = '', brief = '', issues = [], networks }) {
  if (!await ai.ready('copy_revisao')) return null;
  const parts = [{ text: [
    context, brief, '', RUBRIC, '', 'FORMATO E LIMITES DE CADA CAMPO (valem também para o que você reescrever):', rules, '',
    issues.length ? `A conferência automática já achou:\n${issues.map((i) => `- ${i.campo}: ${i.motivo}`).join('\n')}\n` : '',
    `TEXTOS DO REDATOR:\n${JSON.stringify(data, null, 1)}`, '', `FALA DO CORTE:\n${L.fitWords(transcript, 6000)}`,
  ].filter((x) => x !== '').join('\n') }];
  try {
    const r = await ai.generateJson({ feature: 'copy_revisao', system: REVIEWER, parts, schema: REVIEW_SCHEMA(networks), temperature: 0.4, thinking: 'medium', attempts: 2, timeoutMs: 90_000 });
    const d = r.data || {};
    if (!d.titulo || !d.legenda) return null;
    const problemas = (Array.isArray(d.problemas) ? d.problemas : []).map((x) => ({ campo: L.fitWords(String(x.campo || ''), 40), motivo: L.fitWords(String(x.motivo || ''), 160) })).filter((x) => x.campo && x.motivo).slice(0, 12);
    const nota = Math.max(0, Math.min(10, Math.round(Number(d.nota) * 10) / 10 || 0));
    return { data: d, review: { nota, problemas, modelo: r.model } };
  } catch (err) {
    console.error('[revisor de copy]', err.message);
    return null;
  }
}

// Revisa os textos do episódio que mais pesam no clique e na busca: os 3 títulos, os 3 textos de thumbnail, o título do Spotify e as
// duas aberturas. A prova do que foi dito são o dossiê e o resumo, os tópicos e as citações que o redator tirou da transcrição.
const piece = { type: 'OBJECT', required: ['texto', 'angulo'], properties: { texto: str, angulo: str } };
const EPISODE_SCHEMA = {
  type: 'OBJECT', required: ['nota', 'problemas', 'titulos_youtube', 'textos_thumbnail', 'titulo_spotify', 'abertura_youtube', 'abertura_spotify'],
  properties: {
    nota: { type: 'NUMBER' }, problemas: { type: 'ARRAY', items: { type: 'OBJECT', required: ['campo', 'motivo'], properties: { campo: str, motivo: str } } },
    titulos_youtube: { type: 'ARRAY', items: piece }, textos_thumbnail: { type: 'ARRAY', items: piece }, titulo_spotify: str, abertura_youtube: str, abertura_spotify: str,
  },
};
const EP_FIELDS = ['titulos_youtube', 'textos_thumbnail', 'titulo_spotify', 'abertura_youtube', 'abertura_spotify'];
const EP_LABEL = { titulos_youtube: 'títulos do YouTube', textos_thumbnail: 'textos da thumbnail', titulo_spotify: 'título do Spotify', abertura_youtube: 'abertura do YouTube', abertura_spotify: 'abertura do Spotify' };
async function reviewEpisode({ data, rules, context = '', brief = '', issues = [] }) {
  if (!await ai.ready('copy_revisao')) return null;
  const mine = Object.fromEntries(EP_FIELDS.map((k) => [k, data[k]]));
  const proof = { resumo: data.resumo, topicos: data.topicos, citacoes: (data.citacoes || []).map((c) => c.frase), momentos: (data.momentos || []).map((m) => m.titulo) };
  const parts = [{ text: [
    context, brief, '', RUBRIC, '', 'FORMATO E LIMITES DE CADA CAMPO (valem também para o que você reescrever):', rules, '',
    issues.length ? `A conferência automática já achou:\n${issues.map((i) => `- ${i.campo}: ${i.motivo}`).join('\n')}\n` : '',
    `TEXTOS DO REDATOR:\n${JSON.stringify(mine, null, 1)}`, '', `O QUE FOI DITO NO EPISÓDIO (resumo, tópicos e frases literais tirados da transcrição):\n${JSON.stringify(proof, null, 1)}`,
  ].filter((x) => x !== '').join('\n') }];
  try {
    const r = await ai.generateJson({ feature: 'copy_revisao', system: REVIEWER.replace('a fala de um corte', 'o resumo de um episódio'), parts, schema: EPISODE_SCHEMA, temperature: 0.4, thinking: 'medium', attempts: 2, timeoutMs: 90_000 });
    const d = r.data || {};
    if ((d.titulos_youtube || []).filter((t) => t?.texto).length < 3 || (d.textos_thumbnail || []).filter((t) => t?.texto).length < 3 || !d.abertura_youtube) return null;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const text = (v) => (Array.isArray(v) ? v.map((t) => L.tidy(t?.texto || '')) : L.tidy(String(v || '')));
    const out = Object.fromEntries(EP_FIELDS.map((k) => [k, d[k] || data[k]]));
    const problemas = (Array.isArray(d.problemas) ? d.problemas : []).map((x) => ({ campo: L.fitWords(String(x.campo || ''), 40), motivo: L.fitWords(String(x.motivo || ''), 160) })).filter((x) => x.campo && x.motivo).slice(0, 12);
    return { data: out, changed: EP_FIELDS.filter((k) => !same(text(data[k]), text(out[k]))).map((k) => EP_LABEL[k]), review: { nota: Math.max(0, Math.min(10, Math.round(Number(d.nota) * 10) / 10 || 0)), problemas, modelo: r.model } };
  } catch (err) {
    console.error('[revisor de copy] episódio:', err.message);
    return null;
  }
}

// O que mudou entre o que o redator escreveu e o que o revisor devolveu (nomes de campo para a tela).
function changed(before, after) {
  const out = []; const same = (a, b) => L.tidy(String(a || '')) === L.tidy(String(b || ''));
  if (!same(before.titulo, after.titulo)) out.push('título');
  if (JSON.stringify((before.textos_capa || []).map(L.tidy)) !== JSON.stringify((after.textos_capa || []).map(L.tidy)) || !same(before.gancho_capa, after.gancho_capa)) out.push('capa');
  if (!same(before.legenda, after.legenda)) out.push('legenda');
  if (Object.keys(after.chamadas || {}).some((n) => !same(before.chamadas?.[n], after.chamadas?.[n]))) out.push('chamadas');
  return out;
}

// Nome de campo do lint para a tela: "chamadas.youtube" -> "chamada do YouTube".
const FIELD = { titulo: 'título', legenda: 'legenda', gancho_capa: 'gancho da capa', apoio_capa: 'apoio da capa', abertura: 'abertura da descrição' };
function fieldLabel(campo, labels = {}) {
  const [k, sub] = String(campo).split('.');
  if (k === 'chamadas') return `chamada do ${labels[sub] || sub}`;
  if (k === 'capas') return `texto de capa ${Number(sub) + 1}`;
  if (k === 'titulos') return `título ${Number(sub) + 1}`;
  return FIELD[k] || campo;
}

module.exports = { GENERIC, RUBRIC, REVIEWER, lint, genericIn, overlap, numberBacked, reviewClip, reviewEpisode, changed, fieldLabel };
