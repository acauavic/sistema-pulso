/* Dados do protótipo. Reais: EP.027, as notícias (Studio, semana de 21/12/2026), a agenda de estreias e os preços públicos de 27/12/2026.
   De exemplo: quantidade de assinantes e todos os números de envio, abertura, clique e origem. */
const NOTICIAS = [
  { t: 'Enfermeiros dos EUA dizem que IA piora escalas e aumenta o trabalho em hospital', d: 'Relato do The Guardian cita até 15 pacientes por profissional na Flórida. Na Califórnia, sindicatos cobram salvaguardas, e empresas e hospitais defendem as ferramentas.', m: 'quem compra ou usa esse tipo de ferramenta precisa decidir quem confere a escala antes de ela valer.', s: 'The Guardian, via AI.info', tema: 'Tecnologia', ar: true },
  { t: 'Argentina condena seis da equipe de saúde de Maradona; neurocirurgião pega 10 anos', d: 'Tribunal de San Isidro considerou o grupo culpado por homicídio culposo. As prisões só ocorrem quando as sentenças forem definitivas.', m: 'a decisão alcança médico, psiquiatra, psicólogo, enfermeiros e quem coordenava o cuidado em casa.', s: 'Vanguarda do Norte', tema: 'Legislação', ar: true },
  { t: 'Acordo pode levar imunoterapia contra quatro tipos de câncer ao SUS', d: 'O desconto negociado com a fabricante do pembrolizumabe é sigiloso. A ampliação alcançaria 18 mil pacientes em três anos.', m: 'a oferta ainda depende de o acordo virar ampliação de uso na rede pública.', s: 'Veja Saúde', tema: 'Oncologia', ar: true },
  { t: 'FDA aprova primeiro tratamento para forma grave da doença de Sjögren', d: 'O ianalumabe, injeção mensal, age na causa da doença em adultos, e não só no alívio da secura.', m: 'reumatologistas e oftalmologistas dos EUA ganham uma opção que age na doença.', s: 'FDA', tema: 'Regulação', ar: false },
  { t: 'Estimulação elétrica recupera movimentos em 47 pessoas paralisadas', d: 'A pesquisa acompanhou pessoas com lesão completa que voltaram a ter movimentos voluntários após estímulo na medula.', m: 'é resultado de pesquisa, ainda não é tratamento disponível.', s: 'Olhar Digital', tema: 'Pesquisa', ar: true },
];
const NOVO = { // o que cada bloco traz ao ser acrescentado
  texto: { titulo: 'Recado da equipe', texto: 'Na semana que vem a newsletter sai na sexta, dia 1º, junto com o primeiro episódio da nova temporada.' },
  citacao: { frase: '[a fala escolhida na transcrição do episódio entra aqui]', quem: 'João Pedro Maia, no episódio 27' },
  agenda: { itens: [{ dia: 'sex 01/01', nome: 'Elainne Ourives' }, { dia: 'sex 08/01', nome: 'Luiza Cureau' }, { dia: 'sex 15/01', nome: 'Taryana Rocha' }] },
  apoio: { marca: 'Marca parceira (exemplo)', texto: 'Uma frase do patrocinador da semana, escrita com ele e aprovada pela gestão.' },
  comunidade: { texto: 'É na comunidade do Pulso no WhatsApp que o episódio é avisado em primeira mão, além de sorteios e convites para gravações.' },
  enquete: { pergunta: 'O que achou desta edição?' },
  abertura: { texto: '' }, destaque: { noticia: NOTICIAS[4] }, resumao: { noticias: [NOTICIAS[4]] }, episodio: { porque: '' },
};
const EDICOES = [ // últimas edições (exemplo)
  { dia: '25/12', assunto: 'João Pedro Maia no Pulso, e a IA que bagunçou a escala dos enfermeiros', env: 1284, abr: 52, clq: 14.3, estado: 'agora' },
  { dia: '18/12', assunto: 'Sandro Ferraz: como escapar de um sistema que adoece os médicos', env: 1203, abr: 55, clq: 16.1 },
  { dia: '11/12', assunto: 'Cinco notícias que mudam o consultório em 2027', env: 1118, abr: 47, clq: 9.8 },
  { dia: '04/12', assunto: 'Fabiana Bertotti e os segredos da oratória para quem atende', env: 1042, abr: 50, clq: 12.4 },
];
const PROVEDORES = [['Gmail', 812, '99,1%', '54%', '15%'], ['Outlook e Hotmail', 214, '97,2%', '44%', '11%'], ['iCloud', 96, '100%', '71%', '9%'], ['Yahoo', 58, '98,3%', '40%', '10%'], ['Corporativo e outros', 104, '96,2%', '47%', '17%']];
const ORIGENS = [['Página de assinatura', 1940, 388, 341, 93], ['NEWS no Instagram', 1120, 402, 322, 84], ['Bloco no meio da matéria', 18420, 212, 171, 88], ['Fim da matéria', 9870, 148, 126, 91], ['Faixa no celular', 22300, 96, 61, 72], ['Descrição do YouTube', 640, 58, 49, 90], ['Página pós-gravação', 86, 31, 29, 97]];
const ASSINANTES = [['ana.lima@exemplo.com', 'ativo', 'Bloco no meio da matéria', 'Médica', 'lê sempre', '22/12'], ['consultorio.sul@exemplo.com', 'ativo', 'NEWS no Instagram', 'Gestor de clínica', 'lê sempre', '22/12'], ['r.moraes@exemplo.com', 'falta confirmar', 'Página de assinatura', '', '', '22/12'], ['julia.enf@exemplo.com', 'ativo', 'NEWS no Instagram', 'Enfermeira', 'lê às vezes', '21/12'], ['p.teixeira@exemplo.com', 'saiu', 'Fim da matéria', 'Não é da área', '', '19/12'], ['contato@exemplo.com', 'devolvido', 'Página de assinatura', '', '', '18/12'], ['m.duarte@exemplo.com', 'ativo', 'Descrição do YouTube', 'Estudante', 'parou de abrir', '02/11']];
