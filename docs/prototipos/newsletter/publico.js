/* Páginas públicas da newsletter (protótipo). No site, tudo funciona sem JavaScript: o formulário é um envio comum.
   O JavaScript só acrescenta a contagem do redirecionamento, a faixa do celular e a resposta de um toque. */
const $ = (s) => document.querySelector(s);
const form = (id, botao = 'Assinar') => `<form class="nl-form" data-assina><label class="sr" for="${id}">Seu e-mail</label><input id="${id}" type="email" required placeholder="seu@email.com" autocomplete="email" inputmode="email"><button class="b">${botao}</button></form>`;
const fino = `<p class="nl-fine">Toda sexta, logo depois do episódio. Sair é um clique. <a href="#assinar">Privacidade</a></p>`;
const PERFIS = ['Médico ou médica', 'Outro profissional da saúde', 'Gestor ou dono de clínica', 'Estudante', 'Não sou da área'];
const amostra = () => montarEmail({ previa: '', blocos: [
  { id: 'a', tipo: 'abertura', texto: 'O episódio de Natal acabou de entrar no ar. E a semana teve IA cobrada por enfermeiros, uma condenação que alcança a equipe inteira e uma negociação que pode chegar ao SUS.' },
  { id: 'e', tipo: 'episodio', porque: 'João Pedro conta como as dúvidas e o estudo o aproximaram da fé, e por que razão e crença podem andar juntas.' },
  { id: 'd', tipo: 'destaque', noticia: NOTICIAS[0] }, { id: 'r', tipo: 'resumao', noticias: [NOTICIAS[1], NOTICIAS[2]] }] });
const P = {
  assinar: ['Página de assinatura', () => `<section class="hero"><h1>A semana da saúde no seu e-mail</h1><p>Toda sexta, o episódio novo do Pulso e as notícias que mudam o trabalho de quem cuida. Cinco minutos de leitura.</p>${form('e1')}${fino}
      <p class="nl-prova"><span><b>1.284</b> pessoas recebem</span><span><b>Grátis</b>, sem anúncio no meio do texto</span><span><b>Um e-mail</b> por semana</span></p></section>
    <section class="nl-faixa"><h2>Veja a última edição</h2><p>É isto que chega na sua caixa de entrada.</p><div class="nl-folha"><iframe title="Última edição" id="amostra"></iframe></div></section>
    <section class="nl-arq"><h2>Edições anteriores</h2><ul>${EDICOES.slice(1).map((e) => `<li><a href="#assinar"><b>${e.assunto}</b><span>${e.dia}/2026</span></a></li>`).join('')}</ul></section>`],
  materia: ['Matéria com os blocos de inscrição', () => `<article class="art"><p class="meta num"><b>Legislação</b><time>22 dez. 2026</time><span>4 min de leitura</span></p><h1>${NOTICIAS[1].t}</h1><p class="deck">${NOTICIAS[1].d}</p>
    <div class="body"><p>Um tribunal argentino condenou seis integrantes da equipe que cuidava de Diego Maradona por homicídio culposo. A decisão, anunciada na terça-feira, 22 de dezembro, em San Isidro, perto de Buenos Aires, deu a maior pena ao neurocirurgião Leopoldo Luque: 10 anos.</p>
      <p>Para quem trabalha na saúde, o caso chama atenção pelo alcance. As condenações atingem médico, psiquiatra, psicólogo, enfermeiros e a responsável pela coordenação do cuidado em casa.</p>
      <h2>As penas vão de 3 a 10 anos</h2><p>O tribunal fixou punições diferentes para cada réu. A psiquiatra Agustina Cosachov recebeu 9 anos, e a coordenadora de cuidados domiciliares Nancy Forlini, 8.</p>
      <aside class="nl-inline" aria-labelledby="h-in"><h2 id="h-in">Notícias como esta, toda sexta</h2><p>Esta matéria é de Legislação. Na newsletter ela vem resumida com as outras da semana, junto com o episódio novo do Pulso.</p>${form('e2')}<p class="nl-fine">Sair é um clique. <a href="#assinar">Privacidade</a></p></aside>
      <p>O psicólogo Carlos Diaz foi condenado a 4 anos, e dois enfermeiros, a 3 anos cada. As prisões só ocorrem depois que as sentenças se tornarem definitivas.</p>
      <p>O caso reacende a discussão sobre a responsabilidade de cada membro de uma equipe multiprofissional, inclusive no cuidado em casa.</p></div>
    <section class="nl-fim" aria-labelledby="h-fim"><h2 id="h-fim">Chegou até aqui? A newsletter é para você</h2><p>O episódio da semana e as notícias da saúde, toda sexta, em cinco minutos.</p>${form('e3')}<p class="nl-fine"><a href="#assinar">Ver a última edição antes de assinar</a></p></section></article>
    <div class="nl-barra-cel on" id="faixa"><span>A semana da saúde no seu e-mail</span><a class="b" href="#assinar">Assinar</a><button class="x" aria-label="Fechar" id="fx">×</button></div>`],
  obrigado: ['Obrigado: falta confirmar', () => `<section class="nl-passo"><ol class="nl-etapas"><li class="ok">E-mail informado</li><li class="on">Confirmar no e-mail</li><li>Pronto</li></ol><h1>Falta um passo: confirme no seu e-mail</h1><p>Mandamos um link para <b>ana@gmail.com</b>. É só tocar nele para começar a receber.</p>
      <div class="acts"><a class="b" href="#confirmado">Abrir o Gmail</a><a class="b line" href="#obrigado" data-diz="Enviamos de novo. Se não aparecer, olhe em Promoções e em Spam.">Não chegou? Enviar de novo</a></div><p class="nl-fine" id="dito"><a href="#assinar">Digitei o e-mail errado</a></p>
      <div class="nl-caixa"><h2>Enquanto isso: você é…</h2><p>Um toque. Ajuda a gente a escolher as notícias que entram.</p><div class="nl-chips" id="perfil">${PERFIS.map((p) => `<button type="button" aria-pressed="false">${p}</button>`).join('')}</div><p class="nl-fine" id="perfil-ok" hidden>Anotado. Obrigado.</p></div></section>`],
  confirmado: ['Confirmado, com redirecionamento', () => `<section class="nl-passo"><ol class="nl-etapas"><li class="ok">E-mail informado</li><li class="ok">Confirmado</li><li class="on">Pronto</li></ol><h1>Assinatura confirmada</h1><p>A próxima edição chega na sexta, logo depois do episódio. Já mandamos a última para você não esperar.</p>
      <div class="nl-volta" id="volta"><p>Voltando para a matéria que você estava lendo em <b id="seg">5</b> segundos.</p><div class="acts"><a class="b" href="#materia">Ir agora</a><button class="b line" type="button" id="fica">Ficar aqui</button></div></div>
      <div class="nl-links-pub"><a href="#assinar"><b>Ler a última edição</b><span>25/12</span></a><a href="#materia"><b>Assistir ao episódio da semana</b><span>EP.027</span></a><a href="#materia"><b>Entrar na comunidade no WhatsApp</b><span>avisos em primeira mão</span></a></div></section>`],
  preferencias: ['Preferências (link no rodapé do e-mail)', () => `<section class="nl-passo"><h1>Suas preferências</h1><p>ana@gmail.com · assinante desde 22/12/2026</p>
      <div class="nl-caixa"><h2>Você é…</h2><p>Muda as notícias que aparecem primeiro.</p><div class="nl-chips">${PERFIS.map((p, i) => `<button type="button" aria-pressed="${i === 0}">${p}</button>`).join('')}</div></div>
      <div class="nl-caixa"><h2>Dar um tempo</h2><p>Pausa por 30 dias e volta sozinha. Nada se perde.</p><button class="b line" type="button">Pausar por 30 dias</button></div>
      <div class="nl-caixa"><h2>Sair da lista</h2><p>Para de receber agora. Dá para voltar quando quiser.</p><a class="b line" href="#sair">Sair da lista</a></div></section>`],
  sair: ['Saiu da lista', () => `<section class="nl-passo"><h1>Você saiu da lista</h1><p>Não vamos mais mandar a newsletter para ana@gmail.com.</p>
      <div class="nl-caixa"><h2>Quer dizer por quê?</h2><p>Não é obrigatório. Ajuda a melhorar.</p><div class="nl-chips">${['Recebo e-mails demais', 'O conteúdo não é para mim', 'Não lembro de ter assinado', 'Outro motivo'].map((p) => `<button type="button" aria-pressed="false">${p}</button>`).join('')}</div></div>
      <p class="nl-fine"><a href="#confirmado">Foi engano? Voltar a receber</a></p></section>`],
};
let relogio = null;
function abre() {
  const k = P[location.hash.slice(1)] ? location.hash.slice(1) : 'assinar'; clearInterval(relogio);
  $('#pg').innerHTML = P[k][1](); $('#ir').value = k; scrollTo(0, 0);
  if ($('#amostra')) $('#amostra').srcdoc = amostra();
  if ($('#seg')) { let s = 5; relogio = setInterval(() => { s -= 1; if (!$('#seg')) return clearInterval(relogio); $('#seg').textContent = Math.max(0, s); if (s <= 0) { clearInterval(relogio); $('#volta').firstElementChild.textContent = 'No site, a matéria abriria agora. Aqui no protótipo a página fica parada.'; } }, 1000);
    $('#fica').addEventListener('click', () => { clearInterval(relogio); $('#volta').firstElementChild.textContent = 'Tudo certo. Você fica nesta página.'; $('#fica').remove(); }); }
}
$('#ir').innerHTML = Object.entries(P).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('');
$('#ir').addEventListener('change', (e) => { location.hash = e.target.value; });
document.addEventListener('submit', (e) => { if (e.target.matches('[data-assina]')) { e.preventDefault(); location.hash = 'obrigado'; } });
document.addEventListener('click', (e) => {
  const chip = e.target.closest('.nl-chips button'); if (chip) { chip.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === chip)); const ok = $('#perfil-ok'); if (ok) ok.hidden = false; }
  if (e.target.id === 'fx') $('#faixa').classList.remove('on');
  const d = e.target.closest('[data-diz]'); if (d) { e.preventDefault(); $('#dito').textContent = d.dataset.diz; }
});
addEventListener('hashchange', abre); abre();
