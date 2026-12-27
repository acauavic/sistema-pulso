/* O e-mail de verdade, montado bloco a bloco: tabelas, estilo na própria tag, 600 px, sem script. É este HTML que o servidor montaria.
   Conteúdo do exemplo: EP.027 (no ar em 25/12/2026), notícias que o Studio achou naquela semana e a agenda de estreias. */
const X = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const F = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const BLOG = 'https://blog.podcastpulso.com'; const VIDEO = 'https://youtu.be/GoOxqWtX7Yk';
const TIPOS = {
  abertura: { nome: 'Abertura', icone: 'pencil', desc: 'Duas ou três frases que abrem a edição' },
  episodio: { nome: 'Episódio da semana', icone: 'play', desc: 'Capa, título e por que assistir. O link é o que a equipe coloca ao finalizar', ligado: 'episódio' },
  destaque: { nome: 'Notícia em destaque', icone: 'star', desc: 'Uma matéria do blog com resumo e o que muda', ligado: 'blog' },
  resumao: { nome: 'Resumão', icone: 'list', desc: 'Várias matérias da semana, duas linhas cada', ligado: 'blog' },
  texto: { nome: 'Texto livre', icone: 'file-text', desc: 'Um recado da equipe, com título' },
  citacao: { nome: 'Frase do convidado', icone: 'quote', desc: 'Uma fala escolhida na transcrição do episódio', ligado: 'episódio' },
  agenda: { nome: 'Quem vem por aí', icone: 'calendar', desc: 'Os próximos convidados e as datas de estreia', ligado: 'agenda' },
  apoio: { nome: 'Apoio', icone: 'shield-check', desc: 'O patrocinador da semana, sempre marcado como apoio', ligado: 'patrocinador' },
  comunidade: { nome: 'Comunidade', icone: 'message-circle', desc: 'O convite para o grupo no WhatsApp' },
  enquete: { nome: 'O que achou?', icone: 'check', desc: 'Duas respostas de um clique no fim do e-mail' },
};
const a = (href, t) => `<a href="${href}" style="color:#0A0A0A;font-weight:600;text-decoration:underline">${t}</a>`;
const botao = (href, t) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:18px"><tr><td style="background:#C8FF42;border-radius:8px"><a href="${href}" style="${F}display:inline-block;padding:13px 22px;font-size:16px;font-weight:600;color:#0A0A0A;text-decoration:none">${t}</a></td></tr></table>`;
const titulo = (t) => `<p style="${F}margin:0 0 14px;padding-bottom:10px;border-bottom:2px solid #0A0A0A;font-size:16px;font-weight:600;color:#0A0A0A">${t}</p>`;
const p = (t, top = 12) => `<p style="${F}margin:${top}px 0 0;font-size:16px;line-height:1.55;color:#26291F">${t}</p>`;
const wm = (s) => `<span style="font-family:'Space Grotesk',Inter,Helvetica,Arial,sans-serif;font-size:${s}px;letter-spacing:-.05em;color:#0A0A0A"><b>pulso</b>.news</span>`;
const noticia = (n) => `<p style="${F}margin:0;font-size:17px;line-height:1.3;font-weight:600;color:#0A0A0A">${X(n.t)}</p>
  <p style="${F}margin:6px 0 0;font-size:15px;line-height:1.55;color:#26291F">${X(n.d)}</p>
  <p style="${F}margin:8px 0 20px;padding-bottom:20px;border-bottom:1px solid #E4E6E1;font-size:14px">${a(BLOG, 'Ler a matéria')} <span style="color:#5A5F56">· ${X(n.s)}</span></p>`;
const CORPO = {
  abertura: (b) => `<p style="${F}margin:0;font-size:16px;line-height:1.55;color:#26291F"><b style="color:#0A0A0A">Bom dia.</b><br>${X(b.texto)}</p>`,
  episodio: (b) => `${titulo('No ar agora')}<a href="${VIDEO}"><img src="https://i.ytimg.com/vi/GoOxqWtX7Yk/maxresdefault.jpg" width="520" alt="Capa do episódio 27, com João Pedro Maia" style="display:block;width:100%;height:auto;border-radius:8px"></a>
    <p style="${F}margin:16px 0 0;font-size:24px;line-height:1.2;font-weight:600;letter-spacing:-.02em;color:#0A0A0A">Como encontrar propósito além da profissão?</p>
    <p style="${F}margin:6px 0 0;font-size:14px;color:#5A5F56">Episódio 27, com João Pedro Maia</p>${p(X(b.porque))}
    ${botao(VIDEO, 'Assistir no YouTube')}<p style="${F}margin:12px 0 0;font-size:14px">${a(VIDEO, 'Ouvir no Spotify')}</p>`,
  destaque: (b) => `${titulo('A notícia da semana')}<p style="${F}margin:0;font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-.02em;color:#0A0A0A">${X(b.noticia.t)}</p>${p(X(b.noticia.d), 10)}
    ${p(`<b>O que muda:</b> ${X(b.noticia.m)}`, 10)}<p style="${F}margin:12px 0 0;font-size:15px">${a(BLOG, 'Ler a matéria')} <span style="color:#5A5F56">· ${X(b.noticia.s)}</span></p>`,
  resumao: (b) => `${titulo('O resumão')}${b.noticias.map(noticia).join('')}`,
  texto: (b) => `${b.titulo ? titulo(X(b.titulo)) : ''}<p style="${F}margin:0;font-size:16px;line-height:1.55;color:#26291F">${X(b.texto)}</p>`,
  citacao: (b) => `<p style="${F}margin:0;padding-left:18px;border-left:3px solid #0A0A0A;font-size:20px;line-height:1.4;color:#0A0A0A">${X(b.frase)}</p><p style="${F}margin:10px 0 0;padding-left:21px;font-size:14px;color:#5A5F56">${X(b.quem)}</p>`,
  agenda: (b) => `${titulo('Quem vem por aí')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${b.itens.map((i) => `<tr><td width="92" style="${F}padding:8px 0;font-size:14px;color:#5A5F56;border-bottom:1px solid #E4E6E1">${X(i.dia)}</td><td style="${F}padding:8px 0;font-size:16px;font-weight:600;color:#0A0A0A;border-bottom:1px solid #E4E6E1">${X(i.nome)}</td></tr>`).join('')}</table>`,
  apoio: (b) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:#F5F6F4;border-radius:10px;padding:18px 20px"><p style="${F}margin:0;font-size:12px;letter-spacing:.06em;color:#5A5F56">APOIO</p><p style="${F}margin:6px 0 0;font-size:17px;font-weight:600;color:#0A0A0A">${X(b.marca)}</p>${p(X(b.texto), 6)}<p style="${F}margin:10px 0 0;font-size:15px">${a(BLOG, 'Conhecer')}</p></td></tr></table>`,
  comunidade: (b) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border:1px solid #D8DBD3;border-radius:10px;padding:18px 20px"><p style="${F}margin:0;font-size:16px;line-height:1.5;color:#26291F">${X(b.texto)}</p><p style="${F}margin:10px 0 0;font-size:15px">${a(BLOG, 'Entrar na comunidade')}</p></td></tr></table>`,
  enquete: (b) => `<p style="${F}margin:0;font-size:16px;font-weight:600;color:#0A0A0A;text-align:center">${X(b.pergunta)}</p><p style="${F}margin:10px 0 0;font-size:15px;text-align:center">${a(BLOG, 'Gostei')} &nbsp;&nbsp; ${a(BLOG, 'Não foi para mim')}</p>`,
};
// mapa = { idDoBloco: 'texto' }: a etiqueta de cliques que a tela de Resultado mostra por cima de cada bloco (não vai no e-mail).
function montarEmail({ blocos, previa, mapa = null }) {
  const corpo = blocos.filter((b) => b.on !== false).map((b, i) => `<tr data-b="${b.id}"><td class="p" style="padding:${i ? 34 : 26}px 40px 0">${mapa && mapa[b.id] ? `<div class="mapa">${X(mapa[b.id])}</div>` : ''}${CORPO[b.tipo](b)}</td></tr>`).join('\n');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><style>@media(max-width:480px){.p{padding-left:20px!important;padding-right:20px!important}}</style></head>
<body style="margin:0;background:#F5F6F4"><div style="display:none;max-height:0;overflow:hidden">${X(previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff">
<tr><td align="center" style="padding:28px 24px 20px;border-bottom:1px solid #E4E6E1">${wm(30)}<p style="${F}margin:8px 0 0;font-size:14px;color:#5A5F56">Sexta-feira, 25 de dezembro de 2026</p></td></tr>
${corpo}
<tr><td align="center" style="padding:36px 24px 32px"><div style="border-top:1px solid #E4E6E1;padding-top:24px">${wm(22)}
<p style="${F}margin:10px 0 0;font-size:13px;line-height:1.6;color:#5A5F56">Textos feitos com apoio de IA e revisados pela equipe.<br>Você recebe este e-mail porque assinou em blog.podcastpulso.com.</p>
<p style="${F}margin:12px 0 0;font-size:14px">${a(BLOG, 'Ver no navegador')} &nbsp; ${a(BLOG, 'Preferências')} &nbsp; ${a(BLOG, 'Sair da lista')}</p></div></td></tr>
</table></td></tr></table></body></html>`;
}
// A versão só de texto que vai junto com o e-mail (leitor de tela, relógio, filtro de spam).
function textoPuro({ blocos }) {
  const L = { abertura: (b) => `Bom dia.\n${b.texto}`, episodio: (b) => `NO AR AGORA\nComo encontrar propósito além da profissão?\nEpisódio 27, com João Pedro Maia\n${b.porque}\nAssistir: ${VIDEO}`,
    destaque: (b) => `A NOTÍCIA DA SEMANA\n${b.noticia.t}\n${b.noticia.d}\nO que muda: ${b.noticia.m}\nLer: ${BLOG}`, resumao: (b) => `O RESUMÃO\n${b.noticias.map((n) => `- ${n.t}\n  ${n.d}`).join('\n')}`,
    texto: (b) => `${b.titulo ? b.titulo.toUpperCase() + '\n' : ''}${b.texto}`, citacao: (b) => `"${b.frase}"\n${b.quem}`, agenda: (b) => `QUEM VEM POR AÍ\n${b.itens.map((i) => `${i.dia}  ${i.nome}`).join('\n')}`,
    apoio: (b) => `APOIO: ${b.marca}\n${b.texto}`, comunidade: (b) => b.texto, enquete: (b) => `${b.pergunta}\nGostei: ${BLOG}\nNão foi para mim: ${BLOG}` };
  return `pulso.news · sexta-feira, 25 de dezembro de 2026\n\n${blocos.filter((b) => b.on !== false).map((b) => L[b.tipo](b)).join('\n\n')}\n\nSair da lista: ${BLOG}`;
}
