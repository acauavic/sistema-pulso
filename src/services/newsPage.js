// O que o Studio lê na página de uma matéria (funções puras): título, data, texto, crédito da foto e a melhor versão dela.
const scan = require('../utils/htmlScan');

const MAX_HTML = 600_000;
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// ---------------------------------------------------------------- é a mesma notícia?
const words = (t) => new Set(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{4,}/g) || []);
const NOT_FOUND = /n[ãa]o (?:foi )?encontrad|inexistente|not found|\b404\b|acesso negado|access denied/i;
// A página precisa ter ao menos metade das palavras de peso do título que a IA deu, e no mínimo 3: "Saúde | G1" (a editoria) e
// "Agência Brasil" (a capa do site) não passam por uma manchete.
function sameStory(pageTitle, newsTitle) {
  if (NOT_FOUND.test(String(pageTitle || ''))) return false;
  const page = words(pageTitle); const news = words(newsTitle);
  const common = [...news].filter((w) => page.has(w)).length;
  return common >= 3 && common / news.size >= 0.5;
}
// A capa de um site não é matéria.
const isHome = (url) => { try { return new URL(url).pathname.replace(/\/+$/, '') === ''; } catch { return true; } };

// ---------------------------------------------------------------- data
// ISO (com ou sem hora) e dd/mm/aaaa (com ou sem hora, em Brasília). Outro formato: null (nunca adivinha mês e dia).
function dateOf(raw) {
  const s = clean(raw, 60);
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D+(\d{1,2})[h:](\d{2}))?/);
  const p2 = (n) => String(n).padStart(2, '0');
  let iso = null;
  if (br) iso = `${br[3]}-${p2(br[2])}-${p2(br[1])}T${p2(br[4] || 12)}:${br[5] || '00'}:00-03:00`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = `${s}T12:00:00-03:00`;
  else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) iso = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s.replace(' ', 'T') : `${s.replace(' ', 'T')}-03:00`;
  const d = iso && new Date(iso);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
// Data de publicação que a página declara: meta, JSON-LD e, na falta delas, o primeiro <time datetime>.
function publishedOf(html) {
  const h = String(html || '').slice(0, MAX_HTML); const m = scan.metas(h);
  for (const k of ['article:published_time', 'og:article:published_time', 'datepublished', 'pubdate', 'date', 'dc.date', 'dcterms.created']) { const d = dateOf(m[k]); if (d) return d; }
  const ld = h.match(/"datePublished"\s*:\s*"([^"]{8,40})"/i);
  if (ld && dateOf(ld[1])) return dateOf(ld[1]);
  for (const t of scan.tags(h, ['time'])) { const d = dateOf(t.attrs.datetime); if (d) return d; }
  return null;
}

// ---------------------------------------------------------------- foto
const urlOf = (u, base) => { try { const x = new URL(scan.decode(u).trim(), base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
// Nome da imagem sem o que muda de um tamanho para outro (-1024x576, -scaled, w800).
const fileOf = (u) => { let p = u; try { p = decodeURIComponent(u); } catch { /* fica como veio */ } return p.split(/[?#]/)[0].split('/').pop().toLowerCase().replace(/\.\w{3,4}$/, '').replace(/(?:[-_]\d{2,4}x\d{2,4}|[-_]scaled|[-_]w?\d{3,4})+$/, ''); };
const dirOf = (u) => u.split(/[?#]/)[0].replace(/[^/]*$/, '');
// A mesma foto em outro tamanho: mesmo arquivo, ou a mesma pasta de versões (o gov.br guarda todas em …/@@images/).
function samePhoto(a, b) {
  if (a === b) return true;
  if (dirOf(a) === dirOf(b) && a.includes('/@@images/')) return true;
  const f = fileOf(a);
  return f === fileOf(b) && (f.length >= 5 && !/^(?:image|imagem|photo|thumb|cover|default|foto\d?)$/.test(f) ? true : dirOf(a) === dirOf(b));
}
// A foto do compartilhamento (og:image) costuma vir pequena; a mesma foto aparece maior no corpo da matéria (<img> ou srcset).
// Fica a versão maior (perto de 1600 a 2400 px, o que a capa usa). Só vale a MESMA foto: a de outra matéria da página, não.
function bestImage(html, pageUrl) {
  const h = String(html || '').slice(0, MAX_HTML); const m = scan.metas(h);
  const og = urlOf(m['og:image'] || m['og:image:secure_url'] || m['twitter:image'] || '', pageUrl);
  if (!og || og === pageUrl) return null;
  const cands = [];
  for (const { attrs: a } of scan.tags(h, ['img', 'source'])) {
    const add = (u, w) => { const x = u && urlOf(u, pageUrl); if (x && w && samePhoto(og, x)) cands.push({ url: x, w }); };
    add(a.src, Number(a.width));
    for (const part of String(a.srcset || a['data-srcset'] || '').split(/,\s+/)) { const [u, d] = part.trim().split(/\s+/); add(u, Number(String(d || '').match(/^(\d+)w$/)?.[1])); }
  }
  const bigger = cands.filter((c) => c.w > (Number(m['og:image:width']) || 1199)).sort((x, y) => x.w - y.w);
  return (bigger.find((c) => c.w >= 1600 && c.w <= 2400) || bigger.filter((c) => c.w <= 2400).pop() || bigger[0] || { url: og }).url;
}

// Tudo o que a página diz sobre a foto principal: o texto alternativo da og:image, o da própria <img> e a primeira legenda.
function photoTexts(html) {
  const h = String(html || '').slice(0, MAX_HTML); const m = scan.metas(h); const og = urlOf(m['og:image'] || '', 'https://x.invalid/');
  const img = og && scan.tags(h, ['img']).find(({ attrs: a }) => { const u = a.src && urlOf(a.src, og); return u && samePhoto(og, u); });
  const cap = scan.blocks(h, 'figcaption').map((b) => scan.text(b.html)).find(Boolean);
  return [m['og:image:alt'], m['twitter:image:alt'], cap, img?.attrs.alt, img?.attrs.title].map((t) => scan.text(t)).filter(Boolean);
}

const NAME = "[A-ZÀ-Ú][\\wÀ-ú.'’-]*(?: (?:d[aeo]s? )?[A-ZÀ-Ú][\\wÀ-ú.'’-]*){0,4}";
const LABELED = /(?:\bFotos?|\bFotografia|\bCréditos?|\bDivulgação)\s*(?::|,|–|-)\s*([^|\n]{3,90})|©\s*([^|\n]{3,90})/i;
const PHOTO_BY = new RegExp(`\\bFoto (?:de|por) (${NAME}(?:\\s*/\\s*[^|.\\n]{2,40})?)`);
const BARE = new RegExp(`(?:^|[.)–—-] )(${NAME}\\s*/\\s*[A-ZÀ-Ú][^.|\\n/]{1,40})\\.?$`); // "Rovena Rosa/Agência Brasil"
// Quem fez a foto, para pôr na capa. Sem crédito reconhecido: ''.
function creditFrom(texts) {
  for (const t of texts) {
    const l = t.match(LABELED); const c = l ? l[1] || l[2] : (t.match(PHOTO_BY) || t.match(BARE) || [])[1];
    if (c) return clean(c.replace(/[.\s]+$/, ''), 80);
  }
  return '';
}
const creditOf = (html) => creditFrom(photoTexts(html));

// Foto de agência ou banco que só licencia para o veículo, ou "Reprodução" (tirada da TV, de rede social, de outro site): não vai
// para o pulso.news. "Reprodução assistida" é assunto de saúde, não crédito.
const RESTRICTED = /reprodu[çc][ãa]o(?! (?:assistida|humana|sexual|animal|medicamente))|proibid[ao] a? ?reprodu|tv globo|reuters|\bafp\b|associated press|getty|\befe\b|folhapress|estad[ãa]o conte[úu]do|shutterstock/i;
const AP = /(?:^|\/ ?|: ?|, ?)AP\b|\bAP (?:Photo|Images)\b/; // só em maiúsculas
const restricted = (t) => RESTRICTED.test(String(t || '')) || AP.test(String(t || ''));

// O pedaço do texto que mostra a restrição (numa legenda longa, o nome da agência costuma vir no fim).
const why = (t) => { const i = Math.max(0, t.search(RESTRICTED), t.search(AP)); return clean(t.slice(Math.max(0, i - 30), i + 40), 80); };

// A página inteira, para gerar o post. `blocked`: a frase que mostra que a foto é restrita (vale o texto todo, não só o crédito).
function read(html, url) {
  const h = String(html || '').slice(0, 1_500_000); const texts = photoTexts(h); const bad = texts.find(restricted); const credit = creditFrom(texts);
  const paras = scan.blocks(h, 'p').map((b) => scan.text(b.html)).filter((p) => p.length > 60);
  return { text: paras.join('\n').slice(0, 12_000), credit, blocked: bad ? [credit, creditFrom([bad]), why(bad)].find(restricted) || 'crédito restrito' : '', image: bestImage(h, url) };
}

module.exports = { sameStory, isHome, dateOf, publishedOf, bestImage, samePhoto, creditOf, restricted, read };
