// Blog pulso.news (blog.podcastpulso.com): a matéria de cada notícia aprovada em Social > Notícias.
// 1. O carrossel ficou pronto: `request` cria a matéria e o trabalho 'blog_materia' escreve (a IA lê a fonte de novo).
// 2. A equipe revisa no Studio (/blog/:id). O corpo é texto simples ("## subtítulo", "- item"), sempre escapado ao mostrar.
// 3. `tick` põe no ar quando o post saiu de verdade nas redes, ou na data própria da matéria (`publish_at`), se houver. Texto da IA nasce com `review` e só sai depois que alguém confere e salva.
// O endereço público é de `routes/blogPublic.js`; aqui não se monta página.
const db = require('../db/pool');
const config = require('../config');
const projects = require('./projects');
const jobs = require('./jobs');
const { esc } = require('./richText');
const search = require('./search');
const team = require('./blogTeam');

const LINES = { saude: 'Saúde', profissional: 'Profissionais' };
// Temas: lista fechada, uma página cada (/temas/…). A editoria é texto livre e muda a cada notícia; o tema junta o que é do mesmo assunto.
const TOPICS = {
  'ia-e-tecnologia': { label: 'IA e tecnologia', desc: 'Inteligência artificial, software e equipamentos na saúde: o que já se usa, o que mudou e o que os estudos mostram.' },
  'carreira-e-remuneracao': { label: 'Carreira e remuneração', desc: 'Salário, piso, carga horária, mercado de trabalho e carreira de quem trabalha na saúde no Brasil.' },
  'leis-e-regulacao': { label: 'Leis e regulação', desc: 'Decisões da Anvisa, da ANS, dos conselhos, do Congresso e da Justiça que mudam a saúde no Brasil.' },
  'sus-e-saude-publica': { label: 'SUS e saúde pública', desc: 'O que muda no SUS: acesso a exames e remédios, vacinação, programas e dados da saúde pública.' },
  'pesquisa-e-tratamentos': { label: 'Pesquisa e tratamentos', desc: 'Estudos, remédios, exames e técnicas novas, com o que foi medido e em quem.' },
  'negocios-da-saude': { label: 'Negócios da saúde', desc: 'Clínicas, hospitais, operadoras, indústria e startups: investimentos, contratos, impostos e gestão na saúde.' },
  'saude-mental': { label: 'Saúde mental', desc: 'Notícias de saúde mental de pacientes e de profissionais: burnout, depressão, atendimento e pesquisa.' },
};
const SEO_TITLE = 60; const SEO_DESC = 160; // o que o Google costuma mostrar inteiro
const PAGE = 12;
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Corta na palavra, para caber no limite sem partir nada.
const short = (s, n) => { const t = clean(s, 1000); return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '').replace(/[\s,;:.–-]+$/, '')}…`; };
const block = (s, n) => String(s ?? '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const lines = (s) => String(s || '').split('\n').map((l) => l.replace(/^\s*[-•]\s+/, '').trim()).filter(Boolean);
const httpUrl = (u) => { try { const x = new URL(String(u || '').trim()); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const fail = (msg) => Object.assign(new Error(msg), { expose: true });

// ---------------------------------------------------------------- endereço
const host = () => config.blogHost;
const base = () => (host() ? `${/(^|\.)(localhost|test)(:\d+)?$/.test(host()) ? 'http' : 'https'}://${host()}` : '');
const pathOf = (p) => `/${new Date(p.published_at || Date.now()).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 4)}/${p.slug}`;
const urlOf = (p) => (base() ? base() + pathOf(p) : '');
// O blog é de um projeto só: o que usa o módulo.
const project = () => projects.all().find((p) => projects.has(p, 'blog')) || null;

function slugify(title) {
  const s = search.norm(title).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length <= 80) return s || 'materia';
  return s.slice(0, 81).replace(/-[^-]*$/, '');
}
async function freeSlug(projectId, title, id = 0) {
  const s = slugify(title);
  const { rows } = await db.query('SELECT slug FROM blog_posts WHERE project_id = $1 AND id <> $2 AND (slug = $3 OR slug LIKE $4)', [projectId, id, s, `${s}-%`]);
  const used = new Set(rows.map((r) => r.slug));
  if (!used.has(s)) return s;
  let n = 2; while (used.has(`${s}-${n}`)) n += 1;
  return `${s}-${n}`;
}

// ---------------------------------------------------------------- texto
// Link no texto: [as palavras](https://…) ou [as palavras](/2026/outra-materia). Só http(s) e endereço do próprio blog.
const LINK = /\[([^[\]\n]{1,200})\]\((https?:\/\/[^\s()<>"]+|\/[a-z0-9][a-z0-9/-]*)\)/gi;
const plain = (t) => String(t || '').replace(LINK, '$1');
const links = (t) => [...String(t || '').matchAll(LINK)].map((m) => m[2]);
// O link para o próprio blog vira caminho (funciona na prévia e não muda se o domínio mudar); o resto precisa ser endereço de verdade.
const inner = (u) => (base() && (u === base() || u.startsWith(`${base()}/`)) ? u.slice(base().length) || '/' : u);
function richLine(line) {
  let out = ''; let at = 0;
  for (const m of line.matchAll(LINK)) {
    const href = m[2].startsWith('/') ? m[2] : inner(httpUrl(m[2]) || ''); const own = href.startsWith('/');
    out += esc(line.slice(at, m.index)) + (href ? `<a href="${esc(own ? base() + href : href)}"${own ? '' : ' rel="noopener"'}>${esc(m[1])}</a>` : esc(m[1])); at = m.index + m[0].length;
  }
  return out + esc(line.slice(at));
}
// Da IA, só vale o link que mandamos na lista; o resto vira texto.
const onlyLinks = (t, allowed) => String(t || '').replace(LINK, (all, label, url) => (allowed.has(url) ? all : label));
const words = (t) => (plain(t).match(/[\p{L}\p{N}]+/gu) || []).length;
const minutes = (p) => Math.max(1, Math.round(words(`${p.deck} ${p.body} ${p.practice}`) / 200));
function bodyHtml(text) {
  return block(text, 20_000).split(/\n{2,}/).filter(Boolean).flatMap((b) => {
    const out = []; let list = []; let para = [];
    const flush = () => {
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${richLine(l)}</li>`).join('')}</ul>`);
      if (para.length) out.push(`<p>${para.map(richLine).join('<br>')}</p>`);
      list = []; para = [];
    };
    for (const l of b.split('\n')) {
      if (/^#{1,3}\s+/.test(l)) { flush(); out.push(`<h2>${esc(l.replace(/^#+\s+/, ''))}</h2>`); }
      else if (/^\s*[-•]\s+/.test(l)) { if (para.length) flush(); list.push(l.replace(/^\s*[-•]\s+/, '')); }
      else { if (list.length) flush(); para.push(l); }
    }
    flush();
    return out;
  }).join('');
}

// ---------------------------------------------------------------- conferência do que a IA escreveu
// Números que aparecem no texto, com "45 mil" valendo 45000 também.
function numbers(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(\d[\d.,]*\d|\d)(\s*(milh|bilh|mil))?/gi)) {
    const n = Number(m[1].replace(/\.(?=\d{3}(?!\d))/g, '').replace(',', '.'));
    const unit = (m[3] || '').toLowerCase();
    const times = { mil: 1e3, milh: 1e6, bilh: 1e9 }[unit];
    if (Number.isFinite(n)) out.push({ raw: `${m[1]}${unit ? ` ${{ mil: 'mil', milh: 'milhões', bilh: 'bilhões' }[unit]}` : ''}`, forms: [times ? Math.round(n * times) : n] });
  }
  return out;
}
const RUN = 12; // palavras seguidas iguais às da fonte, fora de aspas
function checks(written, source) {
  const text = plain([written.title, written.deck, written.body, written.practice].join('\n'));
  const out = [];
  const known = new Set(numbers(source).flatMap((n) => n.forms));
  const odd = [...new Set(numbers(text).filter((n) => !n.forms.some((f) => known.has(f))).map((n) => n.raw))];
  if (odd.length) out.push(`Número que não achei na fonte: ${odd.slice(0, 4).join(', ')}.`);
  const seq = (t) => search.norm(t).match(/[a-z0-9]+/g) || [];
  const src = ` ${seq(source).join(' ')} `;
  const w = seq(text.replace(/["“][^"”]*["”]/g, ' | '));
  for (let i = 0; i + RUN <= w.length; i += 1) {
    const run = w.slice(i, i + RUN).join(' ');
    if (src.includes(` ${run} `)) { out.push(`Trecho igual ao da fonte: "${run}…". Reescreva com outras palavras.`); break; }
  }
  return out;
}

// ---------------------------------------------------------------- a IA escreve
const SYSTEM = `

Agora o texto é a matéria completa do blog, no estilo de uma boa newsletter: quem já viu o post vem aqui para entender a notícia inteira. Traga tudo o que a fonte dá e não coube no post: os números que faltaram, como foi feito, quem decidiu, prazos, diferenças entre regiões ou grupos, o que cada lado diz e o que a fonte ainda não responde. Escreva do zero, com as suas palavras: nunca copie frase da fonte. Frase de alguém só entre aspas, igual à da fonte e com o nome de quem disse.
Abra com o fato e com o que ele muda para quem sente a notícia. Uma das seções conta esse impacto no dia a dia, com o que a fonte dá: dinheiro, regra, tratamento, rotina ou carreira. Depois siga em seções com subtítulo que diz o que a seção conta (nada de "Introdução", "Contexto" ou "Conclusão"). Converse com o leitor sem perder a seriedade. Parágrafos de até três frases. Termine no último fato útil, sem resumo do que já foi dito.
O tamanho vem da fonte: se ela é curta, a matéria também é. Nunca repita uma ideia nem acrescente conhecimento seu para encher. Sem conselho médico: diga o que foi decidido, medido ou anunciado, e por quem.
Se o pedido trouxer "Páginas do Pulso para ligar", ligue até três, só onde o assunto do parágrafo é mesmo o da página: escreva [palavras do seu texto](endereço da lista), com as palavras que já estariam na frase. Nunca "clique aqui" ou "leia também", nunca no título ou no subtítulo, nunca um endereço fora da lista. Nenhuma combina? Não ligue nada.`;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['titulo', 'linha_fina', 'texto', 'pratica', 'titulo_google', 'descricao_google', 'tema', 'fonte_original'],
  properties: {
    titulo: { type: 'string', description: 'Título da matéria, até 90 caracteres, com o fato principal' },
    linha_fina: { type: 'string', description: 'Uma ou duas frases que completam o título sem repetir, até 220 caracteres' },
    texto: { type: 'string', description: 'De 500 a 900 palavras quando a fonte tem material para isso; menos se ela é curta. Parágrafos separados por linha em branco. De três a cinco seções, cada uma com subtítulo em linha própria começando com "## ". Lista com "- " só para comparar números ou passos.' },
    pratica: { type: 'array', items: { type: 'string' }, description: 'O que muda na prática para quem sente a notícia (paciente, profissional ou empresa da saúde): até 3 frases curtas, só o que segue do fato. Vazio se a fonte não permite dizer.' },
    titulo_google: { type: 'string', description: `O título para o resultado do Google e para a capa de compartilhamento: até ${SEO_TITLE} caracteres, o fato com as palavras que a pessoa digitaria na busca, no começo. Sem o nome do site, sem suspense.` },
    descricao_google: { type: 'string', description: `O que a pessoa encontra na matéria, em uma ou duas frases de 120 a ${SEO_DESC - 5} caracteres, com o dado principal. Não repita o título nem a linha fina.` },
    tema: { type: 'string', enum: Object.keys(TOPICS), description: 'O tema principal da matéria' },
    fonte_original: { type: 'string', description: 'Se a fonte só reproduz a apuração de outro veículo, estudo ou órgão, o nome de quem publicou primeiro (ex.: The Guardian). Vazio se ela mesma apurou.' },
  },
};

const get = async (id) => (await db.query('SELECT * FROM blog_posts WHERE id = $1', [id])).rows[0] || null;
const byNews = async (newsId) => (await db.query('SELECT * FROM blog_posts WHERE news_id = $1', [newsId])).rows[0] || null;

// Publicações do carrossel desta notícia (o post usa os slides, e os slides são do pedido de conteúdo).
const PUBS = (newsId) => `episode_publications p WHERE p.cover_ids && (SELECT coalesce(array_agg(c.id), '{}') FROM episode_covers c JOIN news_items ni ON ni.request_id = c.request_id WHERE ni.id = ${newsId})`;
const IS_OUT = `EXISTS (SELECT 1 FROM ${PUBS('b.news_id')} AND p.status IN ('publicado', 'parcial'))`;

// Pede a matéria de uma notícia. Já escrita, fica como está (refazer o carrossel não apaga o que a equipe editou); `force` reescreve.
async function request(item, { userId = null, force = false } = {}) {
  if (!projects.has(projects.get(item.project_id), 'blog')) return null;
  let post = await byNews(item.id);
  if (post && post.status !== 'rascunho') { if (force) throw fail('A matéria já foi para o blog. Edite o texto em vez de escrever de novo.'); return post; }
  if (post && !force && post.gen_status !== 'erro') return post;
  if (!post) {
    ({ rows: [post] } = await db.query(
      `INSERT INTO blog_posts (project_id, news_id, slug, title, kicker, line, source, source_url, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (news_id) DO UPDATE SET updated_at = now() RETURNING *`,
      [item.project_id, item.id, await freeSlug(item.project_id, item.title), clean(item.title, 140), clean(item.kicker, 40), item.line === 'profissional' ? 'profissional' : 'saude', clean(item.source, 120), httpUrl(item.url), userId]));
  }
  const { rowCount } = await db.query("UPDATE blog_posts SET gen_status = 'gerando', gen_error = NULL, updated_at = now() WHERE id = $1 AND status = 'rascunho'", [post.id]);
  if (!rowCount) throw fail('A matéria acabou de ir para o blog. Edite o texto em vez de escrever de novo.');
  await jobs.enqueue('blog_materia', { refId: post.id, payload: { userId }, createdBy: userId, maxAttempts: 2 });
  return get(post.id);
}

async function write(postId) {
  const post = await get(postId);
  if (!post || !post.news_id || post.status !== 'rascunho' || post.gen_status === 'pronto') return null; // já pronta: repetir o trabalho não troca o texto da equipe
  const news = require('./news');
  const item = await news.get(post.news_id);
  const page = await news.articlePage(item.url);
  const pages = await linkable(post.project_id, post.id, { posts: 25, episodes: 25 });
  const w = await news.aiJson({
    system: news.WRITE_SYSTEM + SYSTEM, schema: SCHEMA, feature: 'blog_materia',
    prompt: `Notícia aprovada para o blog do pulso.news.
Título: ${item.title}
Veículo: ${item.source}
Resumo da busca: ${item.summary || '(sem resumo)'}
Público: ${post.line === 'profissional' ? 'quem trabalha na saúde ou tem uma clínica' : 'pacientes, profissionais e empresas da saúde no Brasil'}
Quem sente esta notícia: ${news.affectsText(item) || '(não informado)'}
Impacto: ${item.why || '(não informado)'}

${page.text ? `Texto da fonte (pode estar incompleto):\n"""\n${page.text}\n"""` : 'Não foi possível abrir a fonte: use só o título e o resumo, escreva um texto curto e não acrescente nenhum dado.'}${pages.length ? `\n\nPáginas do Pulso para ligar:\n${pages.map((p) => `- ${p.url} : ${p.title}${p.kind === 'episodio' ? ' (episódio do podcast)' : ''}`).join('\n')}` : ''}`,
  });
  const allowed = new Set(pages.map((p) => p.url));
  const next = { title: clean(plain(w.titulo), 140), deck: clean(plain(w.linha_fina), 300), body: block(onlyLinks(w.texto, allowed), 12_000), seoTitle: clean(plain(w.titulo_google), 200), seoDesc: short(plain(w.descricao_google), SEO_DESC), topic: TOPICS[w.tema] ? w.tema : null, practice: (w.pratica || []).map((l) => clean(plain(l), 240)).filter(Boolean).slice(0, 3).join('\n') };
  if (!next.title || !next.deck || words(next.body) < 40) throw new Error('A IA devolveu a matéria incompleta. Escreva de novo.');
  const review = checks(next, [item.title, item.summary, item.source, page.text].filter(Boolean).join('\n'));
  review.unshift('A IA escreveu este texto e ninguém da equipe conferiu ainda.'); // decisão do dono (2026-12-22): nada vai ao ar sem uma pessoa ler
  if (next.seoTitle.length > SEO_TITLE) next.seoTitle = ''; // cortado no meio seria pior que o título inteiro
  const first = clean(w.fonte_original, 80);
  if (first && search.norm(first) !== search.norm(item.source)) review.push(`${item.source} parece reproduzir ${first}. Se for isso, troque a fonte e o link pelos originais.`);
  if (!page.text) review.push('Não consegui abrir a página da fonte: o texto saiu só do resumo.');
  if (words(page.text) >= 400 && words(next.body) < 350) review.push(`O texto saiu curto para uma matéria completa: ${words(next.body)} palavras. A fonte tem mais.`);
  const { rows: [out] } = await db.query(
    `UPDATE blog_posts b SET title = $2, deck = $3, body = $4, practice = $5, slug = $6, seo_title = $8, seo_desc = $9, topic = coalesce($10, topic), gen_status = 'pronto', gen_error = NULL, updated_by = NULL, updated_at = now(),
            review = CASE WHEN ${IS_OUT} THEN concat_ws(' ', 'O post já saiu nas redes.', $7::text) ELSE $7::text END
      WHERE b.id = $1 AND b.status = 'rascunho' AND b.gen_status IN ('gerando', 'erro') RETURNING *`,
    [post.id, next.title, next.deck, next.body, next.practice, await freeSlug(post.project_id, next.title, post.id), review.join(' '), next.seoTitle || null, next.seoDesc || null, next.topic]);
  return out || null;
}
jobs.register('blog_materia', async (job) => write(job.ref_id), {
  onError: async (job, err) => db.query("UPDATE blog_posts SET gen_status = 'erro', gen_error = $2, updated_at = now() WHERE id = $1",
    [job.ref_id, require('./news').say(err, 'A matéria não foi escrita. Tente de novo.')]),
});

// ---------------------------------------------------------------- a equipe
async function create({ projectId, title, line = 'saude', userId = null }) {
  const t = clean(title, 140);
  if (!t) throw fail('Escreva o título da matéria.');
  return (await db.query('INSERT INTO blog_posts (project_id, slug, title, line, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5) RETURNING *',
    [projectId, await freeSlug(projectId, t), t, LINES[line] ? line : 'saude', userId])).rows[0];
}

// Salvar vale como conferência: limpa o `review`. Depois de publicada, o endereço não muda e a página diz quando foi atualizada.
async function save(post, f, userId) {
  if (post.gen_status === 'gerando') throw fail('A matéria está sendo escrita. Espere terminar para editar.');
  const v = {
    title: clean(f.title, 140), deck: clean(f.deck, 300), body: block(f.body, 12_000), practice: lines(f.practice).slice(0, 5).map((l) => l.slice(0, 240)).join('\n'),
    kicker: clean(f.kicker, 40), line: LINES[f.line] ? f.line : post.line,
    source: f.source === undefined ? post.source : clean(f.source, 120) || null, source_url: post.source_url,
    // campo que não veio (chamada antiga, outra tela) fica como está
    seo_title: f.seo_title === undefined ? post.seo_title : clean(f.seo_title, SEO_TITLE) || null, seo_desc: f.seo_desc === undefined ? post.seo_desc : clean(f.seo_desc, SEO_DESC) || null,
    topic: f.topic === undefined ? post.topic : TOPICS[f.topic] ? f.topic : null, author: f.author === undefined ? post.author : team.get(f.author) ? f.author : null,
    reviewer: f.reviewer === undefined ? post.reviewer : team.get(f.reviewer) ? f.reviewer : null,
  };
  if (!v.title) throw fail('Escreva o título da matéria.');
  if (f.source_url !== undefined) {
    v.source_url = f.source_url ? httpUrl(f.source_url) : null;
    if (f.source_url && !v.source_url) throw fail('Link da fonte inválido. Cole o endereço completo, como https://…');
  }
  if (post.status === 'no_ar' && (!v.deck || !v.body)) throw fail('A matéria está no ar: a linha fina e o texto não podem ficar vazios.');
  const changed = ['title', 'deck', 'body', 'practice'].some((k) => v[k] !== post[k]);
  const live = post.status === 'no_ar';
  const { rows: [out] } = await db.query(
    `UPDATE blog_posts SET title=$2, deck=$3, body=$4, practice=$5, kicker=$6, line=$7, source=$8, source_url=$9, slug=$10, updated_by=$11, updated_at=now(), review=NULL, seo_title=$15, seo_desc=$16, topic=$17, author=$18, reviewer=$19,
            corrected_at = CASE WHEN $12 THEN now() ELSE corrected_at END, correction_note = CASE WHEN $12 THEN $13 ELSE correction_note END,
            gen_status = CASE WHEN gen_status = 'erro' THEN 'pronto' ELSE gen_status END, gen_error = NULL
      WHERE id=$1 AND status=$14 AND gen_status IS DISTINCT FROM 'gerando' RETURNING *`,
    [post.id, v.title, v.deck, v.body, v.practice, v.kicker, v.line, v.source, v.source_url, post.published_at ? post.slug : await freeSlug(post.project_id, v.title, post.id), userId,
      live && changed, clean(f.note, 240) || null, post.status, v.seo_title, v.seo_desc, v.topic, v.author, v.reviewer]);
  if (!out) throw fail('A situação da matéria mudou enquanto você editava. Confira e salve de novo.');
  return out;
}

// Quando entra no ar: 'post' (junto com o post do Instagram), 'data' (hora própria, `at`) ou 'nao' (só o post sai; na escrita à mão, sem data).
async function setWhen(post, mode, at = null) {
  if (!['post', 'data', 'nao'].includes(mode)) throw fail('Escolha quando a matéria entra no ar.');
  if (mode === 'data' && !(at instanceof Date && Number.isFinite(at.getTime()))) throw fail('Escolha o dia e a hora da matéria.');
  if (mode === 'data' && at <= new Date()) throw fail('Essa hora já passou. Escolha uma hora à frente ou publique agora.');
  if (mode === 'data' && (!post.deck || !post.body) && post.gen_status !== 'gerando') throw fail('Faltam a linha fina e o texto. Complete e salve antes de marcar a data.');
  const { rowCount } = await db.query("UPDATE blog_posts SET on_blog = $2, publish_at = $3, updated_at = now() WHERE id = $1 AND status = 'rascunho'", [post.id, mode !== 'nao' || !post.news_id, mode === 'data' ? at : null]);
  if (!rowCount) throw fail('Só dá para marcar a data de um rascunho.');
}
// asset: foto de banco ou de IA (image_assets). O arquivo dela é compartilhado (post e matéria) e guardado como prova de uso: não se apaga aqui.
async function setPhoto(post, { key = null, credit = null, alt = null, assetId = null }) {
  await db.query('UPDATE blog_posts SET image_key = $2, image_credit = $3, image_alt = $4, image_asset_id = $5, updated_at = now() WHERE id = $1', [post.id, key, clean(credit, 160) || null, clean(alt, 200) || null, assetId]);
  if (post.image_key && post.image_key !== key && !post.image_asset_id) await require('./b2').deleteObject(post.image_key).catch(() => {});
}
const setAsset = (post, asset, alt = null) => setPhoto(post, { key: asset.storage_key, credit: require('./imageAssets').creditOf(asset), alt, assetId: asset.id });
// Licença e página da foto, para o crédito virar link na matéria (a CC BY pede os dois).
const photoLinks = async (post) => (post.image_asset_id ? (await db.query('SELECT source_url, license_url FROM image_assets WHERE id = $1', [post.image_asset_id])).rows[0] || null : null);

async function publish(post, userId) {
  if (!host()) throw fail('O endereço do blog ainda não está ligado.');
  if (post.gen_status === 'gerando') throw fail('A matéria está sendo escrita. Espere terminar.');
  if (!post.deck || !post.body) throw fail('Faltam a linha fina e o texto. Complete antes de publicar.');
  if (post.review) throw fail('Leia a matéria e salve como conferida antes de publicar.');
  const { rows: [out] } = await db.query("UPDATE blog_posts SET status = 'no_ar', on_blog = true, publish_at = NULL, published_at = coalesce(published_at, now()), updated_by = $2, updated_at = now() WHERE id = $1 AND gen_status IS DISTINCT FROM 'gerando' RETURNING *", [post.id, userId]);
  if (!out) throw fail('A matéria está sendo escrita. Espere terminar.');
  return out;
}
const takeDown = (post, userId) => db.query("UPDATE blog_posts SET status = 'fora', updated_by = $2, updated_at = now() WHERE id = $1 AND status = 'no_ar'", [post.id, userId]);

// Rotina do worker: o post saiu nas redes (ou chegou a data própria), a matéria entra no blog. Rodar de novo não muda nada.
async function tick() {
  if (!host()) return []; // sem endereço público, nada está "no ar"
  const { rows } = await db.query(
    `UPDATE blog_posts b SET status = 'no_ar', publish_at = NULL, published_at = now(), updated_at = now()
      WHERE b.status = 'rascunho' AND b.on_blog AND coalesce(b.gen_status, 'pronto') = 'pronto' AND b.review IS NULL AND b.deck <> '' AND b.body <> ''
        AND EXISTS (SELECT 1 FROM projects pr WHERE pr.id = b.project_id AND (pr.modules->>'blog')::boolean)
        AND CASE WHEN b.publish_at IS NOT NULL THEN b.publish_at <= now() ELSE b.news_id IS NOT NULL AND ${IS_OUT} END RETURNING b.id`);
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------- situação (o que a equipe lê)
const pubState = (newsId) => `(SELECT json_build_object('id', p.id, 'status', p.status, 'at', coalesce(p.scheduled_at, CASE WHEN p.status IN ('publicado', 'parcial', 'enviando') THEN p.created_at END)) FROM ${PUBS(newsId)} ORDER BY (p.status IN ('publicado', 'parcial')) DESC, p.id DESC LIMIT 1) AS pub`;
function situation(p) {
  if (p.status === 'no_ar') return { key: 'no_ar', label: 'No ar', cls: 'b-st-publicado', at: p.published_at };
  if (p.status === 'fora') return { key: 'fora', label: 'Fora do ar', cls: 'b-gray' };
  if (p.gen_status === 'gerando') return { key: 'gerando', label: 'Escrevendo', cls: 'b-amber' };
  if (p.gen_status === 'erro') return { key: 'erro', label: 'Não foi escrita', cls: 'b-red' };
  if (p.review) return { key: 'conferir', label: 'Conferir', cls: 'b-amber', at: p.publish_at };
  if (!p.on_blog) return { key: 'so_redes', label: 'Só nas redes', cls: 'b-gray' };
  if (p.publish_at) return { key: 'agendada', label: 'Agendada', cls: 'b-st-agendado', at: p.publish_at };
  if (p.pub?.status === 'agendado') return { key: 'agendada', label: 'Agendada', cls: 'b-st-agendado', at: p.pub.at };
  if (p.pub?.status === 'revisao') return { key: 'revisao', label: 'Post em revisão', cls: 'b-amber' };
  return { key: 'rascunho', label: 'Rascunho', cls: 'b-gray' };
}

// As datas de uma notícia, cada uma com o nome do que é: a notícia na fonte, o post nas redes e a matéria no blog.
const part = (at, opts) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...opts });
function when(at, dayOnly) {
  if (!at) return {};
  const year = part(at, { year: 'numeric' }); const plain = (s) => s.replace(/\./g, '').replace(/ de /g, ' ');
  return { at, day: `${plain(part(at, { weekday: 'short' }))}, ${plain(part(at, { day: 'numeric', month: 'short' }))}${year === part(Date.now(), { year: 'numeric' }) ? '' : ` ${year}`}`, time: dayOnly ? '' : part(at, { hour: '2-digit', minute: '2-digit' }) };
}
const POST_STATE = { publicado: ['Publicado', 'ok'], parcial: ['Publicado', 'ok'], enviando: ['Enviando', 'wait'], agendado: ['Agendado', 'soon'], revisao: ['Em revisão', 'wait'], erro: ['Não saiu', 'bad'] };
const BLOG_TONE = { no_ar: 'ok', agendada: 'soon', gerando: 'wait', conferir: 'wait', revisao: 'wait', erro: 'bad' };
function dates(p) {
  const out = []; const pub = POST_STATE[p.pub?.status] ? p.pub : null;
  if (p.news_id) {
    out.push({ key: 'noticia', label: 'Notícia', where: `Saiu em ${p.source}`, ...when(p.news_at, true), empty: 'Data não informada' });
    const [state, tone] = pub ? POST_STATE[pub.status] : ['A agendar', 'none'];
    out.push({ key: 'post', label: 'Post', where: 'Nas redes sociais', ...when(pub?.at), empty: 'Sem data', state, tone });
  }
  if (p.id) {
    const sit = situation(p); const withPost = p.news_id && p.on_blog && !p.publish_at && p.status === 'rascunho';
    const at = p.status === 'fora' ? null : p.published_at || p.publish_at || (withPost ? pub?.at : null);
    out.push({ key: 'materia', label: 'Matéria', where: withPost ? 'No blog, junto com o post' : 'No blog', ...when(at), empty: p.news_id && !p.on_blog ? 'Não vai ao blog' : 'Sem data', state: sit.label, tone: BLOG_TONE[sit.key] || 'none' });
  }
  return out;
}
async function datesByNews(newsIds) {
  if (!newsIds.length) return new Map();
  const { rows } = await db.query(`SELECT b.*, n.id AS news_id, n.source, n.published_at AS news_at, ${pubState('n.id')} FROM news_items n LEFT JOIN blog_posts b ON b.news_id = n.id WHERE n.id = ANY($1::int[])`, [newsIds]);
  return new Map(rows.map((r) => [r.news_id, dates(r)]));
}

const full = async (id) => (await db.query(`SELECT b.*, n.request_id, n.gen_status AS news_gen, to_char(n.day, 'YYYY-MM-DD') AS news_day, n.published_at AS news_at, ${pubState('b.news_id')} FROM blog_posts b LEFT JOIN news_items n ON n.id = b.news_id WHERE b.id = $1`, [id])).rows[0] || null;

async function list(projectIds, { q = '', page = 1, size = 50 } = {}) {
  const m = q ? search.match(['b.title', 'b.deck'], q, 1) : { sql: 'true', params: [] };
  const { rows } = await db.query(`SELECT b.*, n.published_at AS news_at, ${pubState('b.news_id')} FROM blog_posts b LEFT JOIN news_items n ON n.id = b.news_id WHERE b.project_id = ANY($1::int[]) AND ${m.sql} ORDER BY coalesce(b.published_at, b.created_at) DESC, b.id DESC LIMIT ${size + 1} OFFSET ${(page - 1) * size}`, [projectIds, ...m.params]);
  return { rows: rows.slice(0, size), hasNext: rows.length > size };
}

// ---------------------------------------------------------------- o que o público lê (só o que está no ar)
async function published(projectId, { line = '', topic = '', person = '', q = '', page = 1, size = PAGE, except = 0 } = {}) {
  const params = [projectId, except]; let where = "b.project_id = $1 AND b.id <> $2 AND b.status = 'no_ar'";
  if (LINES[line]) { params.push(line); where += ` AND b.line = $${params.length}`; }
  if (topic) { params.push(topic); where += ` AND b.topic = $${params.length}`; }
  if (person) { params.push(person); where += ` AND $${params.length} IN (b.author, b.reviewer)`; }
  if (q) { const m = search.match(['b.title', 'b.deck', 'b.body', 'b.kicker'], q, params.length); params.push(...m.params); where += ` AND ${m.sql}`; }
  const { rows } = await db.query(`SELECT b.* FROM blog_posts b WHERE ${where} ORDER BY b.published_at DESC, b.id DESC LIMIT ${size + 1} OFFSET ${(page - 1) * size}`, params);
  return { rows: rows.slice(0, size), hasNext: rows.length > size };
}
// "Leia também": primeiro o mesmo tema, depois as palavras do título em comum, depois a mesma lista; empate, a mais nova.
const STOP = new Set('para com que por uma dos das nos nas mais como sobre entre pode sem ate apos ser sao tem ter foi vai seu sua saude brasil'.split(' '));
const keys = (p) => new Set((search.norm(`${p.title} ${p.kicker}`).match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)));
async function related(post, size = 3) {
  const { rows } = await db.query("SELECT * FROM blog_posts WHERE project_id = $1 AND id <> $2 AND status = 'no_ar' ORDER BY (topic IS NOT DISTINCT FROM $3 AND $3 IS NOT NULL) DESC, published_at DESC, id DESC LIMIT 200", [post.project_id, post.id, post.topic]);
  const mine = keys(post);
  const score = (p) => (post.topic && p.topic === post.topic ? 3 : 0) + [...keys(p)].filter((w) => mine.has(w)).length * 2 + (p.line === post.line ? 1 : 0);
  return rows.map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s || new Date(b.p.published_at) - new Date(a.p.published_at)).slice(0, size).map((x) => x.p);
}
// Temas que têm matéria no ar, com a data da mais nova: página vazia não entra em menu nem no mapa do site.
const topics = async (projectId) => (await db.query("SELECT topic, count(*)::int AS n, max(published_at) AS last FROM blog_posts WHERE project_id = $1 AND status = 'no_ar' AND topic IS NOT NULL GROUP BY topic", [projectId])).rows
  .filter((r) => TOPICS[r.topic]).map((r) => ({ slug: r.topic, ...TOPICS[r.topic], n: r.n, last: r.last })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
// O que dá para ligar no texto: matérias no ar e episódios publicados.
async function linkable(projectId, except = 0, { posts = 100, episodes = 60 } = {}) {
  const live = (await published(projectId, { size: posts, except })).rows.map((p) => ({ kind: 'materia', url: pathOf(p), title: p.title }));
  const { rows } = await db.query("SELECT e.number, e.title, e.youtube_url, g.name AS guest, g.topic FROM episodes e LEFT JOIN guests g ON g.id = e.guest_id WHERE e.project_id = $1 AND e.status = 'publicado' AND e.number IS NOT NULL AND e.youtube_url ~ '^https://' ORDER BY e.number DESC LIMIT $2", [projectId, episodes]);
  return [...live, ...rows.map((e) => ({ kind: 'episodio', url: String(e.youtube_url).replace(/[?&]si=[^&]*/, ''), title: [e.title, e.guest && !e.title.includes(e.guest) ? `com ${e.guest}` : '', e.topic].filter(Boolean).join(', ') }))].filter((x) => links(`[a](${x.url})`).length);
}
// A capa de compartilhamento da matéria (services/shareCard.js): o título curto, que cabe grande.
const cardOf = (p) => ({ title: p.seo_title || p.title, kicker: TOPICS[p.topic]?.label || p.kicker || LINES[p.line], key: p.image_key || null });
const publicPost = async (projectId, slug) => (await db.query("SELECT b.*, n.published_at AS news_at FROM blog_posts b LEFT JOIN news_items n ON n.id = b.news_id WHERE b.project_id = $1 AND b.slug = $2 AND b.status = 'no_ar'", [projectId, slug])).rows[0] || null;

module.exports = { LINES, TOPICS, SEO_TITLE, SEO_DESC, PAGE, short, plain, links, related, topics, linkable, cardOf, host, base, pathOf, urlOf, project, httpUrl, slugify, bodyHtml, words, minutes, lines, richLine, checks, get, byNews, full, request, write, create, save, setWhen, setPhoto, setAsset, photoLinks, publish, takeDown, tick, situation, dates, datesByNews, list, published, publicPost };
