// IA para os textos de publicação e de capa: gera 3 opções novas para um campo (texto da capa, título, legenda, título e
// descrição do YouTube) a partir de um atalho ("mais curto", "em pergunta"…) ou de um pedido livre, com o contexto do
// episódio/corte (convidado, transcrição) e o tom de voz da marca. Não grava nada: quem escolhe a opção é a pessoa.
const db = require('../db/pool');
const config = require('../config');
const ai = require('./ai');
const fin = require('./finalization');
const L = require('./platformLimits');
const SC = require('./socialCopy');
const gate = require('./copyGate');
const dossier = require('./guestDossier');

// Cada campo: o que é, as regras e o tamanho máximo (a IA é instruída e o resultado é cortado se passar).
const FIELDS = {
  capa: { label: 'texto da capa', max: L.LIMITS.thumbnailText.maxChars, rule: `texto curto para pôr em cima da imagem: de 2 a 5 palavras, até ${L.LIMITS.thumbnailText.maxChars} caracteres, sem ponto final. ${SC.COPY.capa}` },
  capa_frase: { label: 'frase do post', max: 200, rule: 'frase de impacto dita pelo convidado, de 8 a 30 palavras, até 200 caracteres; prefira um trecho literal da fala; sem aspas' },
  capa_slide: { label: 'texto do slide do carrossel', max: 140, rule: 'texto de um slide de carrossel: 1 ou 2 frases curtas, até 140 caracteres' },
  titulo: { label: 'título do post', max: 60, rule: `título do post do corte: de 4 a 9 palavras, até 60 caracteres, sem ponto final. ${SC.COPY.titulo}` },
  descricao: { label: 'legenda do post', max: 600, rule: `legenda para Reels, TikTok e Shorts: de 2 a 4 frases curtas (até 320 caracteres); sem hashtags (a não ser que o pedido peça). ${SC.COPY.legenda}` },
  titulo_youtube: { label: 'título do YouTube', max: 100, rule: 'título do episódio no YouTube: a promessa específica primeiro (a busca, a virada da história do convidado com o detalhe concreto, ou a tese dele), de preferência em até 50 caracteres, e no fim " | com Nome"; o título inteiro com até 70 caracteres (no máximo 100). Reprovado: "Como [coisa abstrata] com Nome", pergunta que qualquer vídeo faria, caixa alta gritada, clickbait que a conversa não cumpre' },
  convite_motivo: { label: 'texto "Por que você" do convite', max: 600, rule: 'duas ou três frases curtas (até 350 caracteres) falando diretamente com a pessoa convidada ("você"), dizendo por que o Pulso quer conversar com ela: o que ela construiu, o que ela pensa ou faz de diferente e por que isso interessa ao profissional da saúde ou ao público que quer viver com mais saúde. Concreto, caloroso, sem bajulação, sem superlativo vazio, sem exclamações. Use só os dados fornecidos; se faltar dado, fique no que existe' },
  resposta: { label: 'resposta a um comentário do post', max: 300, rule: 'resposta curta (até 220 caracteres) ao comentário, falando com a pessoa, concreta sobre o assunto do post; se for opinião polêmica ou generalização, discorde com um toque leve de acidez, sem ofender; termine, sempre que der, com uma pergunta que faça a pessoa comentar de novo; sem conselho médico individual, sem hashtags, sem "link da bio" (a não ser que a pessoa pergunte onde assistir)' },
  descricao_youtube: { label: 'descrição do YouTube', max: 3000, rule: 'descrição do episódio no YouTube: abertura de 1 a 2 frases (até 150 caracteres, é o que aparece antes de "mostrar mais") dizendo o que a pessoa leva, com 1 ou 2 termos que ela buscaria, sem relatar o vídeo ("Fulano explica", "debate"); depois quem é o convidado em uma frase, com a credencial concreta; sem links inventados' },
};
// Tipo de capa -> qual regra de texto usar.
const COVER_FIELD = { youtube_thumb: 'capa', reel_cover: 'capa', post_quote: 'capa_frase', post_split: 'capa_frase', carousel: 'capa_slide' };

// Atalhos que aparecem como botões (o rótulo fica na tela; a instrução vai para a IA).
const SHORTCUTS = {
  variar: { label: 'Outras opções', ask: 'Traga 3 opções novas, de ângulos bem diferentes entre si e do texto atual.' },
  curto: { label: 'Mais curto', ask: 'Deixe mais curto e direto, mantendo a ideia.' },
  impacto: { label: 'Mais impacto', ask: 'Mais impacto: gancho forte, palavras concretas. Sem exagero, sem clickbait, sem exclamações.' },
  pergunta: { label: 'Em pergunta', ask: 'Escreva em forma de pergunta que desperte curiosidade (e que a conversa responde).' },
  citacao: { label: 'Frase do convidado', ask: 'Use uma frase que o convidado realmente diz na transcrição (trecho literal ou quase).' },
  numero: { label: 'Com número', ask: 'Inclua um número ou dado concreto que aparece na conversa, se houver.' },
  serio: { label: 'Mais sério', ask: 'Tom mais sério e institucional.' },
  leve: { label: 'Mais leve', ask: 'Tom mais leve e próximo, sem gíria.' },
  hashtags: { label: 'Com hashtags', ask: 'Termine com 3 a 5 hashtags relevantes do tema (em minúsculas, sem acento).', only: ['descricao'] },
  acido: { label: 'Com acidez', ask: 'Discorde com um toque leve de acidez e elegância, sem ofender a pessoa, e termine com uma pergunta.', only: ['resposta'] },
};
// Atalhos que não fazem sentido em alguns campos (resposta a comentário não cita a transcrição nem traz número).
const EXCEPT = { resposta: ['citacao', 'numero', 'impacto', 'hashtags'] };
const shortcutsFor = (field) => Object.entries(SHORTCUTS).filter(([k, s]) => (!s.only || s.only.includes(field)) && !(EXCEPT[field] || []).includes(k)).map(([key, s]) => ({ key, label: s.label }));

const SCHEMA = { type: 'OBJECT', properties: { opcoes: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['opcoes'] };

async function context({ episodeId = null, clipId = null, guestId = null }) {
  let clip = null; let episode = null; let guest = null; let transcript = '';
  if (guestId) ({ rows: [guest] } = await db.query('SELECT * FROM guests WHERE id = $1', [guestId]));
  if (clipId) {
    ({ rows: [clip] } = await db.query('SELECT id, title, post_title, caption, transcript, episode_id FROM episode_clips WHERE id = $1', [clipId]));
    if (clip?.episode_id) episodeId = clip.episode_id;
    transcript = clip?.transcript || '';
  }
  if (episodeId) {
    ({ rows: [episode] } = await db.query('SELECT * FROM episodes WHERE id = $1', [episodeId]));
    if (episode?.guest_id) ({ rows: [guest] } = await db.query('SELECT * FROM guests WHERE id = $1', [episode.guest_id]));
    if (!transcript) {
      const { rows: [t] } = await db.query('SELECT text FROM episode_transcripts WHERE episode_id = $1', [episodeId]);
      transcript = t?.text || '';
    }
  }
  return { clip, episode, guest, transcript };
}

// Limpa uma opção: sem emoji, sem exclamações em sequência, sem aspas sobrando, dentro do limite do campo.
function tidyOption(s, field) {
  let t = L.tidy(fin.stripEmoji(String(s || ''))).replace(/!{2,}/g, '!').replace(/\?{2,}/g, '?');
  if (!field.startsWith('descricao')) t = t.replace(/\s*\n+\s*/g, ' ');
  // aspas e pontuação final em qualquer ordem ("Frase!". -> Frase!); título e capa ficam sem ponto final
  const tail = ['capa', 'titulo'].includes(field) ? /["”'.;:,\s]+$/ : /["”'\s]+$/;
  if (/^["“]/.test(t)) t = t.replace(/^["“\s]+/, '').replace(/["”](?=[!?.…]*\s*$)/, ''); // "Frase"! -> Frase!
  t = t.replace(/^['\s]+/, '').replace(tail, '');
  return L.fitWords(t, FIELDS[field].max);
}

// field: chave de FIELDS (ou 'capa' com coverKind para escolher a regra certa). Devolve { opcoes } ou { error, status }.
// Dados do convidado para o texto do convite (nunca vai o contato).
function guestBrief(g) {
  return ['Convidado (ainda não gravou):', `Nome: ${g.name}`, g.job_title && `Cargo: ${g.job_title}`, g.company && `Empresa: ${g.company}`, g.positioning && `Posicionamento: ${g.positioning}`,
    g.topic && `Temas: ${g.topic}`, g.bio && `Biografia: ${String(g.bio).slice(0, 1500)}`, g.invite_reason && `Motivo interno do convite (anotação da equipe): ${g.invite_reason}`,
    g.instagram && `Instagram: @${String(g.instagram).replace(/^@/, '')}`, `Formato da gravação: ${g.invite_format === 'plateia' ? 'com plateia' : 'de mesa (sem plateia)'}`,
    g.is_plural ? 'É uma dupla: fale com "vocês".' : ''].filter(Boolean).join('\n');
}

async function suggest({ field, coverKind = null, current = '', shortcut = null, prompt = '', episodeId = null, clipId = null, guestId = null, commentId = null }) {
  const off = await ai.whyOff('sugerir_texto');
  if (off) return { error: off, status: 503 };
  const key = field === 'capa' && COVER_FIELD[coverKind] ? COVER_FIELD[coverKind] : field;
  if (!FIELDS[key]) return { error: 'Campo desconhecido.', status: 400 };
  const ask = shortcut && SHORTCUTS[shortcut] ? SHORTCUTS[shortcut].ask : (key === 'convite_motivo' ? 'Escreva o texto a partir dos dados do convidado.' : '');
  const own = String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!ask && !own) return { error: 'Escolha um atalho ou escreva o que quer.', status: 400 };
  let comment = null; // resposta a um comentário: o comentário, a conversa e o post entram no contexto
  if (key === 'resposta') {
    if (commentId) ({ rows: [comment] } = await db.query('SELECT c.*, p.clip_id, p.episode_id FROM social_comments c LEFT JOIN episode_publications p ON p.id = c.publication_id WHERE c.id = $1', [commentId]));
    if (!comment) return { error: 'Comentário não encontrado.', status: 404 };
    clipId = comment.clip_id || clipId; episodeId = comment.episode_id || episodeId;
  }
  const ctx = await context({ episodeId, clipId, guestId: key === 'convite_motivo' ? guestId : null });
  if (key === 'convite_motivo' && !ctx.guest) return { error: 'Convidado não encontrado.', status: 404 };
  const now = String(current || '').trim().slice(0, 1500);
  const copyField = ['capa', 'capa_frase', 'titulo', 'descricao', 'titulo_youtube', 'descricao_youtube'].includes(key); // texto que vai ao ar: leva o dossiê e passa pela conferência
  const brief = copyField && ctx.episode ? await dossier.ensure(ctx.episode.id) : null;
  const parts = [{ text: [
    fin.MARCA, '',
    key === 'convite_motivo' ? `Missão do Pulso: ajudar o profissional da saúde a ser um profissional melhor e levar ao público mais saúde e qualidade de vida. Eixos: saúde e inovação, mentalidade, estilo de vida e histórias inspiradoras.\n${guestBrief(ctx.guest)}`
      : ctx.episode ? fin.buildContext({ episode: ctx.episode, guest: ctx.guest, sponsors: [] }) : 'Podcast: Pulso (corte ainda sem episódio definido).',
    dossier.forPrompt(brief, { lean: true }),
    ctx.clip ? `Corte: ${ctx.clip.post_title || ctx.clip.title}` : '',
    ['capa', 'titulo', 'descricao'].includes(key) ? await require('./postMetrics').examples() : '',
    comment ? `Comentário de @${comment.author_username || 'alguém'} no post: ${comment.text}${(comment.thread || []).length ? `\nConversa em volta: ${comment.thread.map((t) => `@${t.usuario || 'alguém'}${t.pulso ? ' (Pulso)' : ''}: ${t.texto}`).join(' | ')}` : ''}` : '',
    copyField ? `\n${gate.RUBRIC}` : '',
    '', `Campo: ${FIELDS[key].label}. Regras: ${FIELDS[key].rule}.`,
    now ? `Texto atual: ${now}` : 'O campo está vazio.',
    '', `Pedido: ${[ask, own].filter(Boolean).join(' ')}`,
    `Devolva EXATAMENTE ${copyField ? 5 : 3} opções em "opcoes", cada uma pronta para colar no campo, diferentes entre si e do texto atual${copyField ? ', da melhor para a pior' : ''}. Não explique nada.`,
    ctx.transcript && key !== 'resposta' ? `\nTranscrição (trecho): ${L.fitWords(ctx.transcript, ctx.clip ? 6000 : 8000)}` : '',
  ].filter((x) => x !== '').join('\n') }];
  let data;
  try { ({ data } = await ai.generateJson({ feature: 'sugerir_texto', parts, schema: SCHEMA, temperature: shortcut === 'variar' ? 0.95 : 0.8, timeoutMs: 45_000, attempts: 2 })); } catch (err) {
    console.error(`[ia-texto] ${key}:`, err.message);
    return { error: ai.friendlyError(err), status: 502 };
  }
  const seen = new Set([now.toLowerCase()]);
  const opcoes = [];
  for (const o of data?.opcoes || []) {
    const t = tidyOption(o, key);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); opcoes.push(t); }
  }
  if (!opcoes.length) return { error: 'A IA não trouxe opções novas. Tente outro atalho.', status: 502 };
  if (!copyField) return { opcoes: opcoes.slice(0, 3) };
  // conferência do portão: as que passam vêm primeiro; reprovada só entra se faltar opção
  const lintKey = { capa: 'capas', capa_frase: 'capas', titulo: 'titulo', descricao: 'legenda', titulo_youtube: 'titulos', descricao_youtube: 'abertura' }[key];
  const fails = (t) => gate.lint({ [lintKey]: ['capas', 'titulos'].includes(lintKey) ? [t] : t }, { transcript: ctx.transcript, brief, guestName: ctx.guest?.name || '' }).length;
  const ranked = opcoes.map((t, i) => ({ t, i, f: fails(t) })).sort((a, b) => a.f - b.f || a.i - b.i);
  return { opcoes: ranked.slice(0, 3).map((x) => x.t) };
}

// Variações da resposta pública da automação ("Te mandei no direct"): curtas, naturais e verdadeiras antes e depois da estreia (não
// dizem o que foi na mensagem, só onde ela está). direct = false quando a automação só responde no comentário.
const REPLY_MAX = 110;
async function replies({ clipId = null, episodeId = null, direct = true, current = [] }) {
  const off = await ai.whyOff('sugerir_texto');
  if (off) return { error: off, status: 503 };
  const ctx = await context({ episodeId, clipId });
  const parts = [{ text: [
    fin.MARCA, '',
    direct ? 'Uma pessoa comentou a palavra pedida num post do Instagram e o Pulso já mandou uma mensagem no direct dela. Escreva a resposta pública a esse comentário, que avisa que a mensagem está no direct.'
      : 'Uma pessoa comentou a palavra pedida num post do Instagram. Escreva a resposta pública a esse comentário, agradecendo o interesse pelo assunto. Ela NÃO recebe direct: não prometa mensagem, link nem retorno.',
    ctx.clip ? `Assunto do post: ${ctx.clip.post_title || ctx.clip.title}` : '', ctx.guest ? `Convidado: ${ctx.guest.name}` : '',
    '', 'Regras: uma frase curta (de 3 a 14 palavras), em português do Brasil falado, como uma pessoa da equipe escreveria. Sem emoji, sem link, sem hashtag, sem @, sem "!!!", sem nome próprio de quem comentou.',
    direct ? 'Não diga o que há na mensagem (link, episódio), só que ela está no direct. Em uma ou duas delas, lembre de olhar a aba Solicitações, onde a mensagem de quem ainda não segue costuma cair.' : '',
    'As respostas aparecem uma embaixo da outra no mesmo post: cada uma precisa começar de um jeito e ter um ritmo diferente.',
    current.length ? `Já existem estas (não repita nem parafraseie): ${current.join(' | ')}` : '', 'Devolva 8 em "opcoes".',
  ].filter((x) => x !== '').join('\n') }];
  let data;
  try { ({ data } = await ai.generateJson({ feature: 'sugerir_texto', parts, schema: SCHEMA, temperature: 0.95, timeoutMs: 45_000, attempts: 2 })); } catch (err) {
    console.error('[ia-texto] respostas:', err.message);
    return { error: ai.friendlyError(err), status: 502 };
  }
  const seen = new Set(current.map((c) => c.toLowerCase())); const out = [];
  for (const o of data?.opcoes || []) {
    const t = L.tidy(fin.stripEmoji(String(o || ''))).replace(/\s*\n+\s*/g, ' ').replace(/!{2,}/g, '!').replace(/^["“'\s]+|["”'\s]+$/g, '');
    if (!t || t.length > REPLY_MAX || /https?:|www\.|[@#{}]/i.test(t) || seen.has(t.toLowerCase())) continue;
    if (!direct && /direct|mensagem|\blink\b/i.test(t)) continue; // prometeria o que não vai
    seen.add(t.toLowerCase()); out.push(t);
  }
  return out.length ? { respostas: out.slice(0, 6) } : { error: 'A IA não trouxe variações novas. Tente de novo.', status: 502 };
}

module.exports = { replies, FIELDS, COVER_FIELD, SHORTCUTS, EXCEPT, shortcutsFor, suggest, tidyOption };
