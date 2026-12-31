// Categoria sugerida para um vídeo pelas regras "Entra sozinho quando" de cada tipo de vídeo (Gestão > Sistema > Categorias > Regras):
// palavras no nome do arquivo, formato (vertical, quadrado ou 4:5, horizontal) e duração mínima. A mesma regra roda em dois lugares:
// na janela de envio (public/producao.js, com o formato e a duração lidos no navegador), onde o editor confere antes de enviar, e no
// servidor, depois de ler o vídeo, quando ninguém escolheu a categoria (outro caminho de envio ou formato que o navegador não lê).
// Ordem: regra com palavra vem antes de regra só de formato e duração (um "TESTE HORIZONTAL" de 2 minutos é teste, não corte longo);
// no empate, a ordem das categorias. Sem regra que bata: null (fica a categoria de sempre).
const catalog = require('./catalog');
const vf = require('./videoFormats');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// O nome do arquivo em palavras soltas, sem a extensão ("TESTE MANCHETE - CORTE 13.mp4" -> teste manchete corte 13).
const tokens = (filename) => norm(filename).replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/).filter(Boolean);
const clock = (ms) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

// As regras na ordem em que valem (para o servidor e para a janela de envio).
function rules() {
  const list = catalog.autoRules();
  return list.filter((r) => r.words.length).concat(list.filter((r) => !r.words.length));
}

// A palavra (ou expressão) aparece inteira no nome? "teste" acha "TESTE VIRAL", mas não "testamos" nem "intestino".
function wordIn(nameTokens, word) {
  const w = tokens(word);
  if (!w.length) return false;
  return ` ${nameTokens.join(' ')} `.includes(` ${w.join(' ')} `);
}

// -> { key, label, reason } ou null. reason: o porquê, para a janela e o cartão ("nome tem "teste"", "horizontal · 9:12").
function suggest({ filename = '', width = null, height = null, durationMs = null } = {}) {
  const nameTokens = tokens(filename);
  const format = vf.formatOf(width, height);
  for (const r of rules()) {
    const hit = r.words.find((w) => wordIn(nameTokens, w));
    if (r.words.length && !hit) continue;
    if (r.formats.length && !(format && r.formats.includes(format))) continue;
    if (r.minSeconds && !(Number(durationMs) > r.minSeconds * 1000)) continue;
    const parts = [];
    if (hit) parts.push(`nome tem "${hit}"`);
    if (r.formats.length) parts.push(format);
    if (r.minSeconds) parts.push(clock(Number(durationMs)));
    return { key: r.key, label: r.label, reason: parts.join(' · ') };
  }
  return null;
}

// O que a janela de envio precisa para sugerir no navegador (a mesma regra, em JSON).
const forClient = () => rules().map((r) => ({ key: r.key, label: r.label, words: r.words, formats: r.formats, minSeconds: r.minSeconds }));

module.exports = { suggest, forClient, tokens, wordIn };
