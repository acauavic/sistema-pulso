// Roteiros: diagramação do texto na hora de exibir (o banco guarda o HTML limpo do editor).
// Etiqueta do falante (maiúsculas, fora de aspas) vira selo colorido; fala entre aspas e número com unidade em negrito;
// "N. Título (m:ss a m:ss) · QUEM" vira o cabeçalho do ponto. Porta de Projeto 100/roteiros/2026-12-14/_falantes.py.
const TOK = /<[^>]+>|[^<]+/g;
const BLOCO = /^<\/?(p|li|h\d|td|th|tr|ul|ol)\b/;
const SEM_NUMERO = /^<(td|th|h1|h2|h3)\b/;
const FIM_SEM_NUMERO = /^<\/(td|th|h1|h2|h3)>/;
const UNID = '(?:\\s?%| (?:anos|ano|mil|milhões|passos|vezes|minutos|semanas|noites|mulheres|pessoas|estudos|adultos|gramas|da manhã))?';
const NUM = new RegExp(`(?<![\\w:/.,-])(\\d+(?:[.,]\\d+)*${UNID})(?![\\d:]|\\.\\s[A-ZÀ-Ú])`, 'g');
const CLASSES = ['fb', 'fs', 'fd'];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Classe do selo pela posição do falante no projeto: 1º azul, 2º rosa, demais violeta.
function speakerMatcher(speakers) {
  const tags = (speakers || []).map((s) => String(s.tag || '').trim()).filter(Boolean);
  if (!tags.length) return null;
  const cls = Object.fromEntries(tags.map((t, i) => [t, CLASSES[Math.min(i, 2)]]));
  const re = new RegExp(`\\b(${tags.slice().sort((a, b) => b.length - a.length).map(reEsc).join('|')})\\b`, 'g');
  return (txt) => txt.replace(re, (m) => `<span class="fala ${cls[m]}">${m}</span>`);
}

function cab(num, titulo, tempo, quem = '') {
  const n = num ? `<span class="pn">${num}</span>` : '';
  const q = quem ? `<span class="pq">${quem}</span>` : '';
  return `<div class="ponto">${n}<span class="pt">${titulo}</span><span class="tm">${tempo}</span>${q}</div>`;
}

function diagramar(h) {
  h = h.replace(/<p><strong>(\d+)\. (.+?) \(<b>?(\d+:\d\d a \d+:\d\d)<\/b>?\) · (.+?)<\/strong><\/p>/g, (_, a, b, c, d) => cab(a, b, c, d));
  h = h.replace(/<p><strong>(\d+)\. (.+?) \((\d+:\d\d a \d+:\d\d)\) · (.+?)<\/strong><\/p>/g, (_, a, b, c, d) => cab(a, b, c, d));
  h = h.replace(/<p><strong>(Abertura|Promessa) \((\d+:\d\d a \d+:\d\d)\) · (.+?)\.<\/strong> (.+?)<\/p>/g,
    (_, a, b, c, d) => `${cab('', a, b, c)}<p class="fx">${d}</p>`);
  h = h.replace(/<p><strong>Fecho \((\d+:\d\d a \d+:\d\d)\)<\/strong><\/p>/g, (_, a) => cab('', 'Fecho', a));
  h = h.replace(/<p><strong>(Demonstração[^<]*?)\.<\/strong> (.+?)<\/p>/g, '<p class="nota"><strong>$1:</strong> $2</p>');
  h = h.split('Nada antes disso: sem cumprimento, sem apresentação, sem vinheta.')
    .join('<span class="dica">Nada antes disso: sem cumprimento, sem apresentação, sem vinheta.</span>');
  h = h.replace(/(<p class="fx"><b class="q">.+?<\/b>)\s+/g, '$1<br>');
  h = h.replace(/<li>((?:Ponte, )?)<span class="fala (f[bsd])">/g, '<li class="lf $2">$1<span class="fala $2">');
  return h;
}

// render(html, speakers) -> HTML para exibir. `speakers`: [{ tag }] do projeto, na ordem.
function render(html, speakers) {
  if (!html) return '';
  const nomes = speakerMatcher(speakers) || ((t) => t);
  const out = []; let aspas = false; let semNum = false;
  for (const t of String(html).match(TOK) || []) {
    if (t.startsWith('<')) {
      if (BLOCO.test(t) && aspas) { out.push('</b>'); aspas = false; }
      if (SEM_NUMERO.test(t)) semNum = true; else if (FIM_SEM_NUMERO.test(t)) semNum = false;
      out.push(t);
      continue;
    }
    t.split('"').forEach((parte, i) => {
      if (i) { aspas = !aspas; out.push(aspas ? '<b class="q">"' : '"</b>'); }
      if (aspas) out.push(parte);
      else out.push(nomes(semNum ? parte : parte.replace(NUM, '<b>$1</b>')));
    });
  }
  return diagramar(out.join(''));
}

module.exports = { render };
