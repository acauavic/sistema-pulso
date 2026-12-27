// O que o blog pulso.news entrega para o Google: dados estruturados (JSON-LD), o mapa de notícias e o texto de cada página.
// Regra das imagens: o Google recebe a foto limpa (primaryImageOfPage e image, em 16:9, 4:3 e 1:1); a capa com título é só do og:image,
// para WhatsApp e redes. Ele pede para evitar imagem com texto, e a foto sem texto é a que concorre no Discover.
const blog = require('./blog');
const team = require('./blogTeam');
const shareCard = require('./shareCard');
const { esc } = require('./richText');

const NAME = 'pulso.news';
const OWNER = { name: 'Acauã Media Serviços e Produtos Digitais Ltda', cnpj: '28.541.634/0001-70' }; // a mesma do rodapé de podcastpulso.com
const SOCIAL = ['https://www.instagram.com/podcastpulso', 'https://www.youtube.com/@podcastpulsobr', 'https://open.spotify.com/show/033hmEjQj5nG6wKx1jfI3T', 'https://www.threads.com/@podcastpulso', 'https://x.com/podcastpulso', 'https://www.facebook.com/Podcastpulso/'];
const SITE_DESC = 'Notícias da saúde no Brasil que mudam algo para pacientes, profissionais e empresas, com contexto, o impacto de cada uma e o link da fonte.';

// Páginas fixas. A descrição é de cada uma: repetida, o Google ignora todas.
const PAGES = {
  '/sobre': { view: 'about', title: 'Sobre o pulso.news', desc: 'O que é o pulso.news, quem publica, como as notícias da saúde são escolhidas e como a inteligência artificial é usada nos textos.' },
  '/equipe': { view: 'team', title: 'Equipe do pulso.news', desc: 'Quem faz o pulso.news: formação e área de cada pessoa da equipe de medicina, negócios digitais e tecnologia.' },
  '/politica-editorial': { view: 'policy', title: 'Política editorial', desc: 'Os critérios do pulso.news: o que vira notícia, como as fontes são conferidas, o uso de inteligência artificial, as correções e a publicidade.' },
  '/contato': { view: 'contact', title: 'Contato', desc: 'Fale com o pulso.news para corrigir uma matéria, sugerir uma pauta ou tratar de parcerias. Veja também os dados da empresa responsável.' },
  '/privacidade': { view: 'privacy', title: 'Privacidade', desc: 'O que o pulso.news registra quando você lê uma matéria, o que ele não usa e como pedir informações sobre os seus dados.' },
};
const LISTS = {
  '': { title: '', desc: SITE_DESC },
  saude: { title: 'Notícias da saúde', desc: 'As notícias da saúde no Brasil que afetam pacientes, profissionais e empresas: SUS, remédios, regras, pesquisa e tecnologia.' },
  profissional: { title: 'Notícias para profissionais da saúde', desc: 'Notícias para médicos, enfermeiros, dentistas, psicólogos e donos de clínica: remuneração, regras, tecnologia e ciência que mudam o trabalho.' },
};
const paged = (p, n) => (n > 1 ? { title: `${p.title || 'Notícias'}, página ${n}`, desc: `Página ${n}. ${p.desc}` } : p);

const org = (b) => ({ '@type': 'NewsMediaOrganization', '@id': `${b}/#organizacao`, name: NAME, url: `${b}/`, description: SITE_DESC, inLanguage: 'pt-BR',
  logo: { '@type': 'ImageObject', url: `${b}/static/brand/pulso/apple-touch-icon.png`, width: 180, height: 180 },
  publishingPrinciples: `${b}/politica-editorial`, correctionsPolicy: `${b}/politica-editorial#correcoes`, masthead: `${b}/equipe`,
  contactPoint: { '@type': 'ContactPoint', contactType: 'redação', url: `${b}/contato`, availableLanguage: 'pt-BR' },
  parentOrganization: { '@type': 'Organization', name: 'Pulso Podcast', legalName: OWNER.name, taxID: OWNER.cnpj, url: 'https://podcastpulso.com/', sameAs: SOCIAL } });
const site = (b) => ({ '@type': 'WebSite', '@id': `${b}/#site`, name: NAME, url: `${b}/`, inLanguage: 'pt-BR', publisher: { '@id': `${b}/#organizacao` } });
const person = (b, p) => ({ '@type': 'Person', '@id': `${b}/equipe/${p.slug}#pessoa`, name: p.name, url: `${b}/equipe/${p.slug}`, jobTitle: p.role, description: p.bio, knowsAbout: p.areas,
  ...(p.alumniOf ? { alumniOf: { '@type': 'CollegeOrUniversity', name: p.alumniOf } } : {}), ...(p.sameAs ? { sameAs: p.sameAs } : {}), worksFor: { '@id': `${b}/#organizacao` } });
const crumbs = (b, list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: b + path })) });

const json = (graph) => JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
const homeLd = () => { const b = blog.base(); return json([org(b), site(b)]); };
const pageLd = (path, { title, desc }, { type = 'WebPage', trail = [], extra = [], about = null } = {}) => { const b = blog.base();
  return json([{ '@type': type, '@id': b + path, url: b + path, name: title, description: desc, inLanguage: 'pt-BR', isPartOf: { '@id': `${b}/#site` }, ...(about ? { mainEntity: about } : {}) }, org(b), site(b), ...extra, crumbs(b, [['Início', '/'], ...trail, [title, path]])]); };

const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const photosOf = (p) => Object.entries(shareCard.RATIOS).map(([r]) => `${blog.base()}/foto/${p.id}/${r}.jpg`);
function articleLd(p) {
  const b = blog.base(); const url = b + blog.pathOf(p); const author = team.get(p.author); const reviewer = team.get(p.reviewer); const topic = blog.TOPICS[p.topic];
  const photos = p.image_key ? photosOf(p) : [];
  return json([
    { '@type': 'NewsArticle', '@id': `${url}#materia`, headline: p.title.slice(0, 110), alternativeHeadline: p.seo_title || undefined, description: descOf(p), inLanguage: 'pt-BR', image: photos.length ? photos : undefined, mainEntityOfPage: { '@id': url },
      datePublished: iso(p.published_at), dateModified: iso(p.corrected_at || p.published_at || Date.now()), articleSection: topic ? topic.label : blog.LINES[p.line], keywords: [...new Set([topic?.label, p.kicker].filter(Boolean))].join(', ') || undefined,
      wordCount: blog.words(`${p.deck} ${p.body} ${p.practice}`), isAccessibleForFree: true,
      author: author ? { '@type': 'Person', name: author.name, url: `${b}/equipe/${author.slug}` } : { '@type': 'Organization', name: 'Redação pulso.news', url: `${b}/equipe` },
      publisher: { '@id': `${b}/#organizacao` }, isBasedOn: blog.httpUrl(p.source_url) || undefined },
    { '@type': 'WebPage', '@id': url, url, name: p.seo_title || p.title, inLanguage: 'pt-BR', isPartOf: { '@id': `${b}/#site` }, reviewedBy: reviewer ? { '@id': `${b}/equipe/${reviewer.slug}#pessoa` } : undefined,
      primaryImageOfPage: photos.length ? { '@type': 'ImageObject', url: photos[0], caption: p.image_alt || undefined, creditText: p.image_credit || undefined } : undefined },
    org(b), site(b), ...(reviewer ? [person(b, reviewer)] : []),
    crumbs(b, [['Início', '/'], topic ? [topic.label, `/temas/${p.topic}`] : [LISTS[p.line].title, p.line === 'saude' ? '/saude' : '/profissionais'], [p.title, blog.pathOf(p)]]),
  ]);
}
const descOf = (p) => p.seo_desc || blog.short(p.deck, blog.SEO_DESC) || SITE_DESC;
const cardUrl = (p) => `${blog.base()}/compartilhar/${p.id}.jpg?v=${shareCard.version(blog.cardOf(p))}`;
// A capa das listas e dos temas, no mesmo desenho, sem foto.
const listCard = (name) => (blog.TOPICS[name] ? { title: blog.TOPICS[name].label, kicker: 'Notícias da saúde' } : name === 'saude' || name === 'profissionais' ? { title: LISTS[name === 'saude' ? 'saude' : 'profissional'].title, kicker: 'Últimas notícias' } : null);
const listCardUrl = (name) => `${blog.base()}/compartilhar/${name}.jpg?v=${shareCard.version(listCard(name))}`;

// Mapa de notícias: só o que foi publicado nas últimas 48 horas (regra do Google; o mapa comum tem tudo).
const NEWS_WINDOW = 48 * 3600_000;
function newsSitemap(rows, now = Date.now()) {
  const items = rows.filter((p) => now - new Date(p.published_at) <= NEWS_WINDOW).slice(0, 1000).map((p) => `<url><loc>${esc(blog.base() + blog.pathOf(p))}</loc><news:news><news:publication><news:name>${NAME}</news:name><news:language>pt</news:language></news:publication><news:publication_date>${iso(p.published_at)}</news:publication_date><news:title>${esc(p.title)}</news:title></news:news></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n${items.join('\n')}\n</urlset>\n`;
}

// Search Console: aceita a etiqueta inteira que o Google mostra ou só o código.
const verification = (v) => { const m = String(v || '').match(/content=["']([^"']+)["']/); const code = (m ? m[1] : String(v || '')).trim(); return /^[\w-]{20,100}$/.test(code) ? code : ''; };
const favoritesUrl = () => `https://www.google.com/preferences/favorites?q=${encodeURIComponent(blog.host())}`;

module.exports = { NAME, OWNER, SITE_DESC, PAGES, LISTS, paged, homeLd, pageLd, articleLd, person, descOf, cardUrl, listCard, listCardUrl, newsSitemap, verification, favoritesUrl };
