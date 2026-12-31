// Foto para a matéria do blog e para as peças das redes quando não há uma: buscada em banco com licença (com o crédito) ou gerada por IA.
//  - Busca: Wikimedia Commons e Openverse, sem chave. Só entra licença que permite uso comercial e mudança: CC0, domínio público e CC BY.
//    CC BY-SA vale no blog (a foto aparece inteira, com crédito e link) e não nas redes: com texto por cima, a peça herdaria a licença.
//    ND (não permite recorte) e NC (não permite uso comercial) nunca entram.
//  - IA: função "imagem" (services/ai.js). O crédito "gerada por IA" é fixo: ninguém tira pela tela.
// O navegador recebe cada resultado assinado (token) e devolve o token: o servidor nunca baixa endereço nem aceita licença que a tela inventou.
const crypto = require('crypto');
const config = require('../config');
const db = require('../db/pool');
const b2 = require('./b2');
const ai = require('./ai');

const AI_PER_DAY = 40; // por projeto
const clean = (s, n) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim().slice(0, n);
const https = (u) => { try { const x = new URL(String(u || '').replace(/^\/\//, 'https://')); if (x.protocol === 'http:') x.protocol = 'https:'; return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
const fail = (m, status = 400) => Object.assign(new Error(m), { expose: true, status });

// ---------------------------------------------------------------- licenças
// "cc-by-3.0-br", "by", "CC0", "pd-usgov" -> { license, label } ou null (não entra).
function licenseOf(code, version = '') {
  const c = String(code || '').toLowerCase().trim();
  if (/(^|-)n[cd](-|$)/.test(c)) return null;
  if (/^(cc0|cc-zero|cc0-1\.0)/.test(c)) return { license: 'cc0', label: 'CC0' };
  if (/^(pdm|pd|public domain)/.test(c)) return { license: 'pdm', label: 'domínio público' };
  const m = c.match(/^(?:cc-)?(by-sa|by)(?:-(\d\.\d))?(?:-([a-z]{2}))?$/);
  if (!m) return null;
  const v = m[2] || (/^\d\.\d$/.test(version) ? version : '');
  return { license: m[1], label: `CC ${m[1].toUpperCase()}${v ? ` ${v}` : ''}${m[3] ? ` ${m[3].toUpperCase()}` : ''}` };
}
const SOCIAL_OK = new Set(['cc0', 'pdm', 'by']); // peça com texto por cima da foto
const okFor = (license, where) => (where === 'social' ? SOCIAL_OK.has(license) : SOCIAL_OK.has(license) || license === 'by-sa');

// O crédito que vai na peça. `prefix`: "Foto: " na matéria; na capa da notícia a linha da fonte já escreve o "Foto:".
function creditOf(a, { prefix = true } = {}) {
  if (a.kind === 'ia') return `${a.style === 'foto' ? 'Imagem gerada' : 'Ilustração gerada'} por IA`;
  const who = [clean(a.author, 80).replace(/^(photographer|photo(graph)?( by)?|courtesy( of)?|author|creator)\b\s*:?\s*/i, '').slice(0, 60) || 'autor não informado', a.source].filter(Boolean).join(' / ');
  return `${prefix ? 'Foto: ' : ''}${who}, ${a.license_label}`;
}

// ---------------------------------------------------------------- busca
const UA = { 'user-agent': 'PulsoGestaoBot/1.0 (+busca de imagens com licença)', accept: 'application/json' };
const wait = (ms) => new Promise((r) => { setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : ms); });
async function getJson(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function commons(q) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [k, v] of Object.entries({ action: 'query', format: 'json', formatversion: 2, generator: 'search', gsrsearch: `${q} filemime:image/jpeg haslicense:unrestricted|attribution|attribution-same-license`, gsrnamespace: 6, gsrlimit: 40, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: 500 })) u.searchParams.set(k, v);
  let j;
  for (let n = 1; ; n += 1) { // a busca do Commons responde 200 com "ocupado" com frequência: espera um pouco e repete
    j = await getJson(u); // eslint-disable-line no-await-in-loop
    if (!j.error) break;
    if (n === 6) throw new Error(j.error.code);
    await wait(500 * n); // eslint-disable-line no-await-in-loop
  }
  return (j.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => {
    const i = p.imageinfo?.[0]; const m = i?.extmetadata || {}; const lic = licenseOf(m.License?.value);
    if (!i || !lic || i.mime !== 'image/jpeg' || clean(m.Restrictions?.value, 40)) return null; // com restrição (marca, pessoa): fora
    const thumb = https(i.thumburl)?.split('?')[0];
    return { id: `c${p.pageid}`, title: clean(m.ObjectName?.value || p.title.replace(/^File:|\.\w+$/g, ''), 140), author: clean(m.Artist?.value, 80), source: 'Wikimedia Commons', page: https(i.descriptionurl), licenseUrl: https(m.LicenseUrl?.value),
      ...lic, w: i.width, h: i.height, thumb, url: i.width > 1920 && thumb?.includes('/500px-') ? thumb.replace('/500px-', '/1920px-') : https(i.url)?.split('?')[0] };
  }).filter(Boolean);
}

const SOURCES = { flickr: 'Flickr', wikimedia: 'Wikimedia Commons', stocksnap: 'StockSnap', rawpixel: 'Rawpixel', nappy: 'Nappy', museumsvictoria: 'Museums Victoria', smithsonian: 'Smithsonian' };
async function openverse(q) { // sem cadastro são só 10 buscas por dia: complementa o Commons quando dá
  const u = new URL('https://api.openverse.org/v1/images/');
  for (const [k, v] of Object.entries({ q, license: 'by,cc0,pdm', page_size: 20, mature: 'false', extension: 'jpg,png' })) u.searchParams.set(k, v);
  const j = await getJson(u);
  return (j.results || []).map((r) => {
    const lic = licenseOf(r.license, r.license_version);
    if (!lic || r.mature) return null;
    return { id: `o${r.id}`, title: clean(r.title, 140), author: clean(r.creator, 80), source: SOURCES[r.source] || clean(r.source, 40), page: https(r.foreign_landing_url), licenseUrl: https(r.license_url), ...lic, w: r.width, h: r.height, thumb: https(r.thumbnail), url: https(r.url), copy: r.thumbnail ? https(`${r.thumbnail}?full_size=true&compressed=false`) : null }; // copy: o Flickr recusa o download direto; o Openverse guarda a mesma foto
  }).filter(Boolean);
}

const cache = new Map(); // termo -> { until, list }: repetir a busca não gasta a cota
async function search(q, { where = 'blog' } = {}) {
  const term = clean(q, 100);
  if (term.length < 2) throw fail('Escreva o que procurar.');
  const key = term.toLocaleLowerCase('pt-BR');
  let hit = cache.get(key);
  if (!hit || hit.until < Date.now()) {
    // o Commons demora quando está ocupado: se o Openverse já trouxe bastante, a pessoa não espera mais que 3 s por ele
    const slow = commons(term); slow.catch(() => {});
    const extra = openverse(term);
    const quick = extra.then((l) => l.length, () => 0);
    const first = quick.then((n) => (n < 8 ? slow : Promise.race([slow, new Promise((_, no) => { setTimeout(() => no(new Error('demorou')), 3000).unref(); })])));
    const out = await Promise.allSettled([first, extra]);
    for (const [i, r] of out.entries()) if (r.status === 'rejected') console.warn(`[imagens] ${['Commons', 'Openverse'][i]}: ${r.reason?.message}`);
    if (out.every((r) => r.status === 'rejected')) throw fail('Os bancos de imagem não responderam agora. Tente de novo em instantes.', 502);
    const seen = new Set();
    const list = out.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((r) => {
      const k = decodeURIComponent(String(r.url || '')).split('/').pop().replace(/^\d+px-/, '').toLowerCase(); // a mesma foto vem dos dois bancos
      if (!r.url || !r.thumb || !r.page || !r.author && r.license.startsWith('by') || Math.min(r.w, r.h) < 600 || Math.max(r.w, r.h) < 1000 || seen.has(k)) return false;
      seen.add(k); return true;
    });
    hit = { list, until: Date.now() + (out.every((r) => r.status === 'fulfilled') ? 24 * 3600_000 : 5 * 60_000) };
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(key, hit);
  }
  return hit.list.filter((r) => okFor(r.license, where) && (where !== 'blog' || r.w >= 1200)) // o Google pede 1200 px de largura
   .slice(0, 24).map((r) => ({ token: sign(r), title: r.title, credit: creditOf({ ...r, kind: 'banco', license_label: r.label }), license: r.label, licenseUrl: r.licenseUrl, page: r.page, w: r.w, h: r.h }));
}

const mac = (s) => crypto.createHmac('sha256', String(config.sessionSecret)).update(`imagem:${s}`).digest('base64url').slice(0, 32);
const sign = (r) => { const p = Buffer.from(JSON.stringify(r)).toString('base64url'); return `${p}.${mac(p)}`; };
function verify(token) {
  const [p, m] = String(token || '').split('.');
  if (!p || !m || m.length !== 32 || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(mac(p)))) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return null; }
}
const bytes = (url, maxBytes) => require('./linkPreview').fetchBytes(url, { accept: '*/*', maxBytes }); // o Openverse responde 406 para "image/*"
// A miniatura passa pelo servidor: a CSP só aceita imagem do próprio painel, e quem busca não expõe o endereço dela aos bancos.
async function thumb(token) {
  const r = verify(token); if (!r) return null;
  const res = await bytes(r.thumb, 3 * 1024 * 1024).catch(() => null);
  const type = String(res?.headers?.['content-type'] || '').split(';')[0];
  return res && res.status < 400 && /^image\/(jpeg|png|webp)$/.test(type) ? { type, body: res.body } : null;
}

// ---------------------------------------------------------------- guardar
async function store(raw, { projectId, userId, ...f }) {
  const previews = require('./previews');
  let img; try { img = await previews.upright(raw, 2400, previews.jpegOrientation(raw)); } catch { throw fail('A imagem veio em um formato que não abre aqui. Escolha outra.'); }
  const key = await b2.keyFor('imagens', String(projectId), `${f.kind}-${crypto.randomBytes(8).toString('hex')}.jpg`);
  await b2.putObject(key, await img.encode('jpeg', 92), 'image/jpeg');
  const row = { project_id: projectId, storage_key: key, width: img.width, height: img.height, created_by: userId, ...f };
  const cols = Object.keys(row);
  return (await db.query(`INSERT INTO image_assets (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, Object.values(row))).rows[0];
}
async function fromBank(token, { projectId, userId = null, where = 'blog' }) {
  const r = verify(token);
  if (!r || !okFor(r.license, where)) throw fail('Esta foto não vale mais. Busque de novo.');
  const { rows: [same] } = await db.query("SELECT * FROM image_assets WHERE project_id = $1 AND kind = 'banco' AND source_url = $2 ORDER BY id DESC LIMIT 1", [projectId, r.page]);
  if (same) return same;
  let res = null;
  for (const u of [r.url, r.copy].filter(Boolean)) {
    res = await bytes(u, 30 * 1024 * 1024).catch(() => null); // eslint-disable-line no-await-in-loop
    if (res && res.status < 400 && res.body?.length && !res.truncated) break;
    res = null;
  }
  if (!res) throw fail('O banco não entregou esta foto agora. Tente de novo ou escolha outra.', 502);
  return store(res.body, { projectId, userId, kind: 'banco', title: r.title || null, author: r.author || null, source: r.source, source_url: r.page, license: r.license, license_label: r.label, license_url: r.licenseUrl });
}
const get = async (id) => (await db.query('SELECT * FROM image_assets WHERE id = $1', [id])).rows[0] || null;
async function buffer(asset) {
  const obj = await b2.getObject(asset.storage_key);
  if (!obj) throw fail('A imagem não está no armazenamento.', 404);
  return Buffer.from(await obj.arrayBuffer());
}

// ---------------------------------------------------------------- IA
const STYLES = {
  ilustracao: 'Editorial illustration for a health news site: flat shapes with subtle grain, few elements, generous empty space, muted palette (deep black, warm bone, deep plum) with one small electric lime accent. Clearly an illustration, not a photograph.',
  foto: 'Realistic editorial photograph, natural light, shallow depth of field, real textures, no staging. People only from behind, hands or out of focus: no recognizable face.',
};
const RULES = 'Rules: no text, letters, numbers, logos, brands, flags or watermarks anywhere. No real or recognizable person. No graphic wounds, surgery or suffering. Do not depict the scene as a document of a real event. Keep the main subject near the center and the lower third simple, because a headline may cover it.';
const ASPECTS = { blog: '3:2', social: '4:5' };
const promptOf = (scene, style) => `${STYLES[style] || STYLES.ilustracao}\n\nScene (may be written in Portuguese): ${clean(scene, 600)}\n\n${RULES}`;

const SUGGEST = {
  type: 'object', additionalProperties: false, required: ['buscas', 'cena', 'descricao'],
  properties: { buscas: { type: 'array', items: { type: 'string' } }, cena: { type: 'string' }, descricao: { type: 'string' } },
};
// Do que a peça trata -> termos para o banco e a cena para a IA. Sem IA, o título serve de busca e de cena.
async function suggest({ title, text = '' }) {
  const plain = { searches: [clean(title, 80)].filter(Boolean), scene: clean(title, 300), alt: '' };
  if (!await ai.ready('imagem_pedido')) return plain;
  try {
    const { data } = await ai.generateJson({ feature: 'imagem_pedido', schema: SUGGEST, temperature: 0.4, attempts: 2, timeoutMs: 30_000, parts: [{ text: `Escolha a imagem que acompanha esta publicação de saúde.

Título: ${clean(title, 200)}
Texto: ${clean(text, 1800) || '(sem texto)'}

Devolva:
- buscas: 3 buscas EM INGLÊS para um banco de fotos livres, de 1 a 3 palavras cada, da mais específica para a mais ampla. Procure objetos, lugares e gestos que existem em foto ("blood pressure monitor", "vaccine vial", "hospital corridor"), nunca conceitos ("prevention", "public health").
- cena: em português, uma frase com UMA cena concreta para ilustrar a publicação: o objeto ou a situação, onde está e o enquadramento. Sem texto na imagem, sem pessoa real, sem rosto reconhecível, sem ferimento. Não afirme nada que a publicação não diz.
- descricao: em português, até 120 caracteres, a descrição dessa cena para quem usa leitor de tela.` }] });
    return { searches: (data.buscas || []).map((b) => clean(b, 60)).filter(Boolean).slice(0, 3).concat(plain.searches).slice(0, 3), scene: clean(data.cena, 400) || plain.scene, alt: clean(data.descricao, 200) };
  } catch (err) { console.warn('[imagens] sugestão:', err.message); return plain; }
}

const madeToday = async (projectId) => (await db.query("SELECT count(*)::int n FROM image_assets WHERE project_id = $1 AND kind = 'ia' AND created_at > now() - interval '1 day'", [projectId])).rows[0].n;
async function generate({ scene, style = 'ilustracao', where = 'blog', projectId, userId = null }) {
  const s = clean(scene, 600); const st = STYLES[style] ? style : 'ilustracao';
  if (s.length < 8) throw fail('Descreva a cena em uma frase.');
  const off = await ai.whyOff('imagem'); if (off) throw fail(off, 503);
  if (await madeToday(projectId) >= AI_PER_DAY) throw fail(`O limite é de ${AI_PER_DAY} imagens geradas por dia. Busque uma foto com licença ou tente amanhã.`, 429);
  let out;
  try { out = await ai.generateImage({ feature: 'imagem', prompt: promptOf(s, st), aspect: ASPECTS[where] || ASPECTS.blog }); } catch (err) {
    console.error('[imagens] geração:', err.message);
    throw fail(ai.kindOf(err) === 'recusa' ? 'A IA não fez esta imagem. Mude a cena e tente de novo.' : ai.friendlyError(err), 502);
  }
  return store(out.buffer, { projectId, userId, kind: 'ia', prompt: s, style: st, model: out.model });
}

module.exports = { AI_PER_DAY, STYLES, RULES, licenseOf, okFor, creditOf, search, verify, thumb, fromBank, get, buffer, suggest, generate, promptOf, resetCache: () => cache.clear() };
