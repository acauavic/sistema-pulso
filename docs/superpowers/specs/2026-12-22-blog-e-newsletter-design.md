# Blog pulso.news e newsletter semanal: desenho

Data: 2026-12-22 · Status: rascunho para aprovação do Matheus

## O pedido

Tudo o que o fluxo de notícias produz vira também notícia num blog e entra numa newsletter semanal. O blog tem endereço próprio,
é gerenciado por dentro do Studio e usa a identidade nova do redesign. Integrado por dentro, separado por fora.

**Dá certo se** a Yasmin aprovar uma notícia uma vez só e dela saírem o carrossel, a matéria do blog e o item da newsletter.
**Dá errado se** virar um segundo trabalho diário, se sair e-mail sem ninguém ler antes, ou se a matéria copiar o texto do veículo.

## Como funciona, do começo ao fim

1. **Manhã:** a busca traz as notícias (já existe).
2. **Aprovar:** ao gerar o carrossel, a IA escreve também a matéria do blog. Ela nasce como rascunho, ligada à notícia.
3. **Revisar:** a página do post ganha a aba **Matéria**, ao lado do carrossel. Dá para editar ou desligar ("não vai para o blog").
4. **Publicar:** a matéria acompanha o post do Instagram. Post agendado para as 12h: matéria no ar às 12h. Post em revisão da gestão:
   a matéria espera. Post cancelado ou recusado: a matéria volta a rascunho. "Publicar só no blog" existe para quem pode publicar.
5. **Quinta, 14h:** o Studio monta a newsletter da semana e avisa a Yasmin.
6. **Sexta, 7h:** sai para os assinantes, **só se alguém aprovou**. Sem aprovação não sai, e a gestão é avisada na sexta às 7h.

Falha ao escrever a matéria não derruba o carrossel: a aba mostra o erro e "Escrever de novo".

## Endereço

`blog.pulso.com.br` não é possível: `pulso.com.br` está registrado em nome da Sinqia S.A. (Registro.br, consulta de 22/12/2026, válido
até 2030). `pulso.news` também já tem registro; o dono não foi identificado.

Recomendação: **`blog.podcastpulso.com`**. O domínio já é do Pulso e já está no Cloudflare. O endereço fica em configuração
(`BLOG_HOST`), e uma troca futura redireciona os links antigos com 301.

## Integrado e separado

- **Mesmo sistema, outra porta.** O Studio atende o endereço do blog com rotas e folha de estilo próprias, como já faz com os
  links curtos. Nenhuma tela do painel, login ou cookie abre nesse endereço, e só matéria publicada aparece nele.
- **Por que não um site à parte** (como o podcastpulso.com): ele é refeito a cada 15 minutos, e aqui a matéria precisa sair junto com o
  post e a assinatura precisa responder na hora. Um WordPress traria outro login, outra segurança para manter e cópia de dados.
- **Custo da escolha:** se o Studio inteiro cair, o blog cai junto. Cache no Cloudflare reduz o efeito nas páginas já visitadas.
- Tudo leva `project_id`: outro projeto pode ter o próprio blog depois. Só o Pulso começa ligado (módulo `blog`).

## O blog (público)

- **Início:** a matéria principal, as recentes, filtro Saúde | Profissionais e a assinatura da newsletter.
- **Matéria** (`/2026/titulo-da-noticia`): editoria, título, linha fina, data, texto, "O que muda na prática", fonte com link, a chamada da
  notícia (episódio ou canal), relacionadas e assinatura.
- **Outras:** `/saude`, `/profissionais`, `/newsletter` (assinar e edições anteriores), `/sobre`, `/privacidade`, busca, 404.
- **Para o Google e o compartilhamento:** título e descrição por página, imagem de compartilhamento, dados estruturados de notícia,
  `sitemap.xml` e RSS. Funciona sem JavaScript.
- **Correção:** matéria alterada depois de publicada mostra "Atualizada em" e, se era erro, a nota do que mudou. Endereço não muda.

### Texto
500 a 900 palavras quando a fonte tem conteúdo para isso (menos quando é curta: o texto não estica), em 3 a 5 partes com subtítulo,
escritas do zero a partir dos fatos, sempre com o veículo citado e o link da original. Nada de parágrafo traduzido
ou parafraseado frase a frase. Só dado que está na fonte, sem recomendação de tratamento. O rodapé diz que o texto é feito com apoio de
IA e revisado pela equipe.

### Foto
Blog é página permanente e aumenta o risco de direito autoral em relação ao post. A foto da matéria só entra quando a fonte está numa lista de fontes
liberadas, mantida pela gestão e que começa vazia; as condições de cada fonte são conferidas antes de entrar. Nos outros casos vale a
só texto (listas e matéria funcionam sem foto), foto de banco livre com crédito, ou uma foto própria enviada pela equipe.

## Newsletter

> Substituída pelo desenho de 27/12/2026 (`2026-12-27-newsletter-design.md`): envio pelo Amazon SES, na estreia do episódio.

- **Edição:** abertura curta (2 ou 3 frases), 5 a 7 notícias da semana (título, resumo e "Ler no blog"), um bloco para profissionais, o
  episódio da semana quando houver e a chamada para o YouTube. Assunto com 3 sugestões. A IA monta; a pessoa troca, reordena e tira.
- **Semana fraca:** com menos de 3 matérias publicadas, não monta e avisa.
- **Antes de aprovar:** prévia em celular e computador e "Enviar teste para mim".
- **Assinar:** só e-mail, no blog. A pessoa confirma por um link no e-mail (confirmação dupla). Guarda data, origem e texto aceito.
- **Sair:** um toque, sem login, também pelo botão do próprio Gmail. Quem saiu não volta por importação. Exclusão de dados a pedido.
- **Ninguém entra sozinho:** convidado, patrocinador e plateia não viram assinantes sem pedir.
- **Envio:** pela Brevo, que o Studio já usa, em lotes pela fila. Cada assinante tem uma linha de envio por edição, para uma queda no meio
  não mandar duas vezes. E-mail que volta ou reclamação de spam desliga o assinante.
- **Comente NEWS:** o link da newsletter deixa de ser colado à mão e passa a ser a página `/newsletter` do blog.

## No Studio

Item **Blog** no grupo Operação, abaixo de Social, com três abas:

- **Matérias:** lista com situação (Rascunho, Agendada, No ar, Fora do ar), editoria e data. "Nova matéria" cria uma do zero.
- **Newsletter:** a edição da semana em destaque, as anteriores com enviados, aberturas (aproximadas), cliques e saídas.
- **Assinantes:** total, entradas e saídas da semana, busca e exportar.

| | Produtora | Gestão |
|---|---|---|
| Editar matéria e montar edição | sim | sim |
| Publicar matéria | junto com o post aprovado, ou na data própria que a gestão marcar | sim, a qualquer hora |
| Aprovar e enviar newsletter | não | sim |
| Ver e exportar assinantes | não | sim |

## Identidade

O redesign em curso é o do painel (Health Scale Studio): Inter, sem serifa, sem rótulo em mono maiúsculo, escala de 6 tamanhos, base 4,
raios e estados. O blog é público e do Pulso. A proposta:

- **Do redesign:** tipografia, escala, espaço, raios, componentes, foco e movimento, a partir de `Studio/redesign/css/tokens.css`.
- **Do Pulso:** a assinatura pulso.news, preto e o lime `#C8FF42` como único acento. Nada do nome ou do verde da Health Scale.
- **Formato de newsletter, sem invenção** (pedido do Matheus em 22/12): inscrição no topo, matéria principal, lista de textos com editoria, data e tempo de leitura, última edição ao lado; e-mail com marca centralizada, "Nesta edição", destaque e seções. Sem capa abstrata nem faixa colorida; lime só em Assinar, na ação do e-mail e no fio do topo dele.
- Tema claro para leitura, escuro quando o aparelho pede. Texto da matéria maior que o da interface (18 px), linha de até 70 caracteres.
- A tela **Blog** do Studio usa os componentes atuais e muda junto com o painel quando o redesign entrar no código.

Isso diverge do manual do Pulso (Space Grotesk, serifa e mono). Aprovado, a exceção entra no `memory.md` e no manual.

## Dados (para quem constrói)

- `blog_posts`: projeto, notícia de origem (opcional, única), slug único por projeto, título, linha fina, corpo em texto simples (`## `, `- `), escapado ao mostrar,
  editoria, linha, fonte, link, imagem, situação, `publish_at`, `published_at`, `corrected_at` e nota.
- `newsletter_subscribers`: e-mail único por projeto, situação (pendente, ativo, saiu, devolvido), prova do aceite, chaves de confirmar e sair
  guardadas como hash.
- `newsletter_issues`, `newsletter_items`, `newsletter_sends` (único por edição e assinante).
- A matéria segue `episode_publications` pelo pedido de conteúdo; a rotina que publica é idempotente e roda no worker.
- `BLOG_HOST` atendido antes do `hostContext`; Caddy recebe o domínio em `DOMINIOS_EXTRAS`.
- Assinatura com limite por IP, campo-isca e Turnstile. Avisos da Brevo entram por webhook com segredo.

## Etapas

1. **Matérias e blog:** escrever junto com o carrossel, editar, publicar com o post, páginas públicas. Primeiro, as telas do blog para aprovar.
2. **Assinantes:** assinar, confirmar, sair, privacidade e link do NEWS.
3. **Newsletter:** montar, revisar, aprovar, enviar e medir.

Cada etapa funciona sozinha e só vai ao ar com ok. A lista pode crescer enquanto a etapa 3 é feita.

## Antes de ir ao ar

- Criar o endereço no Cloudflare.
- Conferir na Brevo o plano e a autenticação do domínio. O plano grátis é divulgado com limite de 300 e-mails por dia para a conta
  inteira, que também manda convites e avisos: a newsletter não pode consumir essa cota.
- Texto de privacidade e regra de fotos revisados por advogado.

## Fora desta versão

Comentários, login de leitor, área paga, anúncio, outros idiomas, importação de lista antiga, republicar as notícias já feitas.

## Decisões minhas, para conferir

Sexta às 7h; matéria acompanha o post; newsletter só com aprovação da gestão; confirmação dupla; foto só de fonte liberada; tema claro;
blog dentro do Studio e não em site à parte.
