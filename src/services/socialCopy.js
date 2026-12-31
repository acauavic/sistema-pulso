// Copy das redes: as regras que a IA segue para capa, título, legenda e hashtags (o que faz alguém parar de rolar, assistir e mandar
// para outra pessoa) e a chamada do fim do texto, que muda com a rede. A chamada não fica na legenda: cada rede recebe a sua no envio
// (options.ctas da publicação), então a mesma legenda serve para todas.
// As regras vêm do que cada plataforma declarou e de estudos com muitos posts (pesquisa de dez/2026, em
// docs/superpowers/specs/2026-12-23-copy-por-rede-e-portao-design.md). O que é só costume de mercado ficou de fora.
const L = require('./platformLimits');

const NETWORKS = ['instagram', 'tiktok', 'youtube', 'facebook', 'linkedin', 'threads', 'x'];
const LABEL = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', linkedin: 'LinkedIn', threads: 'Threads', x: 'X' };
const CTA_MAX = 140;
const HASHTAGS_MAX = 5; // teto do Instagram (dez/2025) e do TikTok (ago/2025); o YouTube mostra 3

// O que cada rede premia e o que a chamada pede nela. O motivo é sempre deste corte ou deste episódio, nunca "mais conversas sobre saúde".
const CTA_RULE = {
  instagram: 'Instagram (leva o vídeo a quem não segue pelo número de ENVIOS e de salvamentos): peça para MANDAR para uma pessoa concreta que vive a situação do corte ("Manda para o sócio que ainda atende no almoço") ou para SALVAR com o momento de uso ("Salva para a próxima reunião de preço"). Pode fechar com "e segue o Pulso". Nunca peça curtida nem "comente uma palavra"',
  tiktok: 'TikTok (link não clica): peça para SEGUIR dizendo o que mais este convidado conta no Pulso, tirado do dossiê, em tom próximo ("Segue o Pulso para ver o Sandro contar quanto perdeu na primeira clínica"). Não prometa "o próximo corte": você não sabe qual é',
  youtube: 'YouTube (link na descrição de Short não clica): peça para SE INSCREVER e diga o que o episódio completo, que está no canal, entrega além deste trecho, com o detalhe do dossiê ("Inscreva-se e veja no canal o episódio em que ela explica como saiu da USP para faturar no digital")',
  facebook: 'Facebook: peça para COMPARTILHAR com alguém concreto que vive a situação e para seguir a página do Pulso',
  linkedin: 'LinkedIn (reduz o alcance de quem pede curtida, comentário ou para seguir): NÃO peça nada disso; feche com o aprendizado profissional do corte em uma frase ou com uma pergunta de gestão ou carreira que um colega responderia com a própria experiência',
  threads: 'Threads (tom de conversa, uma ideia por post): faça UMA pergunta aberta e específica do corte, que peça uma experiência e não um sim ou não. Sem "siga"',
  x: 'X: a tese do corte em poucas palavras e "episódio completo no canal do Pulso". Bem curto, sem hashtag',
};

// Sem a chamada da IA (corte antigo ou sem fala): uma destas, escolhida pelo número do corte para não repetir sempre a mesma.
const DEFAULT_CTAS = {
  instagram: ['Manda para quem precisa ouvir isso hoje e segue o Pulso.', 'Salva para rever quando esse assunto voltar e segue o Pulso.', 'Manda para aquele colega que vive isso e segue o Pulso.'],
  tiktok: ['Segue o Pulso para ver o resto dessa conversa nos próximos cortes.', 'Segue o Pulso: essa conversa continua nos próximos vídeos.', 'Segue o Pulso para não perder a continuação dessa conversa.'],
  youtube: ['Inscreva-se no canal do Pulso: a conversa completa está lá.', 'Inscreva-se e assista no canal ao episódio completo dessa conversa.', 'Inscreva-se no Pulso e veja no canal a conversa inteira.'],
  facebook: ['Compartilhe com quem vive essa situação e siga a página do Pulso.', 'Siga a página do Pulso e mande este vídeo para quem precisa ouvir isso.', 'Compartilhe com um colega e siga o Pulso para ver a conversa inteira.'],
  linkedin: ['Como isso aparece na sua rotina de trabalho?', 'O que você faria diferente no lugar dele?', 'Na sua experiência, isso se confirma?'],
  threads: ['Como isso aparece na sua rotina?', 'Você faria diferente? Conta como.', 'O que na sua experiência confirma ou contraria isso?'],
  x: ['Episódio completo no canal do Pulso.', 'A conversa inteira está no canal do Pulso.', 'Conversa completa no canal do Pulso.'],
};

// Frases que deixam o texto genérico: a IA é proibida de usá-las e a conferência avisa (a lista completa é a do portão, copyGate.GENERIC).
const BANNED = ['veja o momento', 'momento de reflexão', 'assista ao trecho', 'assista o trecho', 'confira o trecho', 'confira esse', 'confira este', 'neste corte', 'nesse corte', 'neste trecho', 'nesse trecho', 'neste vídeo', 'não perca', 'imperdível', 'link na bio', 'reflexão de', 'vale a pena assistir', 'dá o play', 'aperte o play', 'descubra', 'o segredo', 'você não vai acreditar', 'a importância de', 'o poder de'];

const COPY = {
  capa: [
    'Texto da capa (o que aparece em cima do vídeo, no feed e na grade; metade das pessoas assiste sem som, então é ele que decide se a pessoa para de rolar).',
    'Use UM destes caminhos: (1) uma frase forte que a pessoa realmente disse, encurtada; (2) uma tensão ou contradição ("Médico não é vendedor?", "Currículo não traz paciente"); (3) uma promessa concreta e verdadeira do que o trecho entrega; (4) um número ou dado que aparece na fala; (5) uma pergunta que o trecho responde.',
    'Concreto, com o objeto ou a situação da fala ("Colocar DIU dói", "Lá vem o blogueirinho"); fala com quem assiste. Faz sentido sozinho, sem o vídeo, e NÃO repete o título: um abre a curiosidade, o outro dá o contexto.',
    'Proibido: rótulo de tema ("Liderança", "Saúde mental"), nome do convidado sozinho, palavras vagas ("reflexão", "momento", "dicas", "importante", "incrível"), clickbait que o trecho não cumpre.',
  ].join(' '),
  titulo: [
    'Título do post (vira o título do Short no YouTube e do vídeo no TikTok e no Facebook, e é por ele que a busca acha o vídeo): o gancho vem nas 3 a 5 primeiras palavras.',
    'Caminhos que funcionam: frase do convidado em primeira pessoa ("O ultimato que me tirou dos plantões", "Por que não quero minhas filhas médicas"); trajetória com o número dito ("De chamado de blogueirinho a 740 mil seguidores"); afirmação que contraria o senso comum; erro comum + a consequência concreta; o termo que as pessoas buscam + o que o trecho revela sobre ele.',
    'Quando couber sem forçar, use a palavra que alguém digitaria para achar o assunto ("DIU", "reposição hormonal", "TikTok Shop"), e não um sinônimo elegante.',
    'Específico vence genérico: "O verdadeiro valor do dinheiro na carreira" ou "O erro de tentar fazer tudo perfeito" servem para qualquer vídeo e estão reprovados. Não comece por substantivo abstrato ("A importância de", "O poder de", "O verdadeiro valor de") nem termine em pergunta que qualquer post faria.',
    'Proibido: "Neste corte", "Reflexão sobre", "Momento de", nome do episódio, clickbait que o trecho não cumpre.',
  ].join(' '),
  legenda: [
    'Legenda: a primeira frase é um gancho que acrescenta algo ao vídeo (não repete o título nem a capa), cabe em até 120 caracteres (é o que aparece antes do "mais") e traz, de forma natural, o termo que alguém buscaria: Instagram, TikTok e Google leem a legenda, e a primeira frase funciona como título de busca. O termo entra dentro da frase; nunca no formato de etiqueta "Tema: frase".',
    'Depois, 1 ou 2 frases com a ideia ou a cena em palavras concretas. Quando quem fala aumenta o interesse, apresente a pessoa pela credencial do dossiê ("ginecologista há 40 anos"), nunca por "especialista" ou "renomado". Dê a ideia; NÃO relate o vídeo: nada de "Fulano fala sobre", "aborda", "discute", "analisa".',
    'Termine com UMA pergunta específica do tema, que só este corte permite fazer e que a pessoa responda contando uma experiência (não com sim ou não, não "o que você acha?").',
    'NÃO peça para seguir, se inscrever nem curtir, mandar ou salvar: a chamada de cada rede é colocada depois, automaticamente.',
    `Proibido: ${BANNED.map((b) => `"${b}"`).join(', ')}.`,
  ].join(' '),
  hashtags: `de 3 a ${HASHTAGS_MAX} hashtags do ASSUNTO deste corte, como as pessoas buscam (ex.: "diu", "reposicaohormonal", "gestaodeclinica"), em minúsculas, sem acento, sem espaço e sem o #. Nunca genéricas ("reels", "viral", "fyp", "podcast", "saude" sozinha).`,
  direct: 'complete a frase "receba no direct ..." em até 14 palavras, dizendo o que a pessoa vai ver no episódio completo que tem a ver com este corte (ex.: "o episódio em que ele conta como saiu dos plantões"). Sem ponto final. Vazio se a fala não der base.',
};

const tidyCta = (s) => L.fitWords(L.tidy(String(s || '').replace(/\s*\n+\s*/g, ' ')).replace(/!{2,}/g, '!'), CTA_MAX);
const pick = (net, seed = 0) => { const list = DEFAULT_CTAS[net] || []; return list.length ? list[Math.abs(Number(seed) || 0) % list.length] : ''; };

// Chamadas de um corte para as redes pedidas: a que a IA escreveu para ele ou uma padrão da rede.
function forClip(clip, platforms = NETWORKS) {
  const own = clip?.ctas || {};
  return Object.fromEntries(platforms.filter((n) => LABEL[n]).map((n) => [n, tidyCta(own[n]) || pick(n, clip?.id)]));
}

// Lê o formulário de publicar: cta_on=1 liga; cta_<rede> traz o texto de cada rede (vazio = sem chamada naquela rede).
function readForm(body, platforms) {
  if (!body || String(body.cta_on || '') !== '1') return null;
  const out = {};
  for (const n of platforms) { const t = tidyCta(body[`cta_${n}`]); if (t) out[n] = t; }
  return Object.keys(out).length ? out : null;
}

// Legenda + chamada (sem repetir se a legenda já termina com ela).
function compose(description, cta) {
  const d = String(description || '').trim(); const c = String(cta || '').trim();
  if (!c) return d;
  if (d.toLowerCase().endsWith(c.toLowerCase())) return d;
  return d ? `${d}\n\n${c}` : c;
}

// Frases genéricas que aparecem no texto (para avisar e para a IA refazer).
const bannedIn = (text) => { const t = String(text || '').toLowerCase(); return BANNED.filter((b) => t.includes(b)); };
// Hashtags do corte: sem #, sem acento, sem genéricas, no máximo 5.
const WEAK_TAGS = new Set(['reels', 'reel', 'viral', 'fyp', 'foryou', 'explore', 'explorar', 'shorts', 'podcast', 'video', 'videos', 'cortes', 'corte', 'trending', 'pulso']);
const cleanTags = (tags, n = HASHTAGS_MAX) => [...new Set((Array.isArray(tags) ? tags : []).map((h) => String(h || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]/g, '')).filter((h) => h.length > 2 && h.length <= 30 && !WEAK_TAGS.has(h)))].slice(0, n);

module.exports = { NETWORKS, LABEL, CTA_MAX, HASHTAGS_MAX, CTA_RULE, DEFAULT_CTAS, BANNED, COPY, tidyCta, pick, forClip, readForm, compose, bannedIn, cleanTags };
