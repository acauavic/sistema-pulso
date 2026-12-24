// Trava do texto que a IA escreve para as redes (respostas a comentários e directs). Em novembro de 2026 o Gemini passou a colar o
// rascunho dele dentro da resposta ("ops, no emojis in middle", "convite: …", "Resposta: …", a marca {comunidade}), e o sistema só
// cortava o excesso com "…". Texto com defeito nunca sai: aqui ele é recusado, e quem chama pede outro ou passa para a equipe.
// As regras foram medidas nas 1.041 respostas publicadas até 24/12/2026.
const RULES = [
  ['marca de link no texto', (t) => /\{[^{}]*\}|\[[^\]]*link[^\]]*\]/i.test(t)],
  ['rascunho da IA no meio do texto', (t) => /(^|[.?!…)]|\p{Extended_Pictographic}\uFE0F?)\s*(resposta|convite|direct|motivo|confian[çc]a|a[çc][ãa]o)\s*:/iu.test(t)
    || /separar convite|[-=]>|--|\bemojis?\b|\b(oops|let'?s|make sure|wait|middle|json|schema|characters?|the|this|with)\b/i.test(t)],
  ['frases coladas', (t) => /\p{Ll}{2}[.?!…]["”)]?\p{Lu}\p{Ll}|\p{Extended_Pictographic}\uFE0F?[,\-–.]/u.test(t)],
  ['outro alfabeto', (t) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}]/u.test(t)],
  ['texto cortado', (t) => /…$/.test(t)],
  ['palavras sem acento', (t) => /(^|[\s,.])(nao|voce|saude|otimo|tambem|ja)(?=[\s,.?!]|$)/i.test(t)],
  ['frase sem fim', (t) => t.split(/[.?!…:;\n]+/).some((s) => s.trim().split(/\s+/).length > 36)],
  ['frase repetida', (t) => { const f = t.split(/[.?!…]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length > 12); return new Set(f).size < f.length; }],
];
// O que há de errado no texto (null = pode sair). `max`: a IA que passa do tamanho pedido quase sempre se perdeu.
function flawOf(text, { max = null } = {}) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (max && [...t].length > max) return 'comprido demais';
  return RULES.find(([, bad]) => bad(t))?.[0] || null;
}
// No direct, a marca {comunidade} é esperada (vira o link na hora de enviar).
const flawOfDm = (text) => flawOf(String(text || '').replace(/\{comunidade\}/g, ' '));

module.exports = { flawOf, flawOfDm };
