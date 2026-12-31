// O e-mail da newsletter, montado bloco a bloco: tabelas, estilo na própria tag, 600 px, sem script. Identidade do pulso.news
// (docs/manual-de-marca.md, "Exceção: pulso.news"): só Inter, fundo branco, lime só na ação.
// Cada bloco só oferece o que funciona em todo aplicativo de e-mail; por isso não há posição livre nem HTML colado.
// A saída leva marcadores ({{L1}}, {{OPEN}}, {{WEB}}, {{PREFS}}, {{UNSUB}}) que o envio troca pelo endereço de cada pessoa.
const X = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const F = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const LIME = '#C8FF42';
// fundo do bloco: [fundo, título, texto, apoio, filete]
const THEMES = { branco: ['#FFFFFF', '#0A0A0A', '#26291F', '#5A5F56', '#E4E6E1'], cinza: ['#F5F6F4', '#0A0A0A', '#26291F', '#5A5F56', '#D8DBD3'], preto: ['#0A0A0A', '#FFFFFF', '#E4E6E1', '#B5B8B0', '#33362F'] };

// Os blocos. `linked`: de onde o conteúdo vem (o sistema preenche); `fields`: o que a pessoa escreve.
const TYPES = {
  abertura: { name: 'Abertura', icon: 'pencil', desc: 'Duas ou três frases que abrem a edição', fields: { texto: 1200 } },
  episodio: { name: 'Episódio da semana', icon: 'play', desc: 'Capa, título e por que assistir. O link é o que a equipe coloca ao finalizar', linked: 'episódio', fields: { porque: 700 } },
  destaque: { name: 'Notícia em destaque', icon: 'star', desc: 'Uma matéria do blog com resumo e o que muda', linked: 'blog', fields: {} },
  resumao: { name: 'Resumão', icon: 'list', desc: 'Várias matérias da semana, duas linhas cada', linked: 'blog', fields: { titulo: 60 } },
  colunas: { name: 'Duas colunas', icon: 'copy', desc: 'Duas matérias lado a lado; no celular, uma embaixo da outra', linked: 'blog', fields: {} },
  titulo: { name: 'Título', icon: 'file-text', desc: 'Um título de seção', fields: { texto: 80 } },
  texto: { name: 'Texto livre', icon: 'file-text', desc: 'Um recado da equipe, com título', fields: { titulo: 80, texto: 2000 } },
  citacao: { name: 'Frase do convidado', icon: 'quote', desc: 'Uma fala do episódio, copiada como foi dita', fields: { frase: 400, quem: 120 } },
  imagem: { name: 'Imagem', icon: 'image', desc: 'Uma imagem com descrição, que pode levar a um link', fields: { url: 500, alt: 200, link: 500 } },
  botao: { name: 'Botão', icon: 'link', desc: 'Uma chamada com um botão', fields: { texto: 40, url: 500 } },
  agenda: { name: 'Quem vem por aí', icon: 'calendar', desc: 'Os próximos convidados e as datas de estreia', linked: 'agenda', fields: {} },
  apoio: { name: 'Apoio', icon: 'shield-check', desc: 'O patrocinador da semana, sempre marcado como apoio', linked: 'patrocinador', fields: { texto: 400, url: 500 } },
  comunidade: { name: 'Comunidade', icon: 'message-circle', desc: 'O convite para o grupo no WhatsApp', fields: { texto: 400 } },
  enquete: { name: 'O que achou?', icon: 'check', desc: 'Duas respostas de um clique no fim do e-mail', fields: { pergunta: 120 } },
  divisor: { name: 'Divisor', icon: 'ellipsis', desc: 'Uma linha fina entre dois assuntos', fields: {} },
};
const DEFAULTS = {
  texto: { titulo: 'Recado da equipe', texto: '' }, titulo: { texto: '' }, citacao: { frase: '', quem: '' }, botao: { texto: 'Saiba mais', url: '' }, imagem: { url: '', alt: '', link: '' },
  comunidade: { texto: 'É na comunidade do Pulso no WhatsApp que o episódio é avisado em primeira mão, além de sorteios e convites para gravações.' },
  enquete: { pergunta: 'O que achou desta edição?' }, resumao: { titulo: 'O resumão', post_ids: [] }, colunas: { post_ids: [] }, apoio: { texto: '', url: '', sponsor_id: null },
  abertura: { texto: '' }, episodio: { porque: '', episode_id: null }, destaque: { post_id: null }, agenda: {}, divisor: {},
};
const MAX_BLOCKS = 30;
const httpsUrl = (u) => { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };
const intOrNull = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const line = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const para = (s, n) => String(s ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);

// Lista de blocos que veio da tela: só tipos conhecidos, só os campos de cada tipo, tudo cortado no tamanho.
function cleanBlocks(input) {
  const out = []; const seen = new Set();
  for (const raw of Array.isArray(input) ? input.slice(0, MAX_BLOCKS) : []) {
    const T = raw && typeof raw.tipo === 'string' && Object.hasOwn(TYPES, raw.tipo) ? TYPES[raw.tipo] : null; if (!T) continue;
    let id = /^[a-z0-9]{2,12}$/.test(String(raw.id || '')) ? String(raw.id) : ''; if (!id || seen.has(id)) id = `b${Math.random().toString(36).slice(2, 9)}`;
    seen.add(id);
    const b = { id, tipo: raw.tipo, bg: typeof raw.bg === 'string' && Object.hasOwn(THEMES, raw.bg) ? raw.bg : 'branco', off: raw.off === true };
    for (const [f, max] of Object.entries(T.fields)) b[f] = ['url', 'link'].includes(f) ? httpsUrl(raw[f]) : (max > 200 ? para(raw[f], max) : line(raw[f], max));
    if (raw.tipo === 'episodio') b.episode_id = intOrNull(raw.episode_id);
    if (raw.tipo === 'destaque') b.post_id = intOrNull(raw.post_id);
    if (raw.tipo === 'resumao') b.post_ids = [...new Set((Array.isArray(raw.post_ids) ? raw.post_ids : []).map(intOrNull).filter(Boolean))].slice(0, 8);
    if (raw.tipo === 'colunas') b.post_ids = [...new Set((Array.isArray(raw.post_ids) ? raw.post_ids : []).map(intOrNull).filter(Boolean))].slice(0, 2);
    if (raw.tipo === 'apoio') b.sponsor_id = intOrNull(raw.sponsor_id);
    out.push(b);
  }
  return out;
}
const blank = (tipo) => cleanBlocks([{ tipo, ...DEFAULTS[tipo] }])[0];

// ---------------------------------------------------------------- peças
function kit(c, R) {
  const [, head, body, soft, rule] = c;
  const a = (href, t) => `<a href="${href}" style="color:${head};font-weight:600;text-decoration:underline">${t}</a>`;
  return {
    a,
    button: (href, t) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:18px"><tr><td style="background:${LIME};border-radius:8px"><a href="${href}" style="${F}display:inline-block;padding:13px 22px;font-size:16px;font-weight:600;color:#0A0A0A;text-decoration:none">${X(t)}</a></td></tr></table>`,
    title: (t) => `<p style="${F}margin:0 0 14px;padding-bottom:10px;border-bottom:2px solid ${head};font-size:16px;font-weight:600;color:${head}">${X(t)}</p>`,
    p: (html, top = 12, size = 16) => `<p style="${F}margin:${top}px 0 0;font-size:${size}px;line-height:1.55;color:${body}">${html}</p>`,
    small: (html, top = 6) => `<p style="${F}margin:${top}px 0 0;font-size:14px;line-height:1.5;color:${soft}">${html}</p>`,
    h: (t, size = 22, top = 0) => `<p style="${F}margin:${top}px 0 0;font-size:${size}px;line-height:1.25;font-weight:600;letter-spacing:-.02em;color:${head}">${X(t)}</p>`,
    img: (src, alt, href = '') => { const i = `<img src="${X(src)}" width="520" alt="${X(alt)}" style="display:block;width:100%;height:auto;border-radius:8px;border:0">`; return href ? `<a href="${href}">${i}</a>` : i; },
    head, body, soft, rule, link: R.link,
  };
}
const br = (t) => X(t).replace(/\n/g, '<br>');
const post = (k, n, { big = false } = {}) => {
  const href = k.link(n.url, n.title);
  return `${k.h(n.title, big ? 22 : 17)}${k.p(X(n.deck), big ? 10 : 6, big ? 16 : 15)}${big && n.practice ? k.p(`<b>O que muda:</b> ${X(n.practice)}`, 10) : ''}<p style="${F}margin:${big ? 12 : 8}px 0 0;font-size:${big ? 15 : 14}px">${k.a(href, 'Ler a matéria')}${n.source ? ` <span style="color:${k.soft}">· ${X(n.source)}</span>` : ''}</p>`;
};
// Cada bloco devolve o HTML de dentro, ou '' quando falta o que ele mostra (a conferência avisa).
const HTML = {
  abertura: (b, k) => (b.texto ? `<p style="${F}margin:0;font-size:16px;line-height:1.55;color:${k.body}"><b style="color:${k.head}">Bom dia.</b><br>${br(b.texto)}</p>` : ''),
  episodio: (b, k, d) => { const e = d.episodes[b.episode_id]; if (!e) return '';
    const watch = e.youtube || d.channel; const y = watch ? k.link(watch, 'Assistir no YouTube') : ''; const s = e.spotify ? k.link(e.spotify, 'Ouvir no Spotify') : '';
    return `${k.title(e.aired ? 'No ar agora' : 'O episódio da semana')}${e.cover ? k.img(e.cover, `Capa do ${e.label}${e.guest ? `, com ${e.guest}` : ''}`, y) : ''}${k.h(e.title, 24, e.cover ? 16 : 0)}${k.small(`${X(e.label)}${e.guest ? `, com ${X(e.guest)}` : ''}`)}${b.porque ? k.p(br(b.porque)) : ''}${y ? k.button(y, 'Assistir no YouTube') : ''}${s ? `<p style="${F}margin:12px 0 0;font-size:14px">${k.a(s, 'Ouvir no Spotify')}</p>` : ''}`; },
  destaque: (b, k, d) => { const n = d.posts[b.post_id]; if (!n) return '';
    return `${k.title('A notícia da semana')}${n.photo ? `<div style="margin-bottom:16px">${k.img(n.photo, n.alt || '', k.link(n.url, n.title))}</div>` : ''}${post(k, n, { big: true })}`; },
  resumao: (b, k, d) => { const list = (b.post_ids || []).map((id) => d.posts[id]).filter(Boolean); if (!list.length) return '';
    return `${k.title(b.titulo || 'O resumão')}${list.map((n, i) => `<div style="${i ? `margin-top:20px;padding-top:20px;border-top:1px solid ${k.rule}` : ''}">${post(k, n)}</div>`).join('')}`; },
  colunas: (b, k, d) => { const list = (b.post_ids || []).map((id) => d.posts[id]).filter(Boolean); if (list.length < 2) return '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${list.map((n, i) => `<td class="col" width="50%" valign="top" style="padding:${i ? '0 0 0 12px' : '0 12px 0 0'}">${post(k, n)}</td>`).join('')}</tr></table>`; },
  titulo: (b, k) => (b.texto ? k.title(b.texto).replace('margin:0 0 14px', 'margin:0') : ''),
  texto: (b, k) => (b.texto ? `${b.titulo ? k.title(b.titulo) : ''}<p style="${F}margin:0;font-size:16px;line-height:1.55;color:${k.body}">${br(b.texto)}</p>` : ''),
  citacao: (b, k) => (b.frase ? `<p style="${F}margin:0;padding-left:18px;border-left:3px solid ${k.head};font-size:20px;line-height:1.4;color:${k.head}">${br(b.frase)}</p>${b.quem ? `<p style="${F}margin:10px 0 0;padding-left:21px;font-size:14px;color:${k.soft}">${X(b.quem)}</p>` : ''}` : ''),
  imagem: (b, k) => (b.url ? k.img(b.url, b.alt, b.link ? k.link(b.link, b.alt || 'Imagem') : '') : ''),
  botao: (b, k) => (b.url && b.texto ? k.button(k.link(b.url, b.texto), b.texto).replace('margin-top:18px', 'margin:0') : ''),
  agenda: (b, k, d) => (d.agenda.length ? `${k.title('Quem vem por aí')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${d.agenda.map((i) => `<tr><td width="96" style="${F}padding:8px 0;font-size:14px;color:${k.soft};border-bottom:1px solid ${k.rule}">${X(i.day)}</td><td style="${F}padding:8px 0;font-size:16px;font-weight:600;color:${k.head};border-bottom:1px solid ${k.rule}">${X(i.name)}</td></tr>`).join('')}</table>` : ''),
  apoio: (b, k, d) => { const s = d.sponsors[b.sponsor_id]; if (!s) return ''; const href = b.url || s.url;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:${k.head === '#FFFFFF' ? '#1A1C17' : '#F5F6F4'};border-radius:10px;padding:18px 20px"><p style="${F}margin:0;font-size:12px;letter-spacing:.06em;color:${k.soft}">APOIO</p><p style="${F}margin:6px 0 0;font-size:17px;font-weight:600;color:${k.head}">${X(s.name)}</p>${b.texto ? k.p(br(b.texto), 6) : ''}${href ? `<p style="${F}margin:10px 0 0;font-size:15px">${k.a(k.link(href, `Apoio: ${s.name}`), 'Conhecer')}</p>` : ''}</td></tr></table>`; },
  comunidade: (b, k, d) => (d.community && b.texto ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border:1px solid ${k.rule};border-radius:10px;padding:18px 20px"><p style="${F}margin:0;font-size:16px;line-height:1.5;color:${k.body}">${br(b.texto)}</p><p style="${F}margin:10px 0 0;font-size:15px">${k.a(k.link(d.community, 'Entrar na comunidade'), 'Entrar na comunidade')}</p></td></tr></table>` : ''),
  enquete: (b, k) => (b.pergunta ? `<p style="${F}margin:0;font-size:16px;font-weight:600;color:${k.head};text-align:center">${X(b.pergunta)}</p><p style="${F}margin:10px 0 0;font-size:15px;text-align:center">${k.a('{{POLL_SIM}}', 'Gostei')} &nbsp;&nbsp; ${k.a('{{POLL_NAO}}', 'Não foi para mim')}</p>` : ''),
  divisor: (b, k) => `<div style="border-top:1px solid ${k.rule};font-size:0;line-height:0">&nbsp;</div>`,
};
const postText = (n) => `${n.title}\n${n.deck}\n${n.url}`;
const TEXT = {
  abertura: (b) => (b.texto ? `Bom dia.\n${b.texto}` : ''),
  episodio: (b, d) => { const e = d.episodes[b.episode_id]; if (!e) return ''; return [`${e.aired ? 'NO AR AGORA' : 'O EPISÓDIO DA SEMANA'}\n${e.title}\n${e.label}${e.guest ? `, com ${e.guest}` : ''}`, b.porque, e.youtube || d.channel ? `Assistir: ${e.youtube || d.channel}` : '', e.spotify ? `Ouvir: ${e.spotify}` : ''].filter(Boolean).join('\n'); },
  destaque: (b, d) => { const n = d.posts[b.post_id]; return n ? `A NOTÍCIA DA SEMANA\n${postText(n)}${n.practice ? `\nO que muda: ${n.practice}` : ''}` : ''; },
  resumao: (b, d) => { const l = (b.post_ids || []).map((id) => d.posts[id]).filter(Boolean); return l.length ? `${(b.titulo || 'O resumão').toUpperCase()}\n\n${l.map(postText).join('\n\n')}` : ''; },
  colunas: (b, d) => { const l = (b.post_ids || []).map((id) => d.posts[id]).filter(Boolean); return l.length < 2 ? '' : l.map(postText).join('\n\n'); },
  titulo: (b) => (b.texto || '').toUpperCase(), texto: (b) => (b.texto ? `${b.titulo ? `${b.titulo.toUpperCase()}\n` : ''}${b.texto}` : ''),
  citacao: (b) => (b.frase ? `"${b.frase}"${b.quem ? `\n${b.quem}` : ''}` : ''), imagem: (b) => (b.url && b.alt ? `[${b.alt}]${b.link ? ` ${b.link}` : ''}` : ''), botao: (b) => (b.url && b.texto ? `${b.texto}: ${b.url}` : ''),
  agenda: (b, d) => (d.agenda.length ? `QUEM VEM POR AÍ\n${d.agenda.map((i) => `${i.day}  ${i.name}`).join('\n')}` : ''),
  apoio: (b, d) => { const s = d.sponsors[b.sponsor_id]; return s ? `APOIO: ${s.name}${b.texto ? `\n${b.texto}` : ''}${b.url || s.url ? `\n${b.url || s.url}` : ''}` : ''; },
  comunidade: (b, d) => (d.community && b.texto ? `${b.texto}\n${d.community}` : ''), enquete: (b) => (b.pergunta ? `${b.pergunta}\nGostei: {{POLL_SIM}}\nNão foi para mim: {{POLL_NAO}}` : ''), divisor: () => '',
};

const wordmark = (size, color = '#0A0A0A') => `<span style="font-family:'Space Grotesk',Inter,Helvetica,Arial,sans-serif;font-size:${size}px;letter-spacing:-.05em;color:${color}"><b>pulso</b>.news</span>`;
const emptyData = () => ({ episodes: {}, posts: {}, sponsors: {}, agenda: [], community: '', channel: '' });

// Moldura comum a todos os e-mails da newsletter (edição, confirmação, boas-vindas).
function shell({ rows, preheader = '', dateLabel = '', footer }) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><style>@media(max-width:480px){.p{padding-left:20px!important;padding-right:20px!important}.col{display:block!important;width:100%!important;padding:0 0 20px!important}}</style></head>
<body style="margin:0;background:#F5F6F4">${preheader ? `<div style="display:none;max-height:0;overflow:hidden">${X(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff">
<tr><td align="center" style="padding:28px 24px 20px;border-bottom:1px solid #E4E6E1">${wordmark(30)}${dateLabel ? `<p style="${F}margin:8px 0 0;font-size:14px;color:#5A5F56">${X(dateLabel)}</p>` : ''}</td></tr>
${rows}
<tr><td align="center" style="padding:36px 24px 32px"><div style="border-top:1px solid #E4E6E1;padding-top:24px">${wordmark(22)}${footer}</div></td></tr>
</table></td></tr></table></body></html>`;
}
const footLinks = (pairs) => `<p style="${F}margin:12px 0 0;font-size:14px">${pairs.map(([href, t]) => `<a href="${href}" style="color:#0A0A0A;font-weight:600;text-decoration:underline">${t}</a>`).join(' &nbsp; ')}</p>`;
const footNote = (html) => `<p style="${F}margin:10px 0 0;font-size:13px;line-height:1.6;color:#5A5F56">${html}</p>`;

// A edição. Devolve o HTML e o texto com marcadores, os links na ordem em que aparecem e os blocos que saíram vazios.
function render({ blocks, data = emptyData(), preheader = '', dateLabel = '', owner = '', site = 'blog.podcastpulso.com' }) {
  const links = []; const empty = []; const rows = []; const text = [];
  for (const b of blocks.filter((x) => !x.off && TYPES[x.tipo])) {
    const R = { link: (url, label) => { if (!url) return '#'; links.push({ n: links.length + 1, block_id: b.id, block_type: b.tipo, url, label: String(label || '').slice(0, 200) }); return `{{L${links.length}}}`; } };
    const c = THEMES[b.bg] || THEMES.branco;
    const html = HTML[b.tipo](b, kit(c, R), data);
    if (!html) { empty.push(b.id); continue; }
    const band = b.bg && b.bg !== 'branco';
    rows.push(`<tr><td id="b-${b.id}" class="p" style="padding:${band ? '28px 40px' : `${rows.length ? 34 : 26}px 40px 0`};background:${c[0]}">${html}</td></tr>`);
    const t = TEXT[b.tipo](b, data); if (t) text.push(t);
  }
  const html = shell({ rows: rows.join('\n'), preheader, dateLabel,
    footer: `${footNote(`Textos feitos com apoio de IA e revisados pela equipe.<br>Você recebe este e-mail porque assinou em ${X(site)}.${owner ? `<br>${X(owner)}` : ''}`)}${footLinks([['{{WEB}}', 'Ver no navegador'], ['{{PREFS}}', 'Preferências'], ['{{UNSUB}}', 'Sair da lista']])}<img src="{{OPEN}}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` });
  return { html, text: `pulso.news${dateLabel ? ` · ${dateLabel}` : ''}\n\n${text.join('\n\n')}\n\nVer no navegador: {{WEB}}\nPreferências: {{PREFS}}\nSair da lista: {{UNSUB}}\n`, links, empty };
}

// Troca os marcadores pelos endereços de uma pessoa (ou pelos de quem só está vendo: prévia e página pública).
function personalize(body, { link = () => '#', open = '', web = '#', prefs = '#', unsub = '#', pollYes = '#', pollNo = '#' }) {
  return String(body).replace(/\{\{L(\d+)\}\}/g, (m, n) => link(Number(n))).replaceAll('{{WEB}}', web).replaceAll('{{PREFS}}', prefs).replaceAll('{{UNSUB}}', unsub)
    .replaceAll('{{POLL_SIM}}', pollYes).replaceAll('{{POLL_NAO}}', pollNo)
    .replace(/<img src="\{\{OPEN\}\}"[^>]*>/, open ? `<img src="${open}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` : '').replaceAll('{{OPEN}}', open);
}

// E-mail curto (confirmação, boas-vindas, lembrete): um título, parágrafos, um botão e linhas de apoio.
function simple({ title, paragraphs = [], button = null, after = [], preheader = '', footer = '' }) {
  const k = kit(THEMES.branco, { link: (u) => u });
  const rows = `<tr><td class="p" style="padding:30px 40px 0">${k.h(title, 24)}${paragraphs.map((t) => k.p(br(t))).join('')}${button ? k.button(X(button.url), button.label) : ''}${after.map((t) => k.small(t, 14)).join('')}</td></tr>`;
  const plain = [title, ...paragraphs, button ? `${button.label}: ${button.url}` : '', ...after.map((t) => t.replace(/<[^>]+>/g, ''))].filter(Boolean).join('\n\n');
  return { html: shell({ rows, preheader, footer }), text: `pulso.news\n\n${plain}\n` };
}

module.exports = { TYPES, THEMES, DEFAULTS, MAX_BLOCKS, cleanBlocks, blank, render, personalize, simple, emptyData, footLinks, footNote, httpsUrl, X };
