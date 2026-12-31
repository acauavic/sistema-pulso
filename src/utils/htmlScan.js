// Leitura de HTML de fora (matérias, prévia de links) em tempo linear: anda por indexOf, sem expressão regular que volta atrás.
// Página malfeita ou hostil (milhares de tags sem fechar) não prende o processo.
const MAX_TAG = 4000; // uma tag maior que isso é lida só até aqui

const lower = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase()); // só ASCII: o tamanho não muda e as posições continuam valendo
const nameChar = (c) => (c >= 97 && c <= 122) || (c >= 48 && c <= 57);

function attrsOf(tag) {
  const out = {};
  for (const m of tag.matchAll(/(?<![\w:.-])([a-z_:@][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

// Tags de abertura com um destes nomes: [{ name, attrs, end }] na ordem da página (`end` = onde o conteúdo começa).
function tags(html, names) {
  const h = String(html || ''); const low = lower(h); const out = [];
  let i = low.indexOf('<');
  while (i >= 0) {
    let j = i + 1;
    while (j < low.length && j - i < 20 && nameChar(low.charCodeAt(j))) j += 1;
    const name = low.slice(i + 1, j);
    if (names.includes(name)) {
      // o ">" dentro de aspas (texto alternativo) não fecha a tag
      let q = ''; let k = j; const stop = Math.min(h.length, i + MAX_TAG);
      for (; k < stop; k += 1) { const c = h[k]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; }
      out.push({ name, attrs: attrsOf(h.slice(j, k)), end: Math.min(h.length, k + 1) });
      i = low.indexOf('<', k);
    } else i = low.indexOf('<', j);
  }
  return out;
}

// Conteúdo de cada <name>…</name> (HTML cru, com a tag). A próxima "</name" é guardada: abertura sem fecho não recomeça a procura.
function blocks(html, name) {
  const h = String(html || ''); const low = lower(h); const out = []; let close = -1;
  for (const t of tags(h, [name])) {
    if (close < t.end) { close = low.indexOf(`</${name}`, t.end); if (close < 0) break; }
    if (out.length && out[out.length - 1].close === close) continue; // abertura repetida antes do mesmo fecho
    out.push({ attrs: t.attrs, html: h.slice(t.end, close), close });
  }
  return out;
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordf: 'ª', ordm: 'º', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•', deg: '°' };
const MARK = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };
function entity(all, e) {
  if (e[0] === '#') { const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' '; }
  if (NAMED[e]) return NAMED[e];
  const m = e.match(/^([A-Za-z])(acute|grave|circ|tilde|uml|cedil)$/);
  return m ? (m[1] + MARK[m[2]]).normalize('NFC') : all;
}
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&(#x?[0-9a-f]{1,7}|[a-z]{2,8});/gi, entity);

// Texto corrido: sem tags, entidades trocadas, espaços juntos.
function text(html) {
  const h = String(html || ''); let out = ''; let i = 0;
  while (i < h.length) {
    const a = h.indexOf('<', i);
    if (a < 0) { out += h.slice(i); break; }
    out += `${h.slice(i, a)} `;
    const b = h.indexOf('>', a);
    if (b < 0) break;
    i = b + 1;
  }
  return decode(out).replace(/\s+/g, ' ').trim();
}

// <meta property|name|itemprop="x" content="y"> → { x: y } (vale a primeira com conteúdo).
function metas(html) {
  const out = {};
  for (const { attrs: a } of tags(html, ['meta'])) for (const k of [a.property, a.name, a.itemprop]) if (k && a.content && !(k.toLowerCase() in out)) out[k.toLowerCase()] = a.content;
  return out;
}

// Bytes da página em texto: UTF-8, ou ISO-8859-1/Windows-1252 quando o servidor ou a própria página dizem.
function toText({ body, headers = {} }) {
  const said = `${headers['content-type'] || ''} ${body.subarray(0, 2048).toString('latin1')}`;
  return /charset\s*=\s*["']?\s*(iso-8859-1|latin-?1|windows-1252)/i.test(said) ? new TextDecoder('windows-1252').decode(body) : body.toString('utf8');
}

module.exports = { tags, blocks, metas, text, decode, toText };
