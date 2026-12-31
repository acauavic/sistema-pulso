// Roteiros: lê um roteiro em markdown (formato de Projeto 100/roteiros/2026-12-14) e separa texto, produção e Shorts.
// Markdown simples convertido à mão (parágrafo, **negrito**, *itálico*, listas com recuo, tabela do telão): sem dependência nova.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+?)\*/g, '$1<em>$2</em>');
const plain = (s) => String(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').trim();

function section(md, name) {
  const re = new RegExp(`^## ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm');
  const m = md.match(re);
  return m ? m[1].trim() : '';
}

// Markdown → HTML (o que o editor do Studio também produz: p, strong, em, ul/li aninhados).
function toHtml(md) {
  const out = []; const stack = []; let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const closeLists = (depth) => { while (stack.length > depth) { out.push('</li></ul>'); stack.pop(); } };
  for (const raw of String(md).split('\n')) {
    const li = raw.match(/^(\s*)- (.*)$/);
    if (li) {
      flushPara();
      const depth = Math.floor(li[1].length / 2) + 1;
      if (stack.length < depth) { while (stack.length < depth) { out.push('<ul><li>'); stack.push(depth); } } else { closeLists(depth); out.push('</li><li>'); }
      out.push(inline(li[2]));
      continue;
    }
    if (!raw.trim()) { flushPara(); closeLists(0); continue; }
    if (stack.length && /^\s{2,}\S/.test(raw)) { out.push(` ${inline(raw.trim())}`); continue; }
    closeLists(0);
    para.push(raw.trim());
  }
  flushPara(); closeLists(0);
  return out.join('').replace(/<ul><li><\/li><li>/g, '<ul><li>');
}

const listAfter = (txt, key) => {
  const m = txt.match(new RegExp(`${key}[^\\n]*\\n\\n((?:- .*\\n?)+)`));
  return m ? m[1].trim().split('\n').map((l) => plain(l.replace(/^- [A-Z0-9]+: /, ''))) : [];
};
const lineAfter = (txt, key) => { const m = txt.match(new RegExp(`${key}: "?(.*?)"?\\.?$`, 'm')); return m ? plain(m[1]) : ''; };

// parseRoteiro(md) -> { num, nome, meta, roteiroHtml, colegaHtml, producao, telao, shorts }
function parseRoteiro(md) {
  const [first, , third = ''] = String(md).split('\n');
  const [num, nome] = first.replace(/^#\s*/, '').split('·').map((s) => s.trim());
  const yt = section(md, 'Como aparece no YouTube');
  const depois = section(md, 'Depois da gravação');
  const telao = section(md, 'Números para o telão').split('\n').filter((l) => /^\|/.test(l)).slice(2)
    .map((l) => l.split('|').slice(1, -1).map((c) => plain(c))).filter((c) => c[0]).map(([dado, fonte = '']) => ({ dado, fonte }));
  return {
    num, nome, meta: third.trim(),
    roteiroHtml: toHtml(section(md, 'Roteiro')),
    colegaHtml: toHtml(section(md, 'Para o colega')),
    producao: {
      titulos: listAfter(yt, 'Títulos para teste').map((t) => t.replace(/^"|"$/g, '')),
      miniaturas: listAfter(yt, 'Miniaturas para teste'),
      descricao: lineAfter(yt, 'Primeira linha da descrição'),
      palavra: lineAfter(yt, 'Palavra para dizer no primeiro minuto'),
      capitulos: lineAfter(depois, 'Capítulos').split('·').map((c) => c.trim()).filter(Boolean),
      fixado: lineAfter(depois, 'Comentário fixado'),
    },
    telao,
    shorts: depois.split('\n').filter((l) => /^\d+\.\s/.test(l)).map((l) => plain(l.replace(/^\d+\.\s*/, ''))),
  };
}

module.exports = { parseRoteiro, toHtml };
