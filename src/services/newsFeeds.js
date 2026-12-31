// Matérias recentes dos veículos que cobrem a saúde pelo trabalho, pelo dinheiro e pela regra (feeds públicos deles, sem custo).
// Também os estudos novos das grandes revistas, pelo PubMed.
// A busca na web responde bem a "notícias de saúde", mas em tema específico (glosa, piso, esgotamento) traz artigo acadêmico e post
// antigo de blog. Com esta lista, a IA parte de matéria nova, com data e link certos, e usa a busca para completar.
const { toText } = require('../utils/htmlScan');

const HEALTH = /sa[úu]de|m[ée]dic|hospita|cl[íi]nic|enferm|odonto|dentist|farm[áa]c|psic[óo]log|psiqu|paciente|anvisa|\bans\b|\bsus\b|\bcfm\b|conitec|telemedicina|cirurgi|c[âa]ncer|\bhealth|patient|doctor|physician|nurs(?:e|ing)|surg(?:eon|ery|ical)|diagnos|\bfda\b|\bdrug|biomed/i;
// Todas abrem do servidor (conferidas em 2026-12-26). Quem recusa robô (CNN internacional, Healthcare Dive, Becker's, NEJM, Lancet, JAMA) fica de fora: os
// estudos dessas revistas vêm pelo PubMed.
// line: só serve a uma das linhas. only: veículo geral, do qual só interessa a matéria de saúde. days: aceita matéria mais antiga que a
// janela da linha (blog que publica pouco, mas anuncia ferramenta nova).
const FEEDS = [
  // o setor no Brasil
  { source: 'Futuro da Saúde', url: 'https://futurodasaude.com.br/feed/' },
  { source: 'Medicina S/A', url: 'https://medicinasa.com.br/feed/' },
  { source: 'Saúde Business', url: 'https://www.saudebusiness.com/feed/' },
  { source: 'Panorama Farmacêutico', url: 'https://panoramafarmaceutico.com.br/feed/' },
  { source: 'Saúde Debate', url: 'https://saudedebate.com.br/feed/' },
  { source: 'Saúde Digital News', url: 'https://saudedigitalnews.com.br/feed/' },
  { source: 'Anahp', url: 'https://www.anahp.com.br/feed/' },
  { source: 'Cofen', url: 'https://www.cofen.gov.br/feed/', line: 'profissional' },
  { source: 'CFO', url: 'https://website.cfo.org.br/feed/', line: 'profissional' },
  { source: 'CFP', url: 'https://site.cfp.org.br/feed/', line: 'profissional' },
  // lei, tribunal e negócios
  { source: 'JOTA', url: 'https://www.jota.info/feed', only: HEALTH },
  { source: 'Conjur', url: 'https://www.conjur.com.br/rss.xml', only: HEALTH },
  { source: 'STJ', url: 'https://res.stj.jus.br/hrestp-c-portalp/RSS.xml', only: HEALTH },
  { source: 'Agência Câmara', url: 'https://www.camara.leg.br/noticias/rss/dinamico/SAUDE' },
  { source: 'Agência Senado', url: 'https://www12.senado.leg.br/noticias/feed/todasnoticias/RSS', only: HEALTH },
  { source: 'Valor Econômico', url: 'https://valor.globo.com/rss/valor/empresas/', only: HEALTH },
  { source: 'InfoMoney', url: 'https://www.infomoney.com.br/feed/', only: HEALTH },
  { source: 'Startups', url: 'https://startups.com.br/feed/', only: HEALTH },
  { source: 'Startupi', url: 'https://startupi.com.br/feed/', only: HEALTH },
  // jornais e portais
  { source: 'CNN Brasil', url: 'https://www.cnnbrasil.com.br/sitemap-news.xml', only: /cnnbrasil\.com\.br\/saude\// }, // mapa de notícias: mesma leitura do feed
  { source: 'Veja Saúde', url: 'https://veja.abril.com.br/saude/feed/', line: 'saude' },
  { source: 'O Globo', url: 'https://oglobo.globo.com/rss/oglobo/saude/', line: 'saude' },
  { source: 'Folha de S.Paulo', url: 'https://feeds.folha.uol.com.br/equilibrioesaude/rss091.xml', line: 'saude' },
  { source: 'g1', url: 'https://g1.globo.com/rss/g1/saude/', line: 'saude' },
  { source: 'Agência Brasil', url: 'https://agenciabrasil.ebc.com.br/rss/saude/feed.xml', line: 'saude' },
  { source: 'Agência Fiocruz', url: 'https://agencia.fiocruz.br/rss.xml', line: 'saude' },
  { source: 'Metrópoles', url: 'https://www.metropoles.com/saude/feed', line: 'saude' },
  { source: 'BBC News Brasil', url: 'https://feeds.bbci.co.uk/portuguese/rss.xml', line: 'saude', only: HEALTH },
  { source: 'BBC Health', url: 'https://feeds.bbci.co.uk/news/health/rss.xml', line: 'saude' },
  { source: 'Euronews Health', url: 'https://www.euronews.com/rss?level=vertical&name=health', line: 'saude' },
  // tecnologia e inteligência artificial na saúde
  { source: 'Google Health', url: 'https://blog.google/technology/health/rss/', days: 15 },
  { source: 'Google Research', url: 'https://research.google/blog/rss/', only: HEALTH, days: 15 },
  { source: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml', only: HEALTH, days: 15 },
  { source: 'NVIDIA', url: 'https://blogs.nvidia.com/feed/', only: HEALTH, days: 15 },
  { source: 'TechCrunch', url: 'https://techcrunch.com/tag/healthcare/feed/', days: 15 },
  { source: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/', only: HEALTH },
  { source: 'MIT Technology Review Brasil', url: 'https://mittechreview.com.br/feed/', only: HEALTH },
  { source: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', only: HEALTH },
  { source: 'Olhar Digital', url: 'https://olhardigital.com.br/medicina-e-saude/feed/' },
  { source: 'Tecnoblog', url: 'https://tecnoblog.net/feed/', only: HEALTH },
  { source: 'Canaltech', url: 'https://canaltech.com.br/rss/', only: HEALTH },
  { source: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/computers_math/artificial_intelligence.xml', only: HEALTH, line: 'profissional' },
  { source: 'Medical Device Network', url: 'https://www.medicaldevice-network.com/feed/', line: 'profissional' },
  { source: 'Imaging Technology News', url: 'https://www.itnonline.com/rss.xml', line: 'profissional', days: 15 },
  // a profissão e a ciência lá fora
  { source: 'STAT', url: 'https://www.statnews.com/feed/', line: 'profissional' },
  { source: 'Medscape', url: 'https://medscape.com/cx/rssfeeds/2700.xml', line: 'profissional' },
  { source: 'MedCity News', url: 'https://medcitynews.com/feed/', line: 'profissional' },
  { source: 'HIT Consultant', url: 'https://hitconsultant.net/feed/', line: 'profissional' },
  { source: 'News-Medical', url: 'https://www.news-medical.net/syndication.axd?format=rss', line: 'profissional' },
  { source: 'The Guardian', url: 'https://www.theguardian.com/society/doctors/rss', line: 'profissional' },
  { source: 'The Guardian', url: 'https://www.theguardian.com/society/nursing/rss', line: 'profissional' },
  { source: 'KFF Health News', url: 'https://kffhealthnews.org/feed/', line: 'profissional' },
  { source: 'FDA', url: 'https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml', line: 'profissional' },
  { source: 'EMA', url: 'https://www.ema.europa.eu/en/news.xml', line: 'profissional' },
];
const PER_FEED = 8; // os mais novos de cada veículo: um site que publica muito não toma a lista
const MAX = 170; // o que cabe no pedido à IA sem encarecer a busca
const WAIT_MS = 15_000;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const chr = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
const plain = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '')
  .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => (e[0] === '#' ? chr(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : NAMED[e.toLowerCase()] ?? m))
  .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
// O conteúdo da primeira <tag>, por posição (sem regex aberta: feed é página de terceiro).
function tag(xml, name) {
  const low = xml.toLowerCase(); let i = low.indexOf(`<${name}`);
  while (i >= 0 && !/[\s>]/.test(low[i + name.length + 1] || '')) i = low.indexOf(`<${name}`, i + 1);
  if (i < 0) return '';
  const a = low.indexOf('>', i); const b = low.indexOf(`</${name}>`, a);
  return a < 0 || b < 0 ? '' : xml.slice(a + 1, b);
}

function parse(xml, feed, since) {
  const out = [];
  for (const part of String(xml).split(/<(?:item|url)[\s>]/i).slice(1, 501)) {
    const title = plain(tag(part, 'title') || tag(part, 'news:title')).slice(0, 300); const url = plain(tag(part, 'link') || tag(part, 'loc'));
    const at = Date.parse(plain(tag(part, 'pubdate') || tag(part, 'dc:date') || tag(part, 'news:publication_date')));
    if (!title || !/^https?:\/\//.test(url) || !(at >= since) || at > Date.now() + 86_400_000) continue;
    const about = plain(tag(part, 'description')).slice(0, 220);
    if (feed.only && !feed.only.test(`${title} ${about} ${url}`)) continue;
    out.push({ title, url, about, source: feed.source, at: new Date(at) });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, PER_FEED);
}

async function read(url, { accept, maxBytes = 2_500_000 } = {}) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('demorou')), WAIT_MS); });
  try { return await Promise.race([require('./linkPreview').fetchBytes(url, { accept, maxBytes }), late]); } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- PubMed (consulta oficial da NCBI, gratuita e sem chave)
// A página do PubMed recusa robô; a consulta entrega título, revista, data e resumo, e é com eles que a notícia é escrita.
const NCBI = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const JOURNALS = ['N Engl J Med', 'NEJM AI', 'JAMA', 'JAMA Netw Open', 'JAMA Intern Med', 'JAMA Psychiatry', 'Lancet', 'Lancet Digit Health', 'BMJ', 'Nat Med', 'NPJ Digit Med', 'Ann Intern Med'];
const TOPICS = ['"artificial intelligence"[tiab]', '"large language model*"[tiab]', 'burnout[tiab]', 'telemedicine[tiab]', 'physicians[ti]', 'nurses[ti]', '"health workforce"[mh]', '"practice guideline"[pt]', '"randomized controlled trial"[pt]'];
const PAPER = /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,10})\/?$/;
const isPaper = (url) => PAPER.test(String(url || ''));

function papers(xml) {
  return String(xml).split('<PubmedArticle>').slice(1, 41).map((part) => {
    const id = plain(tag(part, 'pmid')); const title = plain(tag(part, 'articletitle')).replace(/\.$/, '');
    const seen = part.split(/<PubMedPubDate PubStatus="entrez">/)[1] || '';
    const at = new Date(Date.UTC(Number(plain(tag(seen, 'year'))), Number(plain(tag(seen, 'month'))) - 1, Number(plain(tag(seen, 'day'))), 12));
    const abstract = plain(tag(part, 'abstract').replace(/<CopyrightInformation>[\s\S]{0,400}/, '')); const journal = plain(tag(part, 'isoabbreviation'));
    if (!/^\d+$/.test(id) || !title || !abstract || Number.isNaN(at.getTime())) return null;
    return { id, title: title.slice(0, 300), url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, abstract: abstract.slice(0, 6000), about: abstract.slice(-420), source: journal || 'PubMed', at, trusted: true };
  }).filter(Boolean);
}
const fetchPapers = async (ids) => papers(toText(await read(`${NCBI}efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(',')}`, { accept: 'text/xml' })));
async function pubmed(since) {
  const days = Math.min(30, Math.max(1, Math.ceil((Date.now() - since) / 86_400_000)));
  const term = `(${JOURNALS.map((j) => `"${j}"[ta]`).join(' OR ')}) AND (${TOPICS.join(' OR ')}) AND hasabstract`;
  const res = await read(`${NCBI}esearch.fcgi?db=pubmed&retmode=json&retmax=20&datetype=edat&reldate=${days}&term=${encodeURIComponent(term)}`, { accept: 'application/json' });
  const ids = (JSON.parse(toText(res)).esearchresult?.idlist || []).filter((x) => /^\d+$/.test(x));
  return ids.length ? (await fetchPapers(ids)).filter((p) => p.at.getTime() >= since) : [];
}
// Um estudo, para quem escreve o carrossel e a matéria (articlePage).
const paper = async (url) => { const id = (String(url).match(PAPER) || [])[1]; return id ? (await fetchPapers([id]))[0] || null : null; };

// As matérias de uma linha dos últimos `days` dias, um pouco de cada veículo. Fonte fora do ar fica de fora, sem travar a busca.
async function recent(line, day, days) {
  const since = (n) => new Date(`${day}T00:00:00-03:00`).getTime() - n * 86_400_000;
  const jobs = FEEDS.filter((f) => !f.line || f.line === line).map((f) => ({ source: f.source, run: async () => {
    const span = Math.max(days, f.days || 0);
    const res = await read(f.url, { accept: 'application/rss+xml, application/xml, text/xml' });
    if (!res || res.status >= 400) throw new Error(`respondeu ${res?.status}`);
    return parse(toText(res), f, since(span)).map((n) => ({ ...n, days: span }));
  } }));
  if (line === 'profissional') jobs.push({ source: 'PubMed', run: () => pubmed(since(days)) });
  const lists = []; const off = [];
  await Promise.all(Array.from({ length: 10 }, async (_, w) => { // dez por vez
    for (let i = w; i < jobs.length; i += 10) {
      try { lists[i] = await jobs[i].run(); } catch (err) { lists[i] = []; off.push(`${jobs[i].source} (${err.message})`); } // eslint-disable-line no-await-in-loop
    }
  }));
  if (off.length) console.warn(`notícias: ${off.length} de ${jobs.length} fontes não responderam: ${off.join(', ')}`);
  const out = []; const seen = new Set(); const most = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < most && out.length < MAX; i += 1) { // uma de cada veículo por rodada: o corte não deixa ninguém de fora
    for (const l of lists) if (l[i] && out.length < MAX && !seen.has(l[i].url)) { seen.add(l[i].url); out.push(l[i]); }
  }
  return out;
}

module.exports = { FEEDS, parse, papers, paper, isPaper, recent };
