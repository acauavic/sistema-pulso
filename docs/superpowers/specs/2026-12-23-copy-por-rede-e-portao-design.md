# Copy por rede, dossiê do convidado e portão de qualidade (2.34.0)

Pedido do dono em 23/12/2026: os títulos, as capas, as legendas, as chamadas, as descrições e as mensagens de automação saem genéricos.
Estudar engajamento, busca e persuasão em cada rede, avaliar os pedidos que a IA recebe, melhorar tudo e ter um revisor ("oráculo") que
confere e melhora a copy antes de ir ao ar, levando em conta o corte e a história de quem fala.

## O que a auditoria achou (produção, 23/12/2026)
- **A IA não sabia quem era o convidado.** Dos 33 convidados gravados, 1 tinha biografia e nenhum tinha posicionamento, cargo ou empresa.
  O pedido de texto de um corte levava o nome da pessoa e a fala do trecho. Sem a história, o texto só podia ser genérico.
- **Chamadas com motivo que serve para qualquer corte**: "Siga o Pulso para mais conversas sobre carreira e saúde", "Inscreva-se no canal
  do Pulso e acompanhe os episódios completos".
- **Legenda em fórmula**: frase abstrata, "Fulano fala sobre/aborda/analisa", pergunta "Você já…?".
- **Título por substantivo abstrato**: "O verdadeiro valor do dinheiro na carreira", "O que trava a liderança além da técnica". Os que
  mais foram vistos são concretos: "Colocar DIU dói" (1,4 mi), "De chamado de blogueirinho a 740 mil seguidores" (220 mil).
- **Título do YouTube**: a IA sugeria "Como construir autoridade e vender no digital com Valeska Bruzzi"; a equipe trocava à mão por
  "O preço de construir um patrimônio de milhões | com Valeska Bruzzi".
- **A mesma chamada para toda rede**: o LinkedIn pedia "siga", o que a própria rede diz reduzir o alcance.
- **Hashtags do episódio repetidas em todo corte**, sem o assunto do trecho.
- **Mensagem do direct fixa**, igual para todo episódio.
- **Referência de desempenho viciada**: os 5 cortes mais vistos eram 3 versões do mesmo assunto.
- **Envios**: os cortes que estouraram são os mais enviados (2,7% a 4% de envios por visualização no Instagram, contra menos de 1% nos demais).
- **Para decidir (não mudei)**: 201 das 332 automações "comente a palavra" dos últimos 60 dias foram em Reels de teste, que vão só a quem
  não segue, e o Instagram diz não recomendar a não seguidores conteúdo que pede "comente uma palavra".

## O que a pesquisa diz (dez/2026; [oficial] = a própria plataforma, [dados] = estudo com muitos posts)
**YouTube (vídeo longo)**
- Título fiel ao vídeo, palavras importantes no começo, nome do programa e número no fim; modelo para podcast: promessa + "com Nome" [oficial].
- 30 a 50 caracteres foi a melhor faixa em 18 mil canais; pergunta no fim rende menos (0,82× em 4 mi de vídeos) [dados].
- Teste A/B nativo: até 3 títulos ou miniaturas, vence quem tem mais tempo assistido (não o clique); opções parecidas não decidem [oficial].
- Miniatura: 3 a 5 palavras, título e miniatura contam uma história juntos [oficial].
- Descrição: resumo no topo com 1 ou 2 termos de busca; capítulos (primeiro em 00:00, ao menos 3, 10 s cada) são indexados pelo YouTube e
  pelo Google; até 3 hashtags aparecem; tags só servem para grafia alternativa [oficial].
- Busca: relevância (título, descrição e conteúdo do vídeo), tempo assistido para aquela busca e autoridade do canal no tema [oficial].
- Saúde: título e descrição não podem contradizer autoridade de saúde; fala polêmica de convidado pede contexto [oficial].
**Shorts**: a pessoa não escolhe pelo título nem pela capa; link na descrição não clica, o caminho ao episódio é o "vídeo relacionado" [oficial].
**Instagram**: tempo assistido, curtidas e envios; envios pesam para quem não segue [oficial, Mosseri, jan/2025]. Conteúdo que pede "comente
uma palavra" não é recomendado a não seguidores [oficial, jun/2024]. Até 5 hashtags [oficial via imprensa, dez/2025]. Posts públicos são
indexados pelo Google desde jul/2025: a primeira frase da legenda funciona como título de busca [dados]. Metade assiste sem som [oficial].
**Automação de direct**: uma mensagem por comentário, em até 7 dias; a primeira não abre a janela de conversa [oficial, Meta].
**TikTok**: legenda, texto na tela e fala entram na busca; até 5 hashtags; link não clica; legenda com menos de 30 palavras rende mais [dados].
**Facebook**: tudo virou Reel; 30 a 60 palavras de legenda rendem mais [dados]. **Threads**: tom de conversa, uma ideia [oficial].
**LinkedIn**: pedir curtida, comentário ou "siga" reduz o alcance [oficial].
**Copy**: lacuna de curiosidade (Loewenstein, 1994); concretude ajuda título vago (8.977 testes da Upworthy) [dados]. O resto (perda x
ganho, "para quem é", número) é costume de mercado, sem teste em escala.
**Brasil**: CFM 2.336/2023 veda garantir ou insinuar resultado, sensacionalismo, "revolucionário" e "milagroso".
Não tem fonte confiável e ficou de fora: ponto exato de corte do título, "3 a 5 hashtags é o ideal" no YouTube, percentuais de retenção
nos 3 primeiros segundos, lista de palavras que derrubam alcance.

## Abordagens
1. **Só reescrever os pedidos.** Barato, mas sem a história da pessoa o texto continua genérico, e nada garante que a regra é seguida.
2. **Revisor sozinho, depois do texto.** Pega o genérico, mas reescreve sem matéria-prima: troca um genérico por outro.
3. **Dossiê + regras por rede + portão (escolhida).** A IA lê a conversa uma vez e guarda quem é a pessoa; todo pedido leva esse dossiê e
   a mesma régua; um portão confere (regras fixas, sem custo) e um revisor reescreve o que reprovou.

## Peças
- `services/guestDossier.js` + `episode_metadata.guest_brief` (migração 123): quem é, credenciais, história, teses, números ditos, para
  quem serve, promessa do episódio, termos de busca, cuidados. Sai da transcrição do episódio ou, antes dela, das falas dos cortes; é
  refeito quando a conversa inteira chega; o da equipe nunca é trocado. Tela na Finalização do episódio (ver, editar, refazer).
- `services/socialCopy.js`: regras de título, capa, legenda, hashtags e a chamada de cada rede, com o que cada rede premia.
- `services/copyGate.js`: `lint()` (frase genérica, relato, chamada sem motivo, peças repetidas, número que ninguém disse, promessa de
  cura) e o revisor (`reviewClip`, `reviewEpisode`) com a régua de 9 testes; devolve nota, motivos e os textos finais.
- Onde entra: textos do corte, textos do episódio (YouTube, Spotify, thumbnail), ficha das capas, "Sugerir com IA", ideias, chamada e
  mensagem da automação. O resultado fica em `episode_clips.copy_review` e `episode_metadata.copy_review` e aparece na tela.
- Duas funções novas em Gestão > Sistema > IA: **Dossiê do convidado** e **Revisor de copy** (ligar, desligar, escolher o modelo).

## Regras do portão
- Nunca trava a publicação: reescreve o que consegue; o que sobra aparece como "A copy ainda precisa de você".
- Peça boa volta igual: o revisor só mexe no que reprova, e diz o motivo.
- Sem o revisor (desligado ou fora do ar): a conferência fixa manda o texto reprovado de volta ao redator uma vez.
- Número só entra se está na fala ou no dossiê.

## Ensaio com cortes reais (23/12/2026, sem gravar nada)
Três cortes já no ar, reescritos pelas regras novas (redator Haiku 5.5, revisor e dossiê Sonnet 5.6):
- "O verdadeiro valor do dinheiro na carreira" → "Tá legal o dinheiro, mas eu já tenho dinheiro"; chamada do Instagram de "Siga o Pulso
  para mais discussões sobre carreira…" para "Manda para quem tem um cargo seguro, mas não consegue fazer a unha à uma e meia."
- "O motivo real por trás da vontade de doce" → "Vontade de doce à noite é recado do cérebro", com "médico que foi dos 120 aos 90 quilos".
- "O que trava a liderança além da técnica" → "Mulheres pagam pedágio na liderança", com o dado dito (39% na gerência).
O revisor reprovou e corrigiu, entre outros, duas chamadas que inventavam fatos fora da fala. Custo por corte: redator US$ 0,003,
revisor US$ 0,05; dossiê US$ 0,04 por episódio.

## Fora desta versão
- Legenda diferente por rede (hoje muda só a chamada). O TikTok rende mais com legenda curta e o Facebook com 30 a 60 palavras.
- Tirar o "comente a palavra" dos Reels de teste (decisão do dono).
- Notícias e blog (pedidos do Matheus) e respostas a comentários (desligadas de propósito).
- Reescrever em massa os cortes antigos: por corte, há "Reescrever os textos".
