/* Protótipo navegável da newsletter no Studio. Tudo acontece aqui no navegador: nada é salvo nem enviado. */
const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const N = (v) => Number(v).toLocaleString('pt-BR'); const E = X;
const st = {
  assunto: 'João Pedro Maia no Pulso, e a IA que bagunçou a escala dos enfermeiros', previa: 'O episódio de Natal acabou de entrar no ar. E a semana teve IA cobrada por enfermeiros.',
  aberto: 'ep', w: 'cel', teste: false, aprovada: false, gatilho: 'estreia', publico: 'todos', pronta: false, enviando: 0, motor: 'oracle', sugestoes: false,
  blocos: [
    { id: 'ab', tipo: 'abertura', texto: 'O episódio de Natal acabou de entrar no ar. E a semana teve IA cobrada por enfermeiros, uma condenação que alcança a equipe inteira e uma negociação que pode chegar ao SUS.' },
    { id: 'ep', tipo: 'episodio', porque: 'João Pedro conta como as dúvidas e o estudo o aproximaram da fé, e por que razão e crença podem andar juntas. Uma conversa para quem anda se perguntando o que existe além do trabalho.' },
    { id: 'de', tipo: 'destaque', noticia: NOTICIAS[0] },
    { id: 're', tipo: 'resumao', noticias: [NOTICIAS[1], NOTICIAS[2], NOTICIAS[3]] },
    { id: 'ag', tipo: 'agenda', ...NOVO.agenda },
    { id: 'en', tipo: 'enquete', ...NOVO.enquete },
  ],
};
const TELAS = [['inicio', 'Visão geral'], ['montar', 'Edição da semana'], ['assinantes', 'Assinantes'], ['crescimento', 'Crescimento'], ['motores', 'Envio']];
const PASSOS = [['montar', 'Montar'], ['revisar', 'Revisar'], ['enviar', 'Enviar'], ['resultado', 'Resultado']];
const tela = () => (location.hash.slice(1) || 'inicio');
const barra = (pct, cls = '') => `<svg class="nl-bar ${cls}" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="t" width="100" height="6"/><rect width="${Math.max(0, Math.min(100, pct))}" height="6"/></svg>`;
const stat = (rot, v, sub = '') => `<div class="stat"><span class="stat-label">${rot}</span><span class="stat-n">${v}</span>${sub ? `<span class="mono small muted">${sub}</span>` : ''}</div>`;
const chip = (t, c = 'b-gray') => `<span class="badge ${c}">${t}</span>`;
const sw = (on, a, b, act) => `<label class="switch"><input type="checkbox" role="switch" ${on ? 'checked' : ''} data-act="${act}"><span class="switch-track" aria-hidden="true"></span><span class="mono small switch-state">${on ? a : b}</span></label>`;
const noBlog = (b) => (b.tipo === 'destaque' ? [b.noticia] : b.tipo === 'resumao' ? b.noticias : []);
const usadas = () => st.blocos.filter((b) => b.on !== false).flatMap(noBlog);
const htmlEmail = (mapa) => montarEmail({ blocos: st.blocos, previa: st.previa, mapa });
const peso = () => Math.ceil(new Blob([htmlEmail()]).size / 1024);

// ---------------------------------------------------------------- conferência automática (aba Revisar)
function conferencia() {
  const fora = usadas().filter((x) => !x.ar); const temEp = st.blocos.some((b) => b.tipo === 'episodio' && b.on !== false);
  return [
    fora.length ? { n: 'trava', t: `${fora.length === 1 ? 'Uma notícia ainda não está' : fora.length + ' notícias ainda não estão'} no ar no blog`, d: `"${fora[0].t}" é rascunho. O link do e-mail abriria uma página que não existe.`, acao: 'Tirar do resumão', act: 'tira-fora' } : { n: 'ok', t: 'Todas as notícias têm matéria no ar', d: 'Cada "Ler a matéria" abre uma página do blog.' },
    { n: 'ok', t: 'Links conferidos', d: 'Os links foram abertos pelo sistema e responderam.' },
    temEp ? { n: 'info', t: 'O link do episódio entra na estreia', d: 'Hoje o botão aponta para o canal. Quando a equipe finalizar o episódio, o link que ela colocou entra no e-mail antes do envio.' } : { n: 'info', t: 'Edição sem episódio', d: 'Sai no dia e na hora marcados, sem esperar estreia.' },
    st.assunto.length > 60 ? { n: 'atencao', t: `Assunto com ${st.assunto.length} caracteres`, d: 'No celular aparecem uns 40. O começo precisa dizer o principal.' } : { n: 'ok', t: `Assunto com ${st.assunto.length} caracteres`, d: 'Cabe na maioria das caixas de entrada.' },
    st.previa.trim() ? { n: 'ok', t: 'Texto de prévia preenchido', d: 'É a linha que aparece ao lado do assunto.' } : { n: 'atencao', t: 'Sem texto de prévia', d: 'A caixa de entrada mostraria o começo do e-mail no lugar.' },
    { n: peso() > 90 ? 'atencao' : 'ok', t: `E-mail com ${peso()} KB`, d: 'O Gmail corta mensagens acima de uns 100 KB.' },
    { n: 'ok', t: 'Imagens com descrição e versão só de texto', d: 'Quem usa leitor de tela, ou bloqueia imagens, recebe o conteúdo inteiro.' },
    st.teste ? { n: 'ok', t: 'Teste enviado', d: 'Foi para o seu e-mail e para as 3 caixas de teste.' } : { n: 'atencao', t: 'Nenhum teste enviado ainda', d: 'Vale olhar no celular antes de aprovar.', acao: 'Enviar teste', act: 'teste' },
  ];
}
const travas = () => conferencia().filter((c) => c.n === 'trava').length;

// ---------------------------------------------------------------- telas
function cabecaEdicao(passo) {
  const estado = passo === 'resultado' || st.enviando >= 100 ? chip('enviada', 'b-st-publicado') : st.enviando ? chip('enviando', 'b-amber') : st.pronta ? chip('pronta · espera a estreia', 'b-st-agendado') : st.aprovada ? chip('aprovada', 'b-green') : chip('em montagem', 'b-amber');
  const principal = { montar: `<button class="btn primary" data-go="revisar">Seguir para a revisão</button>`,
    revisar: st.aprovada ? `<button class="btn primary" data-go="enviar">Seguir para o envio</button>` : `<button class="btn primary" data-act="aprovar" ${travas() ? 'disabled' : ''}>Aprovar edição</button>`,
    enviar: st.pronta ? '' : `<button class="btn primary" data-act="armar" ${st.aprovada ? '' : 'disabled'}>Deixar pronta para sair</button>`, resultado: `<button class="btn" data-say="Baixaria a planilha com os números desta edição.">Baixar planilha</button>` }[passo];
  return `<div class="page-head"><div><span class="kicker">Blog · newsletter</span><h1>Edição de <span class="mono">25/12</span></h1><p class="row">${estado}<span class="small muted">Episódio 27 · estreia sex 25/12, 9h</span></p></div><div class="row">${principal}</div></div>
  <div class="tabbar" role="tablist">${PASSOS.map(([k, t], i) => `<button type="button" role="tab" class="${k === passo ? 'on' : ''}" data-go="${k}"><span class="mono small muted">${i + 1}</span> ${t}</button>`).join('')}</div><p class="notice notice-info small" id="aviso" role="status" hidden></p>`;
}
const area = (b, f, rot, rows = 3) => `<label>${rot}<textarea rows="${rows}" data-f="${b.id}.${f}">${E(b[f])}</textarea></label>`;
const campo = (b, f, rot) => `<label>${rot}<input data-f="${b.id}.${f}" value="${E(b[f])}"></label>`;
const ia = (t = 'Sugerir com IA') => `<p class="row small m-0"><button class="btn sm" type="button" data-say="No sistema, a IA escreve a partir do dossiê do convidado e das matérias da edição, e você escolhe entre 3 opções.">${ic('sparkles')} ${t}</button></p>`;
const CAMPOS = {
  abertura: (b) => area(b, 'texto', 'Texto') + ia(),
  episodio: (b) => `<div class="nl-ep"><img src="https://i.ytimg.com/vi/GoOxqWtX7Yk/hqdefault.jpg" alt=""><div><p class="mono small muted m-0">EP.027 · JOÃO PEDRO MAIA</p><strong>Como encontrar propósito além da profissão?</strong><p class="small muted m-0">Capa, título e links vêm do episódio.</p></div></div>${area(b, 'porque', 'Por que assistir')}${ia()}`,
  destaque: (b) => `<label>Matéria<select data-pick="${b.id}">${NOTICIAS.map((x, i) => `<option value="${i}" ${x === b.noticia ? 'selected' : ''}>${E(x.t)}</option>`).join('')}</select></label><p class="small muted m-0">Título, resumo e "O que muda" vêm da matéria. Para mudar o texto, edite a matéria no Blog.</p>`,
  resumao: (b) => `<ol class="nl-news">${b.noticias.map((x, i) => `<li><span class="mono small muted">${i + 1}</span><div><strong>${E(x.t)}</strong><p class="small muted m-0">${x.tema} · ${E(x.s)}${x.ar ? '' : ' · <span class="warn">rascunho no blog</span>'}</p></div><div class="acts"><button class="icon-btn" data-nmv="${b.id}.${i}.-1" aria-label="Subir" ${i ? '' : 'disabled'}>${ic('chevron-up')}</button><button class="icon-btn" data-nmv="${b.id}.${i}.1" aria-label="Descer" ${i < b.noticias.length - 1 ? '' : 'disabled'}>${ic('chevron-down')}</button><button class="icon-btn" data-nrm="${b.id}.${i}" aria-label="Tirar">${ic('x')}</button></div></li>`).join('')}</ol>
    ${NOTICIAS.some((x) => !usadas().includes(x)) ? `<p class="row small m-0"><button class="btn sm" data-nadd="${b.id}">${ic('plus')} Acrescentar matéria</button></p>` : ''}`,
  texto: (b) => campo(b, 'titulo', 'Título') + area(b, 'texto', 'Texto', 4),
  citacao: () => `<p class="small muted m-0">No sistema, você escolhe a fala numa lista tirada da transcrição do episódio, com o minuto. Nada é inventado: só entra o que a pessoa disse.</p>`,
  agenda: () => `<p class="small muted m-0">Vem da agenda de estreias, com os próximos 3 episódios. Mudou a data no calendário, muda aqui.</p>`,
  apoio: (b) => campo(b, 'marca', 'Marca') + area(b, 'texto', 'Texto', 2) + `<p class="small muted m-0">Só aparece para escolher quem tem contrato ativo. Os cliques deste bloco vão para o relatório do patrocinador.</p>`,
  comunidade: (b) => area(b, 'texto', 'Texto', 2), enquete: (b) => campo(b, 'pergunta', 'Pergunta'),
};
const resumoDe = (b) => ({ abertura: b.texto, episodio: 'EP.027 · João Pedro Maia', destaque: b.noticia?.t, resumao: `${b.noticias?.length} matérias`, texto: b.titulo, citacao: b.quem, agenda: b.itens?.map((i) => i.nome).join(', '), apoio: b.marca, comunidade: b.texto, enquete: b.pergunta }[b.tipo] || '');
function listaBlocos() {
  return `<ol class="nl-blocos">${st.blocos.map((b, i) => { const T = TIPOS[b.tipo]; const open = st.aberto === b.id;
    return `<li class="nl-bloco${open ? ' open' : ''}${b.on === false ? ' off' : ''}" draggable="true" data-i="${i}">
      <div class="nl-bloco-top"><span class="nl-grip" title="Arraste para mudar a ordem">${ic('grip-vertical')}</span>
        <button type="button" class="nl-bloco-nome" data-abre="${b.id}" aria-expanded="${open}"><span class="nl-ico">${ic(T.icone)}</span><span><strong>${T.nome}</strong><span class="small muted">${E(resumoDe(b)).slice(0, 70)}</span></span></button>
        ${T.ligado ? `<span class="mono small muted nl-liga" title="Este bloco puxa o conteúdo do sistema">${T.ligado}</span>` : ''}
        <button class="icon-btn" data-olho="${i}" aria-label="${b.on === false ? 'Mostrar no e-mail' : 'Esconder do e-mail'}">${ic(b.on === false ? 'eye-off' : 'eye')}</button>
        <button class="icon-btn" data-mv="${i}.-1" aria-label="Subir" ${i ? '' : 'disabled'}>${ic('chevron-up')}</button><button class="icon-btn" data-mv="${i}.1" aria-label="Descer" ${i < st.blocos.length - 1 ? '' : 'disabled'}>${ic('chevron-down')}</button>
      </div>${open ? `<div class="nl-bloco-corpo stack">${CAMPOS[b.tipo](b)}<p class="row small m-0"><button class="link small err" data-rm="${i}">tirar este bloco</button></p></div>` : ''}</li>`; }).join('')}</ol>`;
}
function previaCol(mapa) {
  return `<aside class="nl-prev"><div class="row spread"><div class="seg" role="group" aria-label="Como ver a prévia">${[['cel', 'Celular'], ['pc', 'Computador'], ['txt', 'Só texto']].map(([k, t]) => `<button type="button" class="${st.w === k ? 'on' : ''}" data-w="${k}">${t}</button>`).join('')}</div><span class="mono small muted" id="peso"></span></div>
    <div class="nl-box ${st.w}" id="caixa"><div class="nl-inbox"><b>pulso.news</b><span id="i-assunto"></span><small id="i-previa"></small></div>${st.w === 'txt' ? `<pre class="nl-txt">${E(textoPuro({ blocos: st.blocos }))}</pre>` : `<iframe id="mail" title="Prévia do e-mail" data-mapa="${mapa ? 1 : ''}"></iframe>`}</div>
    ${mapa ? '' : '<p class="small muted center">Toque num bloco da prévia para editar.</p>'}</aside>`;
}
const T = {
  inicio: () => `<div class="page-head"><div><span class="kicker">Blog</span><h1>Newsletter</h1></div><div class="row"><a class="btn" href="#crescimento">Blocos de inscrição</a><a class="btn primary" href="#montar">Abrir a edição da semana</a></div></div>
    <section class="card nl-proxima"><div><span class="mono small muted">PRÓXIMO PASSO</span><h2>A edição de 25/12 espera a sua revisão</h2><p class="small muted m-0">Montada na quinta às 14h, com o episódio 27 e 4 notícias. Sai quando o episódio for finalizado, sexta por volta das 9h.</p></div><ol class="nl-steps"><li class="feito">Montada</li><li class="agora">Revisar e aprovar</li><li>Estreia</li><li>Envio</li><li>Resultado</li></ol></section>
    <div class="stat-grid">${stat('Assinantes ativos', '1.284', '▲ 81 NA SEMANA')}${stat('Confirmam a inscrição', '83%', 'DE QUEM PEDIU')}${stat('Abertura estimada', '51%', 'MÉDIA DE 4 EDIÇÕES')}${stat('Clicaram', '13,2%', 'MÉDIA DE 4 EDIÇÕES')}</div>
    <div class="nl-grid"><section class="card"><h2>Edições</h2><ul class="plain nl-edicoes">${EDICOES.map((e) => `<li><a class="req-row" href="#${e.estado ? 'montar' : 'resultado'}"><span class="mono small muted">${e.dia}</span><span><strong>${E(e.assunto)}</strong><span class="mono small muted">${e.estado ? 'EM MONTAGEM' : `${N(e.env)} ENVIADOS · ${e.abr}% ABRIRAM · ${String(e.clq).replace('.', ',')}% CLICARAM`}</span></span></a></li>`).join('')}</ul></section>
    <section class="card"><h2>De onde vieram os assinantes</h2><p class="small muted">Confirmados nos últimos 30 dias.</p><ul class="plain nl-fontes">${ORIGENS.slice(0, 5).map((o) => `<li><span>${o[0]}</span>${barra(o[3] / 3.41)}<span class="mono small">${N(o[3])}</span></li>`).join('')}</ul><p class="small m-0"><a href="#crescimento">ver tudo em Crescimento</a></p></section></div>`,

  montar: () => `${cabecaEdicao('montar')}<div class="nl-grid"><div class="stack">
      <section class="card"><h2>Assunto e prévia</h2><label>Assunto<input id="assunto" maxlength="90" value="${E(st.assunto)}"></label><p class="mono small muted" id="conta"></p>
        <label>Texto de prévia<input id="previa" maxlength="120" value="${E(st.previa)}"><span class="field-help">A linha que aparece ao lado do assunto na caixa de entrada.</span></label>
        <p class="row small m-0"><button class="btn sm" data-act="sug">${ic('sparkles')} Sugerir assuntos</button></p>${st.sugestoes ? `<div class="nl-sug">${['Como encontrar propósito além da profissão? E mais 4 notícias', 'A escala feita por IA que deu 15 pacientes a um enfermeiro', 'No ar: João Pedro Maia. E o que mudou na saúde esta semana'].map((s) => `<button class="btn ghost sm" data-assunto="${E(s)}">${E(s)}</button>`).join('')}</div>` : ''}</section>
      <section class="card"><div class="row spread"><h2>Blocos <span class="mono small muted">${st.blocos.length}</span></h2>
        <details class="row-menu new-menu"><summary class="btn sm">${ic('plus')} Adicionar bloco ${ic('chevron-down')}</summary><div class="row-menu-list">${Object.entries(TIPOS).map(([k, t]) => `<button class="link" data-add="${k}"><b>${t.nome}</b><span class="small muted">${t.desc}</span></button>`).join('')}</div></details></div>
        <p class="small muted">Arraste para mudar a ordem. Bloco com etiqueta puxa o conteúdo do sistema e se atualiza sozinho.</p>${listaBlocos()}</section>
    </div>${previaCol()}</div>`,

  revisar: () => { const c = conferencia(); const ICO = { ok: 'circle-check', atencao: 'triangle-alert', trava: 'x', info: 'info' };
    return `${cabecaEdicao('revisar')}<div class="nl-grid"><div class="stack">
      <section class="card"><div class="row spread"><h2>Conferência automática</h2><span class="mono small muted">${c.filter((x) => x.n === 'ok').length} DE ${c.length} EM ORDEM</span></div>
        <ul class="plain nl-conf">${c.map((x) => `<li class="${x.n}"><span class="nl-conf-i">${ic(ICO[x.n])}</span><div><strong>${x.t}</strong><p class="small muted m-0">${E(x.d)}</p></div>${x.acao ? `<button class="btn sm" data-act="${x.act}">${x.acao}</button>` : ''}</li>`).join('')}</ul>
        ${travas() ? '<p class="notice notice-bad small">Com um item travado, a edição não pode ser aprovada.</p>' : ''}</section>
      <section class="card"><h2>Teste</h2><p class="small muted">O teste sai com [TESTE] no assunto e não conta nos números.</p><div class="row"><button class="btn" data-act="teste">${ic('send')} Enviar para mim</button><button class="btn ghost" data-act="teste">Enviar para as 3 caixas de teste</button></div><p class="small muted m-0">Caixas de teste: uma no Gmail, uma no Outlook e uma no iCloud, para ver onde o e-mail cai em cada um.</p></section>
      <section class="card"><h2>Comentários <span class="mono small muted">2</span></h2><ul class="plain nl-coment"><li><span class="mono small muted">YASMIN · QUI 16:02 · NO BLOCO RESUMÃO</span><p class="m-0">A da FDA ainda está como rascunho no blog. Publico hoje ou tiro?</p></li><li><span class="mono small muted">ACAUÃ · QUI 18:40 · NO ASSUNTO</span><p class="m-0">Prefiro começar pelo nome do convidado.</p></li></ul><p class="small muted m-0">Mesmo editor de comentários do resto do painel, com menção e anexo.</p></section>
      <section class="card"><h2>Aprovação</h2>${st.aprovada ? `<p class="m-0">${chip('aprovada', 'b-green')} <span class="small muted">por você, agora. Qualquer mudança no conteúdo pede nova aprovação.</span></p>` : `<p class="small muted">A gestão aprova aqui, ou pelo celular com um link, sem entrar no painel.</p><div class="row"><button class="btn" data-say="Geraria um link de aprovação para mandar no WhatsApp, como o das pautas e capas. Quem abre vê o e-mail inteiro, aprova ou pede ajustes.">Gerar link de aprovação</button></div>`}</section>
    </div>${previaCol()}</div>`; },

  enviar: () => { const op = (k, t, d) => `<label class="nl-opcao${st.gatilho === k ? ' on' : ''}"><input type="radio" name="gatilho" value="${k}" ${st.gatilho === k ? 'checked' : ''}><span><strong>${t}</strong><span class="small muted">${d}</span></span></label>`;
    const fila = st.pronta ? `<section class="card nl-fila"><div class="row spread"><h2>${st.enviando >= 100 ? 'Envio concluído' : st.enviando ? 'Enviando' : 'Pronta: esperando o episódio ser finalizado'}</h2>${st.enviando && st.enviando < 100 ? '<button class="btn sm" data-say="O envio para na hora. Quem já recebeu não recebe de novo ao retomar.">' + ic('pause') + ' Pausar</button>' : ''}</div>
        ${st.enviando ? `${barra(st.enviando, 'grande')}<p class="mono small muted" id="fila-n">${N(Math.round(12.84 * st.enviando))} DE 1.284 · 14 POR SEGUNDO · MOTOR: AMAZON SES</p>` : '<p class="small muted">A edição dispara quando alguém finaliza o episódio, com os links do YouTube e do Spotify. Às 9h30 a gestão e a produtora são avisadas se isso ainda não aconteceu. Se ninguém finalizar até as 12h, nada sai e a gestão é avisada.</p>'}
        <ul class="plain nl-log" id="log">${st.enviando ? '<li><span class="mono small muted">09:00:14</span> Yasmin finalizou o episódio 27, com os links.</li><li><span class="mono small muted">09:02:03</span> Link conferido e colocado no e-mail.</li><li><span class="mono small muted">09:02:05</span> Envio começou para 1.284 assinantes.</li>' : ''}${st.enviando >= 100 ? '<li><span class="mono small muted">09:03:37</span> Envio concluído: 1.267 entregues, 17 devolvidos.</li>' : ''}</ul>
        <div class="row">${st.enviando ? (st.enviando >= 100 ? '<a class="btn primary" href="#resultado">Ver o resultado</a>' : '') : '<button class="btn" data-act="estreia">Simular a finalização do episódio (só no protótipo)</button><button class="link small err" data-act="desarmar">cancelar o envio</button>'}</div></section>` : '';
    return `${cabecaEdicao('enviar')}${st.aprovada ? '' : '<p class="notice small">A edição ainda não foi aprovada. Aprove na aba Revisar para liberar o envio.</p>'}<div class="nl-grid"><div class="stack">${fila}
      <section class="card"><h2>Quando sai</h2><div class="nl-opcoes">${op('estreia', 'Quando o episódio for finalizado', 'Sexta, por volta das 9h. Dispara quando a equipe marca o episódio como publicado, com os links.')}${op('hora', 'Em dia e hora marcados', 'Para edição sem episódio ou edição especial.')}${op('agora', 'Agora', 'Depois de confirmar.')}</div></section>
      <section class="card"><h2>Para quem</h2><div class="nl-opcoes">${[['todos', 'Todos os assinantes ativos', '1.284 pessoas'], ['pro', 'Só profissionais da saúde', '742 pessoas que se identificaram assim'], ['ativos', 'Só quem abriu ou clicou nas últimas 8 edições', '1.021 pessoas']].map(([k, t, d]) => `<label class="nl-opcao${st.publico === k ? ' on' : ''}"><input type="radio" name="publico" value="${k}" ${st.publico === k ? 'checked' : ''}><span><strong>${t}</strong><span class="small muted">${d}</span></span></label>`).join('')}</div></section>
      <section class="card"><h2>Depois do envio</h2><div class="cat-row"><div><strong class="cat-name">Reenviar a quem não abriu</strong><p class="small muted m-0">Três dias depois, com outro assunto. Só uma vez.</p></div><span></span>${sw(false, 'LIGADO', 'DESLIGADO', 'nada')}</div><div class="cat-row"><div><strong class="cat-name">Resumo para a gestão</strong><p class="small muted m-0">Um aviso no sino 48 horas depois, com os números e o que mais foi clicado.</p></div><span></span>${sw(true, 'LIGADO', 'DESLIGADO', 'nada')}</div></section>
    </div><aside class="stack"><section class="card"><h2>Resumo</h2><dl class="kv"><dt>Assunto</dt><dd>${E(st.assunto)}</dd><dt>Sai</dt><dd>${{ estreia: 'quando o episódio 27 for finalizado', hora: 'no dia e na hora marcados', agora: 'agora' }[st.gatilho]}</dd><dt>Para</dt><dd>${{ todos: '1.284 assinantes ativos', pro: '742 profissionais da saúde', ativos: '1.021 assinantes que leem' }[st.publico]}</dd><dt>Motor</dt><dd>Amazon SES</dd><dt>Custo estimado</dt><dd class="mono">US$ 0,21</dd></dl></section>
      <section class="card"><h2>O que protege o envio</h2><ul class="nl-lista small"><li>Cada pessoa recebe uma vez só, mesmo que o servidor caia no meio.</li><li>Quem saiu, devolveu ou reclamou nunca entra na fila.</li><li>Devolução acima de 5% ou reclamação acima de 0,1% pausa o envio e avisa.</li><li>Se o SES recusar um envio, a fila para e a gestão é avisada na hora.</li></ul></section></aside></div>`; },

  resultado: () => { const blocos = [['Episódio da semana', 112, 52, 'ep'], ['Notícia em destaque', 49, 23, 'de'], ['Resumão', 38, 18, 're'], ['Quem vem por aí', 9, 4, 'ag'], ['O que achou?', 6, 3, 'en']]; const horas = [310, 120, 60, 40, 35, 30, 22, 15, 10, 8, 5, 4];
    return `${cabecaEdicao('resultado')}<div class="stat-grid">${stat('Entregues', '98,7%', '1.267 DE 1.284')}${stat('Abertura estimada', '52%', '▲ 3 PONTOS · 41% SEM A APPLE')}${stat('Clicaram', '14,3%', '▲ 2,5 PONTOS · 181 PESSOAS')}${stat('Clique de quem abriu', '27%', 'MÉDIA 24%')}${stat('Saíram', '3', '0,2%')}${stat('Reclamações', '0', 'LIMITE 0,1%')}</div>
    <div class="nl-grid"><div class="stack">
      <section class="card"><h2>O que esta edição mostrou</h2><ul class="nl-lista"><li>O episódio levou <strong>112 cliques</strong> ao YouTube, metade de todos os cliques.</li><li>A notícia sobre IA e escalas foi a mais clicada. <strong>Tecnologia</strong> lidera os cliques pela terceira semana.</li><li>No Outlook a abertura ficou 10 pontos abaixo do Gmail. Vale conferir se está caindo em Lixo eletrônico.</li><li>19 pessoas responderam à pergunta do fim: <strong>17 gostaram</strong>.</li></ul><p class="small muted m-0">Frases montadas pelo sistema a partir dos números, sem IA.</p></section>
      <section class="card"><h2>Onde clicaram</h2><ul class="plain nl-fontes">${blocos.map((b) => `<li><span>${b[0]}</span>${barra(b[2] * 1.9)}<span class="mono small">${b[1]} · ${b[2]}%</span></li>`).join('')}</ul>
        <details><summary class="small">Link por link</summary><ul class="plain nl-links">${[['Assistir no YouTube', 96], ['Enfermeiros dos EUA dizem que IA piora escalas…', 49], ['Argentina condena seis da equipe de saúde de Maradona…', 21], ['Ouvir no Spotify', 16], ['Acordo pode levar imunoterapia… ao SUS', 12], ['Gostei', 17], ['Não foi para mim', 2], ['Sair da lista', 3]].map((l) => `<li><span>${l[0]}</span><span class="mono small">${l[1]}</span></li>`).join('')}</ul></details></section>
      <section class="card"><h2>Primeiras 48 horas</h2><svg class="nl-horas" viewBox="0 0 240 60" preserveAspectRatio="none" role="img" aria-label="Aberturas a cada 4 horas">${horas.map((h, i) => `<rect x="${i * 20 + 2}" y="${60 - h / 310 * 58}" width="16" height="${h / 310 * 58}"/>`).join('')}</svg><p class="mono small muted nl-eixo"><span>SEX 9H</span><span>SEX 21H</span><span>SÁB 9H</span><span>SÁB 21H</span><span>DOM 9H</span></p><p class="small muted m-0">Quase metade abre nas primeiras 4 horas. O reenvio a quem não abriu, se ligado, sairia na segunda.</p></section>
      <section class="card"><h2>Por provedor de e-mail</h2><div class="table-wrap"><table><thead><tr><th>Provedor</th><th class="num">Enviados</th><th class="num">Entregues</th><th class="num">Abriram</th><th class="num">Clicaram</th></tr></thead><tbody>${PROVEDORES.map((p) => `<tr><td>${p[0]}</td>${p.slice(1).map((v) => `<td class="num mono">${typeof v === 'number' ? N(v) : v}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="small muted m-0">No iCloud a abertura é quase toda automática (o aplicativo abre sozinho). Por isso o clique é o número em que dá para confiar.</p></section>
      <section class="card"><h2>Quem saiu e por quê</h2><ul class="plain nl-links"><li><span>Recebo e-mails demais</span><span class="mono small">2</span></li><li><span>Não disse o motivo</span><span class="mono small">1</span></li></ul><p class="small muted m-0">Devolvidos: 9 endereços que não existem (desligados da lista) e 8 caixas cheias ou fora do ar (nova tentativa na próxima edição).</p></section>
    </div>${previaCol(Object.fromEntries(blocos.map((b) => [b[3], `${b[2]}% dos cliques`])))}</div>`; },

  assinantes: () => `<div class="page-head"><div><span class="kicker">Blog · newsletter</span><h1>Assinantes</h1></div><div class="row"><button class="btn" data-say="Baixaria a planilha com os filtros da tela.">Baixar planilha</button><button class="btn primary" data-say="Copiaria o endereço da página de assinatura, com a origem marcada para medir.">${ic('copy')} Copiar link para assinar</button></div></div>
    <div class="stat-grid">${stat('Ativos', '1.284')}${stat('Entraram na semana', '96')}${stat('Saíram na semana', '7')}${stat('Faltam confirmar', '41', 'LEMBRETE EM 24 H')}${stat('Leem sempre', '61%', 'ABREM OU CLICAM EM 3 DE 4')}${stat('Pararam de abrir', '118', '8 EDIÇÕES SEM ABRIR')}</div>
    <section class="card"><div class="row spread"><h2>Quem são</h2><span class="small muted">Resposta de um toque na página de obrigado. 68% responderam.</span></div><ul class="plain nl-fontes">${[['Médicos', 34], ['Outros profissionais da saúde', 24], ['Gestores e donos de clínica', 15], ['Estudantes', 9], ['Não são da área', 18]].map((p) => `<li><span>${p[0]}</span>${barra(p[1] * 2.9)}<span class="mono small">${p[1]}%</span></li>`).join('')}</ul></section>
    <section class="card"><div class="row spread"><h2>Lista</h2><div class="seg">${['Todos', 'Ativos', 'Faltam confirmar', 'Pararam de abrir', 'Saíram'].map((t, i) => `<button type="button" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div></div>
      <div class="table-wrap"><table><thead><tr><th>E-mail</th><th>Situação</th><th>Veio de</th><th>Perfil</th><th>Leitura</th><th class="num">Desde</th></tr></thead><tbody>${ASSINANTES.map((a) => `<tr><td class="mono raw">${a[0]}</td><td>${chip(a[1], { ativo: 'b-green', 'falta confirmar': 'b-amber', saiu: 'b-gray', devolvido: 'b-red' }[a[1]])}</td><td>${a[2]}</td><td>${a[3] || '<span class="muted">sem resposta</span>'}</td><td>${a[4] ? chip(a[4], a[4] === 'parou de abrir' ? 'b-amber' : 'b-gray') : ''}</td><td class="num mono">${a[5]}</td></tr>`).join('')}</tbody></table></div>
      <details class="top-gap"><summary class="small">Abrir uma pessoa: ana.lima@exemplo.com</summary><ul class="plain nl-log"><li><span class="mono small muted">22/12 10:14</span> Pediu para assinar no bloco do meio da matéria "Argentina condena seis da equipe de saúde de Maradona".</li><li><span class="mono small muted">22/12 10:15</span> Confirmou pelo e-mail. Texto aceito: versão de 20/12 da política de privacidade.</li><li><span class="mono small muted">22/12 10:15</span> Disse que é médica.</li><li><span class="mono small muted">25/12 09:03</span> Recebeu a edição de 25/12. Abriu às 9h41 e clicou em "Assistir no YouTube".</li></ul><p class="row small m-0"><button class="btn sm" data-say="Baixaria tudo o que o sistema guarda dessa pessoa (pedido de acesso, LGPD).">Baixar os dados dela</button><button class="link small err" data-say="Apagaria os dados e deixaria só o e-mail embaralhado na lista de quem não pode voltar a receber.">apagar os dados</button></p></details></section>
    <section class="card"><h2>Limpeza automática</h2><div class="cat-row"><div><strong class="cat-name">Tentar reconquistar quem parou de abrir</strong><p class="small muted m-0">Depois de 8 edições sem abrir nem clicar, um e-mail curto pergunta se a pessoa quer continuar. Sem resposta em 2 edições, ela é pausada. Isso protege a entrega para quem lê.</p></div><span class="mono small muted">118 NA FILA</span>${sw(true, 'LIGADO', 'DESLIGADO', 'nada')}</div></section>`,

  crescimento: () => `<div class="page-head"><div><span class="kicker">Blog · newsletter</span><h1>Crescimento</h1><p>De onde vêm os assinantes, e quanto cada lugar rende.</p></div></div>
    <section class="card"><div class="row spread"><h2>Entradas por origem</h2><div class="seg"><button type="button">7 dias</button><button type="button" class="on">30 dias</button><button type="button">90 dias</button></div></div>
      <div class="table-wrap"><table><thead><tr><th>Origem</th><th class="num">Viram</th><th class="num">Pediram</th><th class="num">Confirmaram</th><th class="num">Seguem lendo após 4 edições</th></tr></thead><tbody>${ORIGENS.map((o) => `<tr><td>${o[0]}</td><td class="num mono">${N(o[1])}</td><td class="num mono">${N(o[2])} · ${(o[2] / o[1] * 100).toFixed(1).replace('.', ',')}%</td><td class="num mono">${N(o[3])} · ${Math.round(o[3] / o[2] * 100)}%</td><td class="num mono">${o[4]}%</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted m-0">A faixa no celular traz volume, mas é a que menos confirma e a que menos fica. A página pós-gravação traz pouca gente, e quase todos ficam.</p></section>
    <div class="nl-grid"><section class="card"><h2>Matérias que mais trouxeram assinantes</h2><ul class="plain nl-links">${[[NOTICIAS[1].t, 64], [NOTICIAS[0].t, 51], [NOTICIAS[2].t, 33], [NOTICIAS[4].t, 19]].map((m) => `<li><span>${E(m[0])}</span><span class="mono small">${m[1]}</span></li>`).join('')}</ul><p class="small muted m-0">Ajuda a decidir que tipo de notícia vale escrever.</p></section>
      <section class="card"><h2>Posts com NEWS no Instagram</h2><ul class="plain nl-links">${[['Carrossel: 53% dos médicos são especialistas', 148], ['Carrossel: a condenação da equipe de Maradona', 121], ['Reel: lançamento do pulso.news', 96]].map((m) => `<li><span>${m[0]}</span><span class="mono small">${m[1]}</span></li>`).join('')}</ul><p class="small muted m-0">Cada post leva um link próprio no direct, então dá para saber qual trouxe quem.</p></section></div>
    <section class="card"><h2>Blocos de inscrição no blog</h2>${[['Topo da página inicial', 'A semana da saúde no seu e-mail', true], ['Meio da matéria', 'Depois do 3º parágrafo. Texto muda com a editoria da matéria.', true], ['Fim da matéria', 'Com o link para ver a última edição.', true], ['Faixa no celular', 'Aparece depois de metade da leitura e some com um toque. Não volta por 30 dias.', true], ['Janela que cobre a tela', 'Não usamos: interrompe a leitura e foge do tom do Pulso.', false]].map((b) => `<div class="cat-row${b[2] ? '' : ' off'}"><div><strong class="cat-name">${b[0]}</strong><p class="small muted m-0">${b[1]}</p></div>${b[2] ? '<button class="btn ghost sm" data-say="Abriria a janela com o título, a frase e o texto do botão deste bloco, com a prévia ao lado. Dá para testar dois textos e ver qual rende mais.">Editar</button>' : '<span></span>'}${sw(b[2], 'LIGADO', 'DESLIGADO', 'nada')}</div>`).join('')}</section>
    <section class="card"><h2>Depois de assinar</h2><div class="cat-row"><div><strong class="cat-name">Página de obrigado</strong><p class="small muted m-0">Pede para confirmar no e-mail, com o botão que abre o Gmail ou o Outlook, e faz a pergunta de perfil.</p></div><a class="btn ghost sm" href="publico.html#obrigado">Ver</a><span></span></div>
      <div class="cat-row"><div><strong class="cat-name">Depois de confirmar, levar para</strong><p class="small muted m-0">A matéria que a pessoa estava lendo. Sem matéria, a última edição. Espera 5 segundos, com "Ir agora" e "Ficar aqui".</p></div><button class="btn ghost sm" data-say="Abriria a janela: a matéria de origem · a última edição · o episódio da semana · a comunidade no WhatsApp · um endereço. E o tempo de espera.">Editar</button><a class="btn ghost sm" href="publico.html#confirmado">Ver</a></div>
      <div class="cat-row"><div><strong class="cat-name">E-mail de boas-vindas</strong><p class="small muted m-0">Sai na confirmação: o que a pessoa vai receber, a última edição e os 3 episódios mais vistos. 71% abrem.</p></div><button class="btn ghost sm" data-say="Abriria o mesmo editor em blocos, com o modelo de boas-vindas.">Editar</button>${sw(true, 'LIGADO', 'DESLIGADO', 'nada')}</div></section>
    <section class="card"><h2>Quem entrou em cada mês ainda lê?</h2><div class="table-wrap"><table><thead><tr><th>Entrou em</th><th class="num">Pessoas</th><th class="num">Após 4 edições</th><th class="num">Após 8</th><th class="num">Após 12</th></tr></thead><tbody><tr><td>Outubro</td><td class="num mono">412</td><td class="num mono">91%</td><td class="num mono">84%</td><td class="num mono">79%</td></tr><tr><td>Novembro</td><td class="num mono">503</td><td class="num mono">89%</td><td class="num mono">81%</td><td class="num mono muted">em curso</td></tr><tr><td>Dezembro</td><td class="num mono">369</td><td class="num mono">87%</td><td class="num mono muted">em curso</td><td class="num mono muted"></td></tr></tbody></table></div></section>`,

  motores: () => `<div class="page-head"><div><span class="kicker">Gestão · integrações</span><h1>Envio da newsletter</h1><p>Quem entrega os e-mails é o Amazon SES. Lista, conteúdo e números ficam no Studio.</p></div><div class="row"><button class="btn" data-say="Mandaria uma edição de teste para as caixas no Gmail, no Outlook e no iCloud e mostraria: aceito, entregue, autenticação e onde caiu.">Teste de entrega</button></div></div>
    <section class="card"><h2>Motor</h2><div class="cat-row nl-motor"><div><p class="row m-0"><strong class="cat-name">Amazon SES</strong>${chip('ativo', 'b-green')}${chip('liberado para enviar', 'b-gray')}</p><p class="small muted m-0">Remetente news@pulsopodcast.com · região us-east-2.</p><p class="mono small muted m-0">US$ 0,16 POR MIL E-MAILS · SEM MENSALIDADE</p><p class="small muted m-0">Entregue, devolvido, aberto, clicado e reclamação chegam na hora, por aviso.</p></div><button class="btn ghost sm" data-say="Testaria a conexão com um e-mail para você.">Testar</button><span></span></div>
      <p class="small muted m-0">Convites, senhas e avisos da equipe continuam saindo pela Brevo, em outro domínio. O que acontecer com a newsletter não mexe na entrega deles.</p></section>
    <section class="card"><div class="row spread"><h2>Saúde do envio</h2><span class="mono small muted">CONFERIDO HOJE, 07:00</span></div><ul class="plain nl-conf">${[['ok', 'Domínio de envio', 'pulsopodcast.com, verificado no SES.'], ['ok', 'Assinatura do domínio (DKIM)', 'Os três registros respondem.'], ['ok', 'Endereço de retorno e SPF', 'mail.pulsopodcast.com aponta para o SES.'], ['atencao', 'Política do domínio (DMARC)', 'Está em "só observar". Depois de 4 semanas sem problema, vale subir para "quarentena".'], ['ok', 'Sair em um clique', 'Presente em todo e-mail, como o Gmail e o Yahoo exigem.'], ['ok', 'Devoluções e reclamações', '0,7% e 0,02% nos últimos 30 dias. A AWS revisa a conta a partir de 5% e 0,1%.']].map((x) => `<li class="${x[0]}"><span class="nl-conf-i">${ic(x[0] === 'ok' ? 'circle-check' : 'triangle-alert')}</span><div><strong>${x[1]}</strong><p class="small muted m-0">${x[2]}</p></div></li>`).join('')}</ul><p class="small muted m-0">O sistema consulta esses registros sozinho todo dia e avisa quando algo sai do lugar.</p></section>
    <section class="card"><h2>Quanto custa, pelo preço público de 27/12/2026</h2><div class="table-wrap"><table><thead><tr><th>Lista</th><th class="num">E-mails por mês</th><th class="num">Amazon SES</th></tr></thead><tbody><tr><td>1.000 assinantes</td><td class="num mono">5.000</td><td class="num mono">US$ 0,80</td></tr><tr><td>3.000 assinantes</td><td class="num mono">15.000</td><td class="num mono">US$ 2,40</td></tr><tr><td>10.000 assinantes</td><td class="num mono">50.000</td><td class="num mono">US$ 8,00</td></tr></tbody></table></div><p class="small muted m-0">Cinco edições por mês mais boas-vindas.</p></section>`,
};

// ---------------------------------------------------------------- desenhar e ligar
function previa() {
  const f = $('#mail'); const pesoEl = $('#peso'); if (pesoEl) pesoEl.textContent = `${peso()} KB`;
  if ($('#i-assunto')) { $('#i-assunto').textContent = st.assunto; $('#i-previa').textContent = st.previa; }
  if ($('#conta')) $('#conta').textContent = `${st.assunto.length} CARACTERES · NO CELULAR APARECEM UNS 40`;
  if (!f) return;
  const mapa = f.dataset.mapa ? T.mapaAtual : null; const y = f.contentDocument?.scrollingElement?.scrollTop || 0;
  f.srcdoc = htmlEmail(mapa).replace('</head>', `<style>[data-b]{cursor:pointer}[data-b].sel>td{box-shadow:inset 4px 0 0 #7A5CFF}.mapa{float:right;margin:0 0 8px 12px;padding:4px 8px;border-radius:4px;background:#0A0A0A;color:#fff;font:600 12px/1.3 Inter,Arial,sans-serif}</style></head>`);
  f.onload = () => { const d = f.contentDocument; d.scrollingElement.scrollTop = y;
    d.querySelectorAll('[data-b]').forEach((tr) => { tr.classList.toggle('sel', !mapa && tr.dataset.b === st.aberto); if (!mapa) tr.addEventListener('click', (e) => { e.preventDefault(); st.aberto = tr.dataset.b; if (tela() !== 'montar') { location.hash = 'montar'; return; } desenha(true); }); });
    d.querySelectorAll('a').forEach((x) => x.addEventListener('click', (e) => e.preventDefault())); };
}
function desenha(manter) {
  const k = T[tela()] ? tela() : 'inicio'; const y = scrollY;
  if (k === 'resultado') T.mapaAtual = { ep: '52% dos cliques', de: '23% dos cliques', re: '18% dos cliques', ag: '4% dos cliques', en: '3% dos cliques' };
  $('#tela').innerHTML = T[k](); const ed = PASSOS.some(([p]) => p === k);
  $('#menu').innerHTML = TELAS.map(([h, t]) => `<a href="#${h}" class="${h === k || (h === 'montar' && ed) ? 'on' : ''}">${t}</a>`).join('');
  previa(); if (manter) scrollTo(0, y); else scrollTo(0, 0);
}
const diz = (t) => { const a = $('#aviso'); if (a) { a.textContent = t; a.hidden = false; a.scrollIntoView({ block: 'nearest' }); } else alert(t); };
const mover = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-go],[data-act],[data-say],[data-abre],[data-olho],[data-mv],[data-rm],[data-add],[data-w],[data-nmv],[data-nrm],[data-nadd],[data-assunto],[data-motor]'); if (!el) return; const d = el.dataset;
  if (d.go) { location.hash = d.go; return; }
  if (d.say) { diz(d.say); return; }
  if (d.abre) st.aberto = st.aberto === d.abre ? null : d.abre;
  else if (d.olho) { const b = st.blocos[d.olho]; b.on = b.on === false; }
  else if (d.mv) { const [i, s] = d.mv.split('.').map(Number); mover(st.blocos, i, s); }
  else if (d.rm) st.blocos.splice(Number(d.rm), 1);
  else if (d.add) { const id = `b${Date.now()}`; st.blocos.push({ id, tipo: d.add, ...structuredClone(NOVO[d.add]) }); if (d.add === 'destaque') st.blocos.at(-1).noticia = NOTICIAS[4]; if (d.add === 'resumao') st.blocos.at(-1).noticias = [NOTICIAS[4]]; st.aberto = id; }
  else if (d.w) st.w = d.w;
  else if (d.nmv) { const [id, i, s] = d.nmv.split('.'); mover(st.blocos.find((b) => b.id === id).noticias, Number(i), Number(s)); }
  else if (d.nrm) { const [id, i] = d.nrm.split('.'); st.blocos.find((b) => b.id === id).noticias.splice(Number(i), 1); }
  else if (d.nadd) st.blocos.find((b) => b.id === d.nadd).noticias.push(NOTICIAS.find((x) => !usadas().includes(x)));
  else if (d.assunto) st.assunto = d.assunto;
  else if (d.motor) st.motor = d.motor;
  else if (d.act === 'sug') st.sugestoes = !st.sugestoes;
  else if (d.act === 'teste') st.teste = true;
  else if (d.act === 'tira-fora') st.blocos.forEach((b) => { if (b.tipo === 'resumao') b.noticias = b.noticias.filter((x) => x.ar); });
  else if (d.act === 'aprovar') st.aprovada = true;
  else if (d.act === 'armar') st.pronta = true;
  else if (d.act === 'desarmar') { st.pronta = false; st.enviando = 0; }
  else if (d.act === 'estreia') { st.enviando = 1; desenha(true); const t = setInterval(() => { st.enviando = Math.min(100, st.enviando + 9); if (tela() === 'enviar') desenha(true); if (st.enviando >= 100) clearInterval(t); }, 450); return; }
  else if (d.act === 'nada') return;
  if (d.olho || d.mv || d.rm || d.add || d.nmv || d.nrm || d.nadd || d.assunto || d.act === 'tira-fora') st.aprovada = false; // mudou o conteúdo: pede nova aprovação
  desenha(true);
});
document.addEventListener('input', (e) => { const t = e.target;
  if (t.id === 'assunto') st.assunto = t.value; else if (t.id === 'previa') st.previa = t.value;
  else if (t.dataset.f) { const [id, f] = t.dataset.f.split('.'); st.blocos.find((b) => b.id === id)[f] = t.value; } else return;
  st.aprovada = false; previa(); });
document.addEventListener('change', (e) => { const t = e.target;
  if (t.name === 'gatilho') { st.gatilho = t.value; desenha(true); } else if (t.name === 'publico') { st.publico = t.value; desenha(true); }
  else if (t.dataset.pick) { st.blocos.find((b) => b.id === t.dataset.pick).noticia = NOTICIAS[t.value]; st.aprovada = false; desenha(true); } });
// arrastar os blocos
let pego = null;
document.addEventListener('dragstart', (e) => { const li = e.target.closest?.('.nl-bloco'); if (li) { pego = Number(li.dataset.i); e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', (e) => { const li = e.target.closest?.('.nl-bloco'); if (li && pego !== null) { e.preventDefault(); $$('.nl-bloco').forEach((x) => x.classList.toggle('alvo', x === li)); } });
document.addEventListener('drop', (e) => { const li = e.target.closest?.('.nl-bloco'); if (!li || pego === null) return; e.preventDefault(); const para = Number(li.dataset.i); const [b] = st.blocos.splice(pego, 1); st.blocos.splice(para, 0, b); pego = null; st.aprovada = false; desenha(true); });
addEventListener('hashchange', () => desenha()); desenha();
