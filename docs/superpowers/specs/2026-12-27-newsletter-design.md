# Newsletter do pulso.news dentro do Studio: desenho (versão 4)

Data: 27/12/2026 · Status: **aguardando aprovação do Acauã, nada construído**
Protótipo navegável: `docs/prototipos/newsletter/index.html` (painel) e `publico.html` (páginas públicas).

Substitui a versão da manhã e a parte "Newsletter" de `2026-12-22-blog-e-newsletter-design.md`. O que esta versão acrescenta:
editor em blocos, revisão com conferência automática, envio pelo Amazon SES, medição própria, páginas de inscrição e de obrigado,
blocos dentro das matérias e as análises para decidir.

## A ideia central

**O Studio é o sistema de e-mail marketing. O motor só entrega.**

Lista de assinantes, conteúdo, prévia, aprovação, fila de envio, medição de abertura e de clique, saída da lista e relatórios ficam no
Studio. O motor (o Amazon SES) recebe o e-mail pronto e entrega. Isso dá três coisas:

- Os números são os mesmos com qualquer motor, e o histórico não se perde numa troca.
- Dá para somar um segundo motor de reserva depois, sem refazer nada.
- Os dados cruzam com o que só o Studio sabe: episódio, matéria, tema, post do Instagram, patrocinador.

## O motor: Amazon SES

Decidido pelo Acauã em 27/12/2026: o envio sai pelo **Amazon SES**, na conta nova da AWS (projeto na região `us-east-2`), com o
remetente **news@pulsopodcast.com**. Oracle e Brevo saem do plano da newsletter. A Brevo continua só com convites e senhas.

| | Amazon SES |
|---|---|
| O que é | Serviço de entrega da AWS. Lista, editor e campanha são do Studio |
| Preço público em 27/12/2026 | Plano Essentials: US$ 0,16 por mil e-mails, sem mensalidade |
| 1.000 assinantes (5 mil e-mails/mês) | US$ 0,80 |
| 10.000 assinantes (50 mil e-mails/mês) | US$ 8,00 |
| Situação da conta em 27/12/2026 | Já liberada para enviar: até 50.000 e-mails por dia e 14 por segundo, cadastrada como envio de marketing |
| Eventos | Envio, entrega, abertura, clique, devolução, reclamação, recusa e atraso, avisados na hora ao Studio |
| Sair em um clique | Aceita os cabeçalhos que o Gmail exige, escritos pelo Studio |
| Bloqueio automático | Quem devolveu ou reclamou não recebe mais (lista da conta) |
| Região | Só `us-east-2`: a conta nova não cria nada fora dela |
| O que não tem nesta conta | O painel de entregabilidade da AWS. A "Saúde do envio" do Studio cobre |

O encaixe do motor continua separado do resto (`services/mailEngines/ses.js`), então trocar ou somar outro motor depois não mexe
na lista, no editor nem nos números.

**O domínio pulsopodcast.com, conferido na conta em 27/12/2026:**

| Item | Situação |
|---|---|
| Domínio verificado no SES | Feito |
| Assinatura do domínio (DKIM) | Feita, com os três registros no Cloudflare |
| Política do domínio (DMARC) | Feita, em "só observar" (`p=none`), sem endereço de relatório |
| Endereço de retorno próprio (`mail.pulsopodcast.com`) | Ligado no SES em 27/12. **Faltam os dois registros no Cloudflare** |
| Caixa para receber em `news@pulsopodcast.com` | **Falta.** O domínio não recebe e-mail, então resposta de leitor se perde |
| Aviso de eventos para o Studio | **Falta.** Existe só o conjunto de configuração padrão, sem destino |

- O domínio foi registrado em 05/12/2026. Domínio novo não tem reputação: as primeiras edições saem para poucos e o volume sobe
  aos poucos. Como a lista começa do zero, isso acontece naturalmente.
- O blog continua em `blog.podcastpulso.com`. Remetente e links em domínios diferentes funcionam, mas vale testar se algum filtro estranha.

## A jornada de quem assina

1. **Vê um convite** no blog, no Instagram (palavra NEWS), na descrição do episódio ou na página pós-gravação.
2. **Informa só o e-mail.** Funciona sem JavaScript.
3. **Página de obrigado:** "Falta um passo: confirme no seu e-mail", com o botão que abre o Gmail ou o Outlook (o sistema sabe pelo
   endereço), "Enviar de novo" e "Digitei errado". Enquanto isso, uma pergunta de um toque: "Você é…" (médico, outro profissional da
   saúde, gestor ou dono de clínica, estudante, não sou da área).
4. **Confirma pelo link.** Quem não confirma recebe um lembrete em 24 horas, uma vez só.
5. **Página de confirmado, com redirecionamento:** volta sozinha, em 5 segundos, para a matéria que a pessoa estava lendo. Tem "Ir
   agora" e "Ficar aqui". O destino é configurável: matéria de origem, última edição, episódio da semana, comunidade ou um endereço.
6. **E-mail de boas-vindas** na hora: o que ela vai receber, a última edição e os episódios mais vistos.
7. **Toda sexta** recebe a edição. No rodapé: ver no navegador, preferências e sair.
8. **Preferências:** mudar o perfil, pausar por 30 dias ou sair. Sair é um clique, sem login, e pergunta o motivo sem obrigar.

### Blocos de inscrição

| Onde | Como |
|---|---|
| Topo da página inicial do blog | Título, frase e o campo |
| Meio da matéria | Depois do 3º parágrafo. O texto cita a editoria da matéria |
| Fim da matéria | Com o link para ver a última edição antes de assinar |
| Faixa no celular | Aparece depois de metade da leitura, some com um toque e não volta por 30 dias |
| Página `/newsletter` | Assinar, a última edição inteira e o arquivo das anteriores |
| Palavra NEWS no Instagram | O direct leva um link próprio de cada post |
| Página pós-gravação e portal do convidado | Uma caixa "Quero receber a newsletter", desmarcada |
| Descrição do YouTube e QR Code | Link curto com a origem |

Cada bloco liga e desliga no Studio, tem o texto editável e mostra quantos viram, pediram e confirmaram. Dá para testar dois textos no
mesmo bloco. **Janela que cobre a tela não entra**: interrompe a leitura e foge do tom do Pulso.

O arquivo público das edições também serve ao Google: cada edição vira uma página.

## A jornada de quem monta (Yasmin)

Uma tela, quatro abas na ordem do trabalho: **Montar, Revisar, Enviar, Resultado**. Cada aba tem um botão principal.

### Montar: arrasta e solta, em blocos

Decidido pelo Acauã em 27/12/2026: **arrasta e solta, mas em blocos**. A liberdade é de montar; cada bloco só oferece o que
funciona em todo aplicativo de e-mail.

- **Paleta de blocos** ao lado do e-mail. Arrastar um bloco para dentro do e-mail e soltar entre dois outros.
- **Reordenar** arrastando no próprio e-mail. No celular e no teclado, setas de subir e descer.
- **Opções de cada bloco**, sempre dentro do que não quebra: com ou sem imagem, alinhamento, fundo (branco, cinza claro ou preto),
  espaço em cima e embaixo, e o texto do botão.
- **Blocos de montagem**, além dos de conteúdo: Título, Imagem, Botão, Divisor e Duas colunas (lado a lado no computador, uma
  embaixo da outra no celular).
- O que fica de fora de propósito: posição livre por pixel, fontes fora da identidade e HTML colado. São os três jeitos mais comuns
  de um e-mail quebrar no Outlook.

**Blocos**

| Bloco | De onde vem |
|---|---|
| Abertura | Texto livre, com sugestão da IA |
| Episódio da semana | Capa, título e links do episódio. O link do YouTube é o que a equipe coloca ao finalizar |
| Notícia em destaque | Uma matéria do blog: título, resumo e "O que muda" |
| Resumão | Várias matérias da semana, em ordem escolhida |
| Frase do convidado | Uma fala escolhida na transcrição, com o minuto. Nada inventado |
| Quem vem por aí | Os próximos episódios, da agenda de estreias |
| Texto livre | Um recado da equipe |
| Apoio | O patrocinador da semana, sempre marcado como apoio. Só quem tem contrato ativo. **Entra na primeira versão** |
| Comunidade | O convite para o grupo no WhatsApp |
| O que achou? | Duas respostas de um clique |

Como funciona: a lista de blocos à esquerda e o e-mail de verdade à direita. Arrastar muda a ordem. Tocar num bloco da prévia abre
os campos dele. Só um bloco fica aberto por vez. O olho esconde um bloco sem apagar. A prévia tem Celular, Computador e Só texto, e
mostra o assunto como aparece na caixa de entrada. Bloco que puxa dado do sistema se atualiza sozinho.

**Modelos de edição:** Semana com episódio, Só notícias, Edição especial e Boas-vindas. Na quinta às 14h o Studio monta a edição
pelo modelo e avisa.

### Revisar

- **Conferência automática:** notícia sem matéria no ar (trava), links que respondem, tamanho do assunto, texto de prévia, peso do
  e-mail, descrição das imagens e teste enviado. Item travado impede a aprovação.
- **Teste:** para mim, ou para as caixas de teste no Gmail, no Outlook e no iCloud.
- **Comentários** por bloco, com o editor que o painel já tem.
- **Aprovação** na tela, ou pelo celular com o link de aprovação que já existe para pautas e capas. Quem pode aprovar é uma
  permissão do painel ("Aprovar e enviar a newsletter", em Gestão > Equipe > Funções). Nasce ligada para a gestão e para a
  produtora, e o Acauã liga ou desliga em qualquer função.
- Mudou o conteúdo depois de aprovar: pede nova aprovação.

### Enviar

- **Quando:** quando o episódio for finalizado (padrão), em dia e hora marcados, ou agora.
- **Para quem:** todos, um perfil (profissionais da saúde) ou só quem lê.
- **Durante:** andamento ao vivo, pausar e retomar, e o registro do que aconteceu.
- **Proteções:** cada pessoa recebe uma vez; quem saiu nunca entra na fila; devolução acima de 5% ou reclamação acima de 0,1% pausa e
  avisa.
- **Opcional:** reenviar a quem não abriu, três dias depois, com outro assunto.

**O gatilho é uma pessoa, não o YouTube.** Decidido pelo Acauã em 27/12/2026: o sistema não adivinha se o episódio saiu. A edição
aprovada fica pronta e dispara quando alguém da equipe **finaliza o episódio** (etapa Publicado, com os links do YouTube e do
Spotify). Para isso não atrasar, existe o aviso da estreia (versão 2.43.0): no dia, meia hora depois da hora marcada, a gestão e a
produtora são avisadas se o episódio ainda não foi finalizado. Se ninguém finalizar até o meio-dia, a edição não sai e a gestão
recebe outro aviso, com: esperar, enviar só as notícias ou cancelar.

### Resultado

- Entregues, abertura estimada, cliques, clique de quem abriu, saídas e reclamações, cada um comparado com a média das 4 últimas.
- **"O que esta edição mostrou":** três ou quatro frases montadas pelo sistema a partir dos números.
- **Onde clicaram:** por bloco, com a etiqueta em cima do próprio e-mail, e link por link.
- Primeiras 48 horas, por provedor de e-mail, quem saiu e por quê, e as respostas do "O que achou?".
- 48 horas depois, um resumo chega no sino da gestão.

## Como o Studio mede

- **Clique:** cada link passa por um endereço do Studio que conta e leva ao destino. É o número mais confiável.
- **Abertura:** uma imagem invisível. O aplicativo de e-mail da Apple abre sozinho, então o painel mostra "abertura estimada" e, ao
  lado, o número sem a Apple. Decisão se toma pelo clique.
- **Robôs:** filtros de segurança de empresa clicam em tudo segundos depois da entrega. Esses cliques são separados.
- **Entrega, devolução e reclamação:** vêm do SES, na hora. Ele também avisa abertura e clique, que servem de conferência.
- **Privacidade:** os números aparecem somados. A linha do tempo de uma pessoa só abre para a gestão. A política de privacidade passa
  a dizer que abertura e clique são medidos.

## Dados para decidir

| Pergunta | Onde aparece |
|---|---|
| A lista cresce? De onde? | Crescimento: entradas por origem, por bloco, por matéria e por post do Instagram |
| Quem pede confirma? | Taxa de confirmação por origem |
| Quem entra fica? | Quem entrou em cada mês ainda lê depois de 4, 8 e 12 edições |
| O e-mail chega? | Entrega por provedor e a "Saúde do envio", conferida todo dia |
| O que as pessoas querem ler? | Cliques por bloco e por tema, somados ao longo das semanas |
| A newsletter leva gente ao episódio? | Cliques para o YouTube e o Spotify em cada edição |
| Quem são os leitores? | Perfil declarado na página de obrigado |
| Vale para um patrocinador? | Alcance e cliques do bloco Apoio, no relatório dele |
| Que assunto funciona? | Histórico de assuntos com abertura e clique |

O tema mais clicado pode pesar na busca diária de notícias. Fica para a última etapa, depois de haver dados.

## O que dá diferencial

1. **Sai na estreia**, assim que a equipe finaliza o episódio, com o link certo.
2. **Blocos ligados ao sistema**: episódio, matérias, agenda e patrocinador sem copiar e colar.
3. **Custo que quase não cresce** com a lista: centavos de dólar por mil e-mails.
4. **Conferência antes de aprovar** e aprovação pelo celular.
5. **Mapa de cliques** em cima do e-mail, e frases que explicam os números.
6. **Volta para a matéria** depois de confirmar.
7. **Perfil de um toque**, que permite mandar uma edição só para profissionais.
8. **Limpeza automática**: quem parou de abrir recebe um "quer continuar?" e depois é pausado. Protege a entrega para quem lê.
9. **Números no media kit**: assinantes e clique médio, atualizados sozinhos.
10. **Saúde do envio**: o sistema confere os registros do domínio todo dia e avisa.

## O que só o Acauã faz

1. Criar no Cloudflare os dois registros do endereço de retorno (`mail`: MX e TXT).
2. Criar a caixa ou o redirecionamento de `news@pulsopodcast.com`.
3. Renovar o login da AWS quando o terminal pedir (vale 12 horas e se renova por 90 dias).
4. Revisar o texto de privacidade, com advogado se possível.

## Etapas

Cada uma vai ao ar sozinha, com ok.

1. **Aviso da estreia.** Feito na versão 2.43.0: no dia, até 9h30, a gestão e a produtora são avisadas para colocar os links e finalizar.
2. **SES e saúde do envio:** os registros que faltam, o encaixe do SES, o aviso de eventos e o teste nas caixas do Gmail, Outlook e iCloud.
3. **Assinar:** página, obrigado, confirmar com redirecionamento, boas-vindas, preferências e sair, blocos no blog, Assinantes e
   Crescimento. A lista começa a crescer aqui.
4. **Edição:** editor em blocos, modelos, prévia e teste.
5. **Revisão e envio:** conferência, comentários, aprovação, gatilhos, fila e proteções.
6. **Resultado:** medição própria, eventos do SES, painel da edição e resumo no sino.
7. **Inteligência:** quem fica, temas, limpeza automática, bloco Apoio com relatório, números no media kit, teste de assunto e
   edição por perfil.

## Dados (para quem constrói)

- `newsletter_subscribers`: projeto, e-mail único por projeto, situação (pendente, ativo, pausado, saiu, devolvido, reclamou),
  origem (`source`, `source_ref`: bloco, matéria, publicação), perfil, aceite (texto, data, IP resumido), hash das chaves, `last_open_at`, `last_click_at`.
- `newsletter_forms`: bloco de inscrição (lugar, textos, variante, ativo) e `newsletter_form_views` somadas por dia.
- `newsletter_issues`: projeto, modelo, `episode_id`, gatilho, público, situação, assunto, prévia, `blocks` (JSONB com tipo, campos e
  visível), `approved_by/at`, `content_hash`, HTML e texto congelados no envio.
- `newsletter_sends`: único `(issue_id, subscriber_id)`, situação (fila, enviando, aceito, entregue, devolvido, incerto), motor, id da mensagem.
  `enviando` é gravado antes da chamada; queda no meio vira `incerto` e não repete.
- `newsletter_links` (edição, bloco, destino) e `newsletter_events` (envio, tipo, link, automático, hora). Somas por edição em tabela própria.
- `services/mailEngines/ses.js` (API v2 `SendEmail`, um por pessoa, com conjunto de configuração): `send(lote)`, `onWebhook()` (SNS → HTTPS, assinatura conferida), `health()`, `limits()`. Credencial só com permissão de envio.
- Rastreio em endereço próprio (`/c/:token`, `/a/:token.gif`), token assinado, sem dado pessoal no endereço.
- `List-Unsubscribe` e `List-Unsubscribe-Post`; o GET de sair só mostra o botão.
- Assinatura com limite por IP, campo-isca e Turnstile.
- Blocos do e-mail em tabelas, estilo na própria tag, 600 px, abaixo de 90 KB, com versão só de texto.

## Fora desta versão

Sequências longas de e-mails, área paga, vários remetentes e importação de lista antiga.

## Decisões

Tomadas pelo Acauã em 27/12/2026:

- Motor: só o Amazon SES, por enquanto.
- Editor: arrasta e solta, em blocos.
- Aprovação: permissão do painel, ligada para a gestão e para a produtora.

- Bloco Apoio (patrocinador): entra na primeira versão.
- Estreia: o sistema não lê o YouTube. Ele avisa a equipe, e a newsletter dispara quando o episódio é finalizado por uma pessoa.

## Fontes

- Amazon SES: [preço](https://aws.amazon.com/ses/pricing/),
  [modo de teste](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html),
  [eventos](https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html),
  [sair em um clique](https://docs.aws.amazon.com/ses/latest/dg/sending-email-subscription-management.html),
  [serviços da conta nova](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html)
- Gmail: [regras para quem envia](https://support.google.com/mail/answer/81126)
