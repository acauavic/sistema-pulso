# Referência da API

Gerada de `src/routes` por `npm run docs:api`. Não edite à mão. Como autenticar, responder e criar rota nova: [api.md](api.md).

## abordagens

### POST /abordagens/:id/excluir

- Permissão: conferida dentro da rota

## anexos

### POST /anexos

- Permissão: conferida dentro da rota
- Envio: o corpo é o arquivo cru; o nome vai em X-Filename (codificado) e, para áudio, a duração em X-Duration-Ms.
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /anexos/:id

- Permissão: conferida dentro da rota

### GET /anexos/:id/baixar

- Permissão: conferida dentro da rota

### POST /anexos/:id/excluir

- Permissão: conferida dentro da rota

## api

### GET /api/studio/eu

- Permissão: conferida dentro da rota

### GET /api/studio/rotas

- Permissão: conferida dentro da rota

## aprovacoes

### POST /aprovacoes/:id/revogar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Cancelar um link que ainda espera resposta (quem recebeu passa a ver "Este link foi cancelado").

## assistente

### POST /assistente/audio

- Permissão: pessoal: só chave sem permissão desmarcada
- Áudio: o navegador grava (MediaRecorder), o servidor transcreve (Groq Whisper) e segue como se fosse texto.
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### GET /assistente/conversas

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /assistente/conversas/:id

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /assistente/conversas/:id/excluir

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /assistente/mensagem

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: formulário inteiro (ver a tela com --html)

## auditoria

### GET /auditoria

- Permissão: `audit.read` (Ver a auditoria), e a rota confere mais por dentro
- Parâmetros na URL: `area`, `quem`

## baixar.zip

### GET /baixar.zip

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `itens`, `nome`

## busca

### GET /busca

- Permissão: conferida dentro da rota
- busca global
- Parâmetros na URL: `q`

## calendario

### GET /calendario

- Permissão: `calendar.read` (Ver o calendário), e a rota confere mais por dentro
- Parâmetros na URL: `v`

### POST /calendario/visualizacoes

- Permissão: `calendar.read` (Ver o calendário), e a rota confere mais por dentro
- Campos do envio: `nome`, `visao`, `tipos`, `resp`, `ocultar`, `compartilhar`

### POST /calendario/visualizacoes/:id/excluir

- Permissão: `calendar.read` (Ver o calendário), e a rota confere mais por dentro

## campanhas

### GET /campanhas/natal

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/apoiadoras

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `nome`, `link`

### POST /campanhas/natal/apoiadoras/:id

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `nome`, `link`, `ativa`

### POST /campanhas/natal/apoiadoras/:id/logo

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /campanhas/natal/apoiadoras/:id/mover

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `dir`

### POST /campanhas/natal/apoiadoras/:id/tirar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/cartinhas

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /campanhas/natal/cartinhas/:id

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /campanhas/natal/cartinhas/:id/excluir

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/cartinhas/:id/liberar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/cartinhas/gerar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `faixa`, `qtd_menino`, `qtd_menina`, `presente`, `valor`

### POST /campanhas/natal/cartinhas/lote

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `texto`

### POST /campanhas/natal/doacoes/:id/cancelar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/doacoes/:id/confirmar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/doacoes/:id/nome

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `nome`

### POST /campanhas/natal/linha

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `nomes`

### POST /campanhas/natal/linha/:id/tirar

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro

### POST /campanhas/natal/pagina

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `pixNome`, `pixCidade`

### POST /campanhas/natal/pagina/aberta

- Permissão: `natal.manage` (Cuidar da campanha de Natal (doações, cartinhas e página)), e a rota confere mais por dentro
- Campos do envio: `aberta`

## capas

### POST /capas/:cid

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `spec`, `ctx`

### GET /capas/:cid/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /capas/:cid/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /capas/:cid/aprovar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `aprovar`

### POST /capas/:cid/atualizar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /capas/:cid/editar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `voltar`

### POST /capas/:cid/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /capas/:cid/foto

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `arquivo`

### GET /capas/:cid/imagem

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `v`, `baixar`, `w`

### POST /capas/:cid/principal

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /capas/imagem

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `corte`, `episodio`
- Campos do envio: formulário inteiro (ver a tela com --html)

## comentarios

### POST /comentarios

- Permissão: `comments.write` (Comentar), e a rota confere mais por dentro
- Campos do envio: `tipo`, `id`, `texto`, `texto_html`, `anexos`

### POST /comentarios/:id/editar

- Permissão: `comments.write` (Comentar), e a rota confere mais por dentro
- Campos do envio: `texto`, `texto_html`, `anexos`, `remover`

### POST /comentarios/:id/excluir

- Permissão: `comments.write` (Comentar), e a rota confere mais por dentro

## conteudo

### GET /conteudo

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- tela de conteúdo
- Parâmetros na URL: `episodio`, `vista`, `tipo`, `publicados`, `situacao`, `ordem`, `todos`, `pedir`

### GET /conteudo/capas-em-lote

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Capas em lote: escolher a capa de cada corte e reescrever o texto (a IA sugere). Uma linha por corte.
- Parâmetros na URL: `ids`, `episodio`

### POST /conteudo/capas-em-lote

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `episodio`, formulário inteiro (ver a tela com --html)

### POST /conteudo/capas-em-lote/sugerir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /conteudo/em-massa/cortes

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- cortes: atribuir ao episódio, lixeira
- Campos do envio: `acao`, `episode_id`, `video_type`, formulário inteiro (ver a tela com --html)

### POST /conteudo/em-massa/pedidos

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- pedidos: responsável, prazo, prioridade, cancelar, lixeira
- Campos do envio: `acao`, `assignee_id`, `sem_prazo`, `due_on`, `priority`, formulário inteiro (ver a tela com --html)

### POST /conteudo/em-massa/posts

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- posts e carrosséis: aprovar, tirar aprovação, lixeira
- Campos do envio: `acao`, formulário inteiro (ver a tela com --html)

### POST /conteudo/em-massa/publicar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- 2) Confirmado: uma publicação agendada por corte (a produtora manda para a revisão da gestão).
- Campos do envio: `confirmar`, `teste_modo`, `episodio`, formulário inteiro (ver a tela com --html)

### POST /conteudo/em-massa/publicar/previa

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- 1) Agenda para conferir: horários distribuídos, quais vão como Reel de teste e o que ficou de fora (e por quê).
- Campos do envio: `episodio`, formulário inteiro (ver a tela com --html)

### POST /conteudo/pedidos

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `attachment_ids`, formulário inteiro (ver a tela com --html)

### GET /conteudo/pedidos/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /conteudo/pedidos/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `attachment_ids`, formulário inteiro (ver a tela com --html)

### POST /conteudo/pedidos/:id/:acao(comecar|entregar|aprovar|ajustes|cancelar|reabrir|concluir|retomar)

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `nota`, formulário inteiro (ver a tela com --html)

### POST /conteudo/pedidos/:id/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Excluir o pedido: vai para a lixeira com as imagens entregues e os comentários; os vídeos entregues continuam em Cortes.

### POST /conteudo/pedidos/:id/imagens

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- entrega em imagem (uma por envio; a tela manda várias em sequência)
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /conteudo/pedidos/:id/imagens/:cid/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /conteudo/pedidos/:pid/cortes/:id/cancelar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /conteudo/pedidos/:pid/cortes/:id/concluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### PUT /conteudo/pedidos/:pid/cortes/:id/parte/:n

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /conteudo/pedidos/:pid/cortes/:id/parte/:n/ok

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /conteudo/pedidos/:pid/cortes/:id/urls

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `partes`

### POST /conteudo/pedidos/:pid/cortes/iniciar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- entrega em vídeo (mesma fila de envio dos cortes)
- Campos do envio: `nome`, `tamanho`, `tipo`

### GET /conteudo/semana

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Piloto automático da semana: a agenda montada com os prontos para postar (mistura os episódios), para conferir e agendar. Mesma página e mesma confirmação de "Publicar em massa". ?ajustar=1 abre as escolhas (redes, por dia, horários, Reel de teste).
- Parâmetros na URL: `ajustar`

### POST /conteudo/semana/ajustes

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

## convidados

### GET /convidados

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro
- Parâmetros na URL: `view`, `followup`, `owner`, `fa`

### POST /convidados

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `confirmar_duplicata`, formulário inteiro (ver a tela com --html)

### GET /convidados/:id

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro
- detalhe
- Parâmetros na URL: `para`, `abrir`

### POST /convidados/:id

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/abordagens

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `canal`, formulário inteiro (ver a tela com --html)

### POST /convidados/:id/avancar

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/convite

- Permissão: `guests.invite` (Gerar e enviar convites), e a rota confere mais por dentro
- link do convite (token + YOURLS)
- Campos do envio: `regenerar`

### POST /convidados/:id/convite/ajustes

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Formato do convite (mesa | plateia) e o texto "Por que você" que aparece no topo dele.
- Campos do envio: `invite_format`, `invite_why`

### GET /convidados/:id/editar

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- editar
- Parâmetros na URL: `para`

### POST /convidados/:id/enviar

- Permissão: `guests.invite` (Gerar e enviar convites), e a rota confere mais por dentro
- enviar por e-mail (Brevo)
- Campos do envio: `mensagem`, `assunto`

### POST /convidados/:id/excluir

- Permissão: `guests.delete` (Apagar convidados), e a rota confere mais por dentro
- excluir

### POST /convidados/:id/follow-up

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- follow-up marcado à mão (Em agendamento) Campos: quando (AAAA-MM-DD) ou remover=1; feito=1 registra "contato feito" antes de marcar o próximo.
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /convidados/:id/foto

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro

### POST /convidados/:id/foto

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/lembretes/:kind/:acao(enviado|reenviado)

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- "enviado": primeira vez (clicar de novo não soma). "reenviado": mandou outra vez. O link do WhatsApp é um <a> comum (data-mark-sent): o navegador abre a conversa sozinho e o registro vai em segundo plano por aqui (responde JSON). Sem JavaScript, o "Já enviei" é um formulário.

### POST /convidados/:id/nota

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- anotação na linha do tempo
- Campos do envio: `nota`

### POST /convidados/:id/plateia

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- no card do convidado
- Campos do envio: `enabled`, `status`

### POST /convidados/:id/plateia/pagina

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `on`

### POST /convidados/:id/plateia/pagina/editar

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/plateia/pagina/fotos

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/plateia/pagina/fotos/:pid/excluir

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/:id/plateia/parceiros

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/plateia/parceiros/:pid

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `active`, formulário inteiro (ver a tela com --html)

### GET /convidados/:id/plateia/parceiros/:pid/logo

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro

### POST /convidados/:id/plateia/parceiros/:pid/logo

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/plateia/parceiros/:pid/logo/excluir

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/:id/plateia/preco

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Valor da vaga desta gravação (vazio = o valor geral de Plateia > Ajustes). Pedidos já feitos guardam o valor da época.
- Campos do envio: `price`

### POST /convidados/:id/portal

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `on`

### POST /convidados/:id/portal/avisar

- Permissão: `guests.invite` (Gerar e enviar convites), e a rota confere mais por dentro
- Avisos pendentes (posts novos em collab) num só WhatsApp.

### POST /convidados/:id/portal/aviso

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `canal`

### POST /convidados/:id/portal/calendario

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Calendário de posts previstos: salvar coloca no portal; "on" tira ou devolve sem perder as linhas.
- Campos do envio: `on`, formulário inteiro (ver a tela com --html)

### POST /convidados/:id/portal/datas

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /convidados/:id/portal/enviar

- Permissão: `guests.invite` (Gerar e enviar convites), e a rota confere mais por dentro
- Mandar o link: por e-mail sai daqui; pelo WhatsApp abre a conversa com a mensagem pronta (a equipe envia do aparelho).
- Campos do envio: `canal`

### POST /convidados/:id/portal/estender

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/:id/portal/fotos

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `fotos`

### POST /convidados/:id/portal/novo-link

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/:id/portal/video

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Vídeo do episódio para baixar no portal: só com a equipe liberando.
- Campos do envio: `on`

### POST /convidados/:id/portal/youtube

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `feito`

### GET /convidados/:id/previa

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro
- prévia do convite (mesmo HTML que o convidado vê, sem botões ativos)

### POST /convidados/:id/status

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- mudar etapa (formulário ou arrastar no quadro)
- Campos do envio: `status`

### POST /convidados/:id/tambem

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- a mesma pessoa em outro projeto "Convidar também para o Projeto 100": cria a participação lá, em Prospecção, com os dados da pessoa (ninguém digita de novo). Só para projeto de que quem pede participa, que usa Convidados, e onde a pessoa ainda não tem participação.
- Campos do envio: `project_id`

### POST /convidados/:id/zerar-aceite

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- zerar o aceite: o convidado volta para Prospecção, o contador de aceites e a resposta são apagados Serve para aceite por engano, clique de teste ou de quem se arrependeu. Quem já tem gravação marcada não passa por aqui.

### POST /convidados/em-massa

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- edição em massa (Lista): etapa, responsável, perfil, gênero e patrocinador. Antes de /convidados/:id
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /convidados/exportar.csv

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Planilha dos convidados com os filtros da tela (etapa, responsável, busca, filtros combináveis e projeto).

### GET /convidados/importar

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/importar

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `csv`

### GET /convidados/importar/modelo.csv

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro

### POST /convidados/importar/previa

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Campos do envio: `csv`

### GET /convidados/novo

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- criar
- Parâmetros na URL: `patrocinador`

## cortes

### GET /cortes/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- um corte

### POST /cortes/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `title`, `post_title`, `caption`

### POST /cortes/:id/atribuir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `voltar`, `episode_id`

### POST /cortes/:id/cancelar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /cortes/:id/capa

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `cover_id`

### POST /cortes/:id/capa/enviar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Capa pronta, feita fora do sistema: nasce escolhida no tamanho dela (em pé 9:16 ou deitada 16:9). Corpo = a imagem.
- Parâmetros na URL: `tamanho`
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /cortes/:id/categoria

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Categoria do vídeo (tipos de Gestão > Categorias): um corte que era bastidor, um vídeo longo horizontal…
- Campos do envio: `video_type`

### POST /cortes/:id/concluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /cortes/:id/convidado

- Permissão: `guests.write` (Cadastrar e mover convidados), e a rota confere mais por dentro
- Corte exclusivo do convidado (padrão) ou fora do portal.
- Campos do envio: `on`, `voltar`

### POST /cortes/:id/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### PUT /cortes/:id/parte/:n

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /cortes/:id/parte/:n/ok

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /cortes/:id/por-fora

- Permissão: `social.publish` (Publicar direto e aprovar posts), e a rota confere mais por dentro
- Corte postado por fora (emergência, ou sem passar pelo sistema): links do post em cada rede, collab e quando saiu.
- Campos do envio: `links`, `collab`, `quando`

### POST /cortes/:id/publicar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /cortes/:id/reprocessar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /cortes/:id/trocar/:rid/cancelar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /cortes/:id/trocar/:rid/concluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### PUT /cortes/:id/trocar/:rid/parte/:n

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /cortes/:id/trocar/:rid/parte/:n/ok

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /cortes/:id/trocar/:rid/urls

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `partes`

### POST /cortes/:id/trocar/iniciar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `nome`, `tamanho`, `tipo`

### GET /cortes/:id/urls

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `partes`

### GET /cortes/:id/versoes/:vid/baixar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Versão anterior: só para baixar.

### GET /cortes/:id/video

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `baixar`, `original`

### POST /cortes/iniciar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- envio dos cortes (vários vídeos de uma vez)
- Campos do envio: `nome`, `tamanho`, `tipo`, formulário inteiro (ver a tela com --html)

### GET /cortes/status

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- andamento (a tela consulta enquanto algum corte está enviando/processando)

## duplicatas

### GET /duplicatas/:tipo/:a/:b

- Permissão: conferida dentro da rota

### POST /duplicatas/:tipo/:a/:b/avisar

- Permissão: conferida dentro da rota

### POST /duplicatas/:tipo/:a/:b/dispensar

- Permissão: conferida dentro da rota

### POST /duplicatas/:tipo/:a/:b/juntar

- Permissão: conferida dentro da rota
- Campos do envio: `manter`

### POST /duplicatas/:tipo/:a/:b/mesma-pessoa

- Permissão: conferida dentro da rota
- "É a mesma pessoa" (projetos diferentes): une as pessoas e mantém as duas participações. Ninguém vai para a lixeira.
- Campos do envio: `manter`

## episodios

### GET /episodios

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- quadro de produção / lista
- Parâmetros na URL: `view`, `editor`

### POST /episodios

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro
- Campos do envio: `pedir_ok`, `pedir`, formulário inteiro (ver a tela com --html)

### GET /episodios/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- detalhe do episódio
- Parâmetros na URL: `capas`, `abrir`

### POST /episodios/:id

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/aprovacao/capas

- Permissão: `production.review` (Revisar, aprovar e publicar), e a rota confere mais por dentro
- Campos do envio: `to`

### POST /episodios/:id/aprovacao/video

- Permissão: `production.review` (Revisar, aprovar e publicar), e a rota confere mais por dentro
- Campos do envio: `to`

### GET /episodios/:id/arquivos/:fid/baixar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `original`

### POST /episodios/:id/arquivos/:fid/cancelar

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /episodios/:id/arquivos/:fid/concluir

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /episodios/:id/arquivos/:fid/excluir

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /episodios/:id/arquivos/:fid/organizar

- Permissão: `production.upload` (Subir material bruto e fotos), e a rota confere mais por dentro
- Organizar um arquivo do material bruto: tipo e rótulo (o estúdio só envia; a equipe organiza depois).
- Campos do envio: `kind`, `rotulo`

### PUT /episodios/:id/arquivos/:fid/parte/:n

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /episodios/:id/arquivos/:fid/parte/:n/ok

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /episodios/:id/arquivos/:fid/partes

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /episodios/:id/arquivos/:fid/previa

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Galeria: miniatura (t) ou visualização grande (p) de foto ou vídeo, servida do disco do servidor. Cada arquivo tem id único e a miniatura nunca muda: o navegador guarda para sempre (immutable), sem pedir de novo.
- Parâmetros na URL: `t`

### POST /episodios/:id/arquivos/:fid/previa

- Permissão: pessoal: só chave sem permissão desmarcada
- Miniatura feita pelo navegador logo depois do envio (sai do arquivo que a pessoa já tem: nada é baixado do Backblaze).
- Parâmetros na URL: `t`
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /episodios/:id/arquivos/:fid/urls

- Permissão: pessoal: só chave sem permissão desmarcada
- Envio direto ao Backblaze: o navegador pede o link assinado de cada parte e confirma a parte depois de enviá-la.
- Parâmetros na URL: `partes`

### GET /episodios/:id/arquivos/:fid/ver

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `original`

### POST /episodios/:id/arquivos/descartar-parados

- Permissão: `production.upload` (Subir material bruto e fotos), e a rota confere mais por dentro
- Descartar os envios que pararam no meio (libera o espaço que as partes ocupam no Backblaze).

### GET /episodios/:id/arquivos/existentes

- Permissão: pessoal: só chave sem permissão desmarcada
- O que já existe no material bruto (para a janela de envio reconhecer arquivos repetidos e envios que pararam no meio).

### POST /episodios/:id/arquivos/iniciar

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `kind`, `nome`, `tamanho`, `substituir`, `rotulo`, `tipo`

### POST /episodios/:id/capas/:cid

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `spec`, `ctx`

### GET /episodios/:id/capas/:cid/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/capas/:cid/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/capas/:cid/aprovar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `aprovar`

### POST /episodios/:id/capas/:cid/atualizar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /episodios/:id/capas/:cid/editar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `voltar`

### POST /episodios/:id/capas/:cid/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/capas/:cid/foto

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `arquivo`

### GET /episodios/:id/capas/:cid/imagem

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `v`, `baixar`, `w`

### POST /episodios/:id/capas/:cid/principal

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /episodios/:id/capas/angulo/:angle/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/capas/angulo/:angle/ajustar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/capas/enviar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Capa pronta, feita fora do sistema, no episódio (abas YouTube e Spotify). Nasce como as outras: aprovar é o passo de sempre.
- Parâmetros na URL: `tipo`
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /episodios/:id/capas/gerar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `kinds`, `pecas`, `ficha`, `voltar`

### POST /episodios/:id/capas/imagem

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `corte`, `episodio`
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /episodios/:id/capas/teste.zip

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- As thumbnails aprovadas num ZIP, com os nomes do guia, para subir no teste de miniatura do YouTube Studio.

### POST /episodios/:id/checklist

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `text`, `gate`, `required`

### POST /episodios/:id/checklist/:iid/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/checklist/:iid/marcar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `done`

### POST /episodios/:id/comentarios

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `body_html`, `anexos`, `body`, `at_ms`, `end_ms`, `file_id`

### POST /episodios/:id/comentarios/:cid/ainda-nao

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Quem revisa devolve um ajuste marcado como feito: volta para o editor como "em aberto".

### POST /episodios/:id/comentarios/:cid/editar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `body`, `body_html`, `anexos`, `remover`

### POST /episodios/:id/comentarios/:cid/excluir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/comentarios/:cid/feito

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- O editor marca "feito" (ou desfaz). Só quem edita.
- Campos do envio: `feito`

### POST /episodios/:id/comentarios/:cid/resolver

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: `resolved`

### POST /episodios/:id/duracao

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro
- episódio e patrocinador
- Campos do envio: `hours`, `minutes`

### GET /episodios/:id/editar

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro

### POST /episodios/:id/editor

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro
- Campos do envio: `editor_id`

### POST /episodios/:id/estudio/fechar

- Permissão: `production.upload` (Subir material bruto e fotos), e a rota confere mais por dentro

### POST /episodios/:id/estudio/gerar

- Permissão: `production.upload` (Subir material bruto e fotos), e a rota confere mais por dentro

### POST /episodios/:id/estudio/reenvio

- Permissão: `production.upload` (Subir material bruto e fotos), e a rota confere mais por dentro

### POST /episodios/:id/etapa

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- mudar de etapa
- Campos do envio: `aired_on`, `to`

### POST /episodios/:id/excluir

- Permissão: `episodes.delete` (Apagar vídeos), e a rota confere mais por dentro

### POST /episodios/:id/ficha-das-capas

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- peças do guia: ficha e a janela "Ajustar capa" Nome, credencial e eixo (a base da ficha). As peças que usam esses campos são refeitas; a aprovada fica "desatualizada".
- Campos do envio: `tag`, `guest`, `axis`

### POST /episodios/:id/ia/gerar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /episodios/:id/ia/status

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- IA de finalização: status, nova análise, metadados e quadros

### POST /episodios/:id/links

- Permissão: `production.review` (Revisar, aprovar e publicar), e a rota confere mais por dentro
- Campos do envio: `youtube_url`, `spotify_url`

### GET /episodios/:id/marcadores

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Marcadores para o programa de edição (Premiere: XML com uma sequência; DaVinci: EDL de marcadores) ou lista em texto. Minutagens são orientação, e o arquivo diz isso.
- Parâmetros na URL: `formato`, `quais`, `fps`, `inicio`

### POST /episodios/:id/metadados

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/observacoes

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro
- Campos do envio: `editor_notes`

### POST /episodios/:id/patrocinadores

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro
- observações para o editor e links de publicação Patrocínio do episódio, direto da Visão geral: cada patrocinador com papel (inserção, exclusivo) ou fora.
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/publicacoes/:pid/atualizar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/publicacoes/:pid/cancelar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/publicacoes/:pid/repetir

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/publicar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /episodios/:id/quadros/:fid

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `w`

### POST /episodios/:id/quadros/:fid/rostos

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /episodios/:id/tarefas

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro
- tarefas do episódio (as mesmas da área Tarefas; aqui já ficam ligadas ao episódio)
- Campos do envio: `status`, `assignee_id`, formulário inteiro (ver a tela com --html)

### POST /episodios/:id/tarefas/:tid

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Quem produz (editor, produtora, gestão) pode mudar o andamento; só quem gerencia reatribui e muda o prazo.
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/:id/tarefas/:tid/excluir

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### GET /episodios/:id/videos/:kind/:what(arquivo|capa)

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `baixar`

### POST /episodios/:id/videos/:kind/gerar

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### GET /episodios/:id/videos/status

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- O estado dos dois vídeos (a tela pergunta enquanto um deles está sendo gerado).

### GET /episodios/checklists

- Permissão: `production.checklists` (Modelos de checklist), e a rota confere mais por dentro
- modelos de checklist (antes de /:id)

### POST /episodios/checklists

- Permissão: `production.checklists` (Modelos de checklist), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/checklists/:tid

- Permissão: `production.checklists` (Modelos de checklist), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /episodios/checklists/:tid/excluir

- Permissão: `production.checklists` (Modelos de checklist), e a rota confere mais por dentro

### GET /episodios/novo

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro
- Parâmetros na URL: `convidado`, `patrocinador`

### POST /episodios/video

- Permissão: `episodes.write` (Criar e editar vídeos), e a rota confere mais por dentro
- Novo vídeo (projeto que grava vídeo, não episódio de podcast): nasce em Pré-produção, antes da gravação. Janela curta: título e a data prevista da gravação. O resto vem depois, na pauta.
- Campos do envio: `title`, `recorded_on`, formulário inteiro (ver a tela com --html)

## eventos

### GET /eventos

- Permissão: pessoal: só chave sem permissão desmarcada
- avisos em tempo real (Server-Sent Events)

## filtros

### POST /filtros/visualizacoes

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `entidade`, `query`, `nome`, `compartilhar`

### POST /filtros/visualizacoes/:id/excluir

- Permissão: pessoal: só chave sem permissão desmarcada

## financeiro

### GET /financeiro

- Permissão: `finance.read` (Ver contas, caixa e resultado), e a rota confere mais por dentro
- resumo

### POST /financeiro/banco/compras

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/banco/cotas

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Ajustar cotas: orçamento e aviso por projeto numa compra de horas. Não mexe em dinheiro (a divisão da despesa segue o uso).
- Campos do envio: `pack_id`

### POST /financeiro/banco/ligar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Liga o banco: episódio de início + primeira compra. O estúdio em aberto do banco é cancelado pelo sistema; o pago fica.
- Campos do envio: `start_episode_id`, formulário inteiro (ver a tela com --html)

### GET /financeiro/estoque

- Permissão: `stock.read` (Ver o estoque), e a rota confere mais por dentro
- Parâmetros na URL: `arquivados`

### POST /financeiro/estoque

- Permissão: `stock.write` (Cadastrar e ajustar o estoque), e a rota confere mais por dentro
- Campos do envio: `unit_cost`, `qty`, `project_id`, formulário inteiro (ver a tela com --html)

### POST /financeiro/estoque/:id

- Permissão: `stock.write` (Cadastrar e ajustar o estoque), e a rota confere mais por dentro
- Campos do envio: `project_id`, `active`, formulário inteiro (ver a tela com --html)

### POST /financeiro/estoque/:id/ajustar

- Permissão: `stock.write` (Cadastrar e ajustar o estoque), e a rota confere mais por dentro
- Campos do envio: `qty`, `acao`, `note`

### POST /financeiro/estoque/:id/comprar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: `qty`, `total`, `due_on`, `category`, `supplier`, `installments`, `paid`, formulário inteiro (ver a tela com --html)

### GET /financeiro/exportar.csv

- Permissão: `finance.read` (Ver contas, caixa e resultado), e a rota confere mais por dentro
- Planilha para o contador: UTF-8 com BOM e ";" (abre direto no Excel em português).
- Parâmetros na URL: `mes`, `ano`, `q`, `cat`

### GET /financeiro/lancamentos

- Permissão: `finance.read` (Ver contas, caixa e resultado), e a rota confere mais por dentro
- Parâmetros na URL: `escopo`, `mes`, `q`, `cat`

### POST /financeiro/lancamentos

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/lancamentos/:id

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: `de_quem`, `pago_por`, formulário inteiro (ver a tela com --html)

### POST /financeiro/lancamentos/:id/cancelar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/lancamentos/:id/comprovantes

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Comprovante depois (pelo clipe da linha), em qualquer situação do lançamento; e tirar um.
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/lancamentos/:id/comprovantes/:aid/excluir

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/lancamentos/:id/desfazer

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/lancamentos/:id/excluir

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/lancamentos/:id/pagar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: `paid_on`, `amount`, formulário inteiro (ver a tela com --html)

### POST /financeiro/mensais

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/mensais/:id

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/mensais/:id/excluir

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### GET /financeiro/parceria

- Permissão: `finance.read` (Ver contas, caixa e resultado), e a rota confere mais por dentro

### POST /financeiro/parceria/acerto

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/parceria/acordo

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/parceria/link

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/parceria/link/cancelar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/parceria/meses/:ym/fechar

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/parceria/meses/:ym/reabrir

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### GET /financeiro/regras

- Permissão: `finance.read` (Ver contas, caixa e resultado), e a rota confere mais por dentro
- regras e custos mensais

### POST /financeiro/regras

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/regras/:id

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /financeiro/regras/:id/excluir

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro

### POST /financeiro/regras/ajustes

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: `studio_hour`, `studio_deposit`, `opening_balance`, `studio_minutes`, `episodes_per_month`, `opening_on`, `studio_bank_alert_hours`

## gestao

### GET /gestao

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /gestao/api

- Permissão: `api.manage` (Chaves de API), e a rota confere mais por dentro

### POST /gestao/api

- Permissão: `api.manage` (Chaves de API), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /gestao/api/:id

- Permissão: `api.manage` (Chaves de API), e a rota confere mais por dentro

### POST /gestao/api/:id/revogar

- Permissão: `api.manage` (Chaves de API), e a rota confere mais por dentro

### GET /gestao/cadencia

- Permissão: `outreach.manage` (Cadência de abordagem), e a rota confere mais por dentro
- painel da gestão
- Parâmetros na URL: `dias`

### POST /gestao/cadencia/config

- Permissão: `outreach.manage` (Cadência de abordagem), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /gestao/categorias

- Permissão: `catalog.manage` (Categorias), e a rota confere mais por dentro

### POST /gestao/categorias/:slug

- Permissão: `catalog.manage` (Categorias), e a rota confere mais por dentro
- Campos do envio: `label`

### POST /gestao/categorias/:slug/:key

- Permissão: `catalog.manage` (Categorias), e a rota confere mais por dentro
- Campos do envio: `label`, `ativo`

### POST /gestao/categorias/video/:key/regras

- Permissão: `catalog.manage` (Categorias), e a rota confere mais por dentro
- Campos do envio: `formatos`, `capas`, `redes`

### GET /gestao/consumo-ia

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Consumo da IA: quantas chamadas ao Gemini, quantos tokens e quanto custou (estimativa), por função e por dia.
- Parâmetros na URL: `dias`

### GET /gestao/desempenho

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Desempenho: velocidade real (navegador de quem usa), requisições lentas do servidor e consultas mais lentas do banco.
- Parâmetros na URL: `dias`

### GET /gestao/duplicatas

- Permissão: `duplicates.manage` (Lista de duplicatas), e a rota confere mais por dentro

### GET /gestao/funcoes

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro
- Parâmetros na URL: `editar`

### POST /gestao/funcoes

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro
- Campos do envio: `name`, formulário inteiro (ver a tela com --html)

### POST /gestao/funcoes/:id

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro

### POST /gestao/funcoes/:id/duplicar

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro

### POST /gestao/funcoes/:id/excluir

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro

### POST /gestao/funcoes/:id/padrao

- Permissão: `roles.manage` (Funções), e a rota confere mais por dentro

### GET /gestao/galeria-kit

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- galeria do media kit
- Parâmetros na URL: `editar`

### POST /gestao/galeria-kit/:id

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /gestao/galeria-kit/:id/mostrar

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: `mostrar`

### POST /gestao/galeria-kit/cortes

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Cortes de exemplo do convite (até 4, só com capa): a ordem marcada é a ordem no convite.
- Campos do envio: `cortes`

### GET /gestao/lembretes

- Permissão: `reminders.manage` (Lembretes da gravação), e a rota confere mais por dentro
- Parâmetros na URL: `editar`

### POST /gestao/lembretes

- Permissão: `reminders.manage` (Lembretes da gravação), e a rota confere mais por dentro
- Campos do envio: `campo`, `valor`

### GET /gestao/metas

- Permissão: `goals.manage` (Definir metas da equipe), e a rota confere mais por dentro
- Parâmetros na URL: `pessoa`

### POST /gestao/metas/:userId

- Permissão: `goals.manage` (Definir metas da equipe), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /gestao/notificacoes

- Permissão: `notifications.manage` (Configurar avisos), e a rota confere mais por dentro
- notificações (configuração geral)

### POST /gestao/notificacoes

- Permissão: `notifications.manage` (Configurar avisos), e a rota confere mais por dentro

### GET /gestao/patrocinios

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro

### POST /gestao/patrocinios/:key

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: `price`, `name`, `includes`, `episodes_label`, `tag`, `headline`, `lede`, `choice_label`, `note`

### POST /gestao/patrocinios/:key/itens

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: `section`, formulário inteiro (ver a tela com --html)

### POST /gestao/patrocinios/itens/:id

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /gestao/patrocinios/itens/:id/excluir

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro

### POST /gestao/patrocinios/itens/:id/mover

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: `dir`

### POST /gestao/patrocinios/regras

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Campos do envio: `block_insertion`

### POST /gestao/patrocinios/vagas

- Permissão: `plans.manage` (Planos de patrocínio), e a rota confere mais por dentro
- Vagas do media kit: no máximo N marcas ao mesmo tempo (ocupada = patrocinador Ativo).
- Campos do envio: `max`

### GET /gestao/projetos

- Permissão: `projects.manage` (Projetos), e a rota confere mais por dentro

### POST /gestao/projetos/:id

- Permissão: `projects.manage` (Projetos), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /gestao/projetos/:id/pessoas

- Permissão: `projects.manage` (Projetos), e a rota confere mais por dentro
- Campos do envio: `users`

### GET /gestao/rotinas

- Permissão: `routines.manage` (Rotinas de tarefas), e a rota confere mais por dentro
- Parâmetros na URL: `editar`

### POST /gestao/rotinas

- Permissão: `routines.manage` (Rotinas de tarefas), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /gestao/rotinas/:id

- Permissão: `routines.manage` (Rotinas de tarefas), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /gestao/rotinas/:id/excluir

- Permissão: `routines.manage` (Rotinas de tarefas), e a rota confere mais por dentro

### GET /gestao/sistema

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

### POST /gestao/sistema/trabalhos/:id/repetir

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

### GET /gestao/whatsapp

- Permissão: `contacts.manage` (WhatsApp dos convites), e a rota confere mais por dentro
- WhatsApp dos convites
- Parâmetros na URL: `editar`

### POST /gestao/whatsapp

- Permissão: `contacts.manage` (WhatsApp dos convites), e a rota confere mais por dentro
- Campos do envio: `grupo`, formulário inteiro (ver a tela com --html)

## ia

### POST /ia/texto

- Permissão: conferida dentro da rota
- Campos do envio: `campo`, `tipo_capa`, `atual`, `atalho`, `pedido`, `episodio`, `corte`, `convidado`, `comentario`

## inicio

### GET /

- Permissão: pessoal: só chave sem permissão desmarcada
- Lista: vídeos da sessão (na ordem) e Shorts.
- Parâmetros na URL: `visao`, `dia`

## integracoes

### GET /integracoes

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- integrações: status + testes seguros (sem expor segredos)

### POST /integracoes/armazenamento/cors

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Envio direto ao Backblaze: liga ou desliga o CORS do bucket (a regra que deixa o navegador enviar as partes sem passar pelo servidor).
- Campos do envio: `acao`

### POST /integracoes/email

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

### POST /integracoes/google

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Campos do envio: `acao`

### POST /integracoes/google/tipos

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Campos do envio: `invite`, formulário inteiro (ver a tela com --html)

### POST /integracoes/infinitepay

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Link de teste de R$ 1,00 (só gera o link para conferir o handle; ninguém é cobrado se não pagar).

### POST /integracoes/outstand/mensagens

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

### POST /integracoes/outstand/segredo

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

### GET /integracoes/outstand/voltou

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Parâmetros na URL: `error`, `success`, `username`

### POST /integracoes/redes

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Redes sociais: por qual provedor as publicações saem (Upload-Post, Zernio ou Outstand) e teste de conexão (só leitura).
- Campos do envio: `provedor`

### POST /integracoes/redes/ativa

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Ativar ou desativar uma rede de um projeto (Contas das redes): desativada, some das janelas de publicar e não gera aviso de queda.
- Campos do envio: `projeto`, `ativa`, `rede`

### POST /integracoes/redes/modo

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Publicar de verdade ou só simular, por provedor. Ligar pede a confirmação na tela e fica na auditoria.
- Campos do envio: `provedor`, `ligar`, `confirmar`

### POST /integracoes/redes/outstand

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Outstand: o TikTok sai direto ou como rascunho na caixa do TikTok (a pessoa termina no app) e se o vídeo é ajustado para cada rede.
- Campos do envio: `modo`, `ajustar`

### POST /integracoes/redes/rotas

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Cada rede por um provedor: o padrão é o provedor em uso; aqui a gestão manda redes específicas por outro (ex.: X pela Zernio).

### POST /integracoes/redes/testar

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Campos do envio: `provedor`

### POST /integracoes/redes/verificar

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro
- Verifica agora as contas de todos os provedores configurados (o worker faz isto sozinho a cada 15 min) e avisa a gestão do que caiu.

### POST /integracoes/yourls

- Permissão: `integrations.manage` (Integrações), e a rota confere mais por dentro

## lixeira

### GET /lixeira

- Permissão: pessoal: só chave sem permissão desmarcada
- Parâmetros na URL: `de`, `tipo`

### POST /lixeira/:id/apagar

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /lixeira/:id/restaurar

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `voltar`

### POST /lixeira/lote/:batch/restaurar

- Permissão: pessoal: só chave sem permissão desmarcada
- "Desfazer" do aviso depois de apagar: devolve tudo o que saiu naquela exclusão.

## mensagens

### GET /mensagens

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### GET /mensagens/:id(\d+)

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/avisos

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- minha preferência para grupos (tudo | mencoes)
- Campos do envio: `modo`

### GET /mensagens/conversas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/conversas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `tipo`, `nome`, `pessoas`, `pessoa`

### GET /mensagens/conversas/:id

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/conversas/:id/avisos

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `modo`

### POST /mensagens/conversas/:id/lida

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `ate`

### GET /mensagens/conversas/:id/mensagens

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Parâmetros na URL: `antes`, `limite`

### POST /mensagens/conversas/:id/mensagens

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `client_id`, `html`, `anexos`, `parent_id`

### POST /mensagens/conversas/:id/nome

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `nome`

### GET /mensagens/conversas/:id/novidades

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Parâmetros na URL: `desde`

### POST /mensagens/conversas/:id/pessoas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `pessoas`

### POST /mensagens/conversas/:id/pessoas/:uid/papel

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `papel`

### POST /mensagens/conversas/:id/pessoas/:uid/remover

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/conversas/:id/resumo

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- Campos do envio: `alcance`, `desde_id`, `parent_id`

### POST /mensagens/conversas/:id/sair

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### GET /mensagens/conversas/:id/threads-nao-lidas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- painel "Respostas não lidas" da conversa e a leitura de cada thread

### POST /mensagens/m/:mid/apagar

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/m/:mid/editar

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/m/:mid/reagir

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### GET /mensagens/m/:mid/respostas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### POST /mensagens/m/:mid/tarefa

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- "Criar tarefa" na mensagem: a IA lê a mensagem (ou a thread inteira) e devolve o rascunho da janela Nova tarefa; nada é criado aqui.
- Campos do envio: `alcance`

### POST /mensagens/m/:mid/thread-lida

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### GET /mensagens/nao-lidas

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

### GET /mensagens/referencias

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro
- # numa mensagem: episódios, cortes, convidados, patrocinadores, publicações e tarefas que a pessoa pode ver
- Parâmetros na URL: `q`

### GET /mensagens/resumos/:id

- Permissão: `chat.use` (Usar as mensagens da equipe), e a rota confere mais por dentro

## metricas

### POST /metricas/vitals

- Permissão: pessoal: só chave sem permissão desmarcada
- Velocidade real: o navegador manda (sendBeacon) as medições da página ao sair dela. Sem resposta útil: 204.
- Campos do envio: formulário inteiro (ver a tela com --html)

## notificacoes

### GET /notificacoes

- Permissão: pessoal: só chave sem permissão desmarcada
- notificações
- Parâmetros na URL: `tipo`, `filtro`

### GET /notificacoes/:id/abrir

- Permissão: pessoal: só chave sem permissão desmarcada
- abrir uma notificação: marca como lida e vai para o item

### POST /notificacoes/:id/lida

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /notificacoes/lembretes

- Permissão: `guests.read` (Ver convidados), e a rota confere mais por dentro
- aba Lembretes da gravação: a fila de quem a produtora precisa avisar

### POST /notificacoes/lidas

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `tipo`

### POST /notificacoes/mensagens

- Permissão: pessoal: só chave sem permissão desmarcada
- preferência pessoal: avisos de mensagens de grupo (tudo | só quando me marcam)
- Campos do envio: `modo`

### POST /notificacoes/preferencias

- Permissão: pessoal: só chave sem permissão desmarcada
- preferência pessoal: silenciar tipos
- Campos do envio: `silenciar`

### POST /notificacoes/push/inscrever

- Permissão: pessoal: só chave sem permissão desmarcada
- alertas neste aparelho (Web Push)
- Campos do envio: `subscription`

### POST /notificacoes/push/sair

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `endpoint`

### POST /notificacoes/push/teste

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /notificacoes/resumo

- Permissão: pessoal: só chave sem permissão desmarcada

## novidades

### GET /novidades

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /novidades/visto

- Permissão: pessoal: só chave sem permissão desmarcada
- Dispensar o aviso sem abrir a página. Volta para onde a pessoa estava (só caminhos do próprio painel).
- Campos do envio: `voltar`

## patrocinadores

### GET /patrocinadores

- Permissão: `sponsors.read` (Ver patrocinadores), e a rota confere mais por dentro
- quadro / lista
- Parâmetros na URL: `view`, `q`, `owner`, `stage`

### POST /patrocinadores

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `confirmar_duplicata`, formulário inteiro (ver a tela com --html)

### GET /patrocinadores/:id

- Permissão: `sponsors.read` (Ver patrocinadores), e a rota confere mais por dentro
- detalhe
- Parâmetros na URL: `abrir`

### POST /patrocinadores/:id

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/abordagens

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `canal`, formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/arquivo

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Parâmetros na URL: `tipo`, `nome`
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### GET /patrocinadores/:id/arquivos/:fid

- Permissão: `sponsors.read` (Ver patrocinadores), e a rota confere mais por dentro
- Parâmetros na URL: `baixar`, `w`

### GET /patrocinadores/:id/arquivos/:fid/baixar

- Permissão: `sponsors.read` (Ver patrocinadores), e a rota confere mais por dentro
- Baixar: um link curto e assinado do Backblaze (arquivo grande não passa inteiro pela memória do servidor).

### POST /patrocinadores/:id/arquivos/:fid/excluir

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro

### POST /patrocinadores/:id/arquivos/:fid/principal

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- A logo principal: a que vai para o media kit e o portal do patrocinador.

### POST /patrocinadores/:id/avancar

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- próximo passo guiado: a janela manda só os campos que faltam para a etapa; salva e, se der, muda a etapa
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /patrocinadores/:id/briefing

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- briefing (a equipe também pode preencher/ajustar)

### POST /patrocinadores/:id/briefing

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `landing_url`, formulário inteiro (ver a tela com --html)

### GET /patrocinadores/:id/editar

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- editar
- Parâmetros na URL: `para`

### POST /patrocinadores/:id/entregaveis

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/entregaveis/:did

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `status_only`, `status`, `restaurar`, formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/entregaveis/:did/excluir

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro

### POST /patrocinadores/:id/episodios

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- episódios contemplados
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/etapa

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `status`, formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/excluir

- Permissão: `sponsors.delete` (Apagar patrocinadores), e a rota confere mais por dentro
- excluir

### POST /patrocinadores/:id/follow-up

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- follow-up marcado à mão (Em negociacao) Campos: quando (AAAA-MM-DD) ou remover=1; feito=1 registra "contato feito" antes de marcar o próximo.
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/links

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- links públicos (media kit / formulário / portal)
- Campos do envio: `regenerar`

### POST /patrocinadores/:id/material/:fid/cancelar

- Permissão: pessoal: só chave sem permissão desmarcada

### POST /patrocinadores/:id/material/:fid/concluir

- Permissão: pessoal: só chave sem permissão desmarcada

### PUT /patrocinadores/:id/material/:fid/parte/:n

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/material/:fid/parte/:n/ok

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /patrocinadores/:id/material/:fid/partes

- Permissão: pessoal: só chave sem permissão desmarcada

### GET /patrocinadores/:id/material/:fid/urls

- Permissão: pessoal: só chave sem permissão desmarcada
- Envio direto ao Backblaze: o navegador pede o link assinado de cada parte e confirma a parte depois de enviá-la.
- Parâmetros na URL: `partes`

### POST /patrocinadores/:id/material/descartar-parados

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Descartar os envios que pararam no meio (libera o espaço que as partes ocupam no Backblaze).

### GET /patrocinadores/:id/material/existentes

- Permissão: pessoal: só chave sem permissão desmarcada
- O que já está nas pastas (para a janela de envio reconhecer repetidos e envios que pararam no meio).

### POST /patrocinadores/:id/material/iniciar

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `kind`, `tamanho`, `substituir`, `nome`, `tipo`

### POST /patrocinadores/:id/material/trazer

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Trazer do outro projeto: a mesma empresa já tem o material em outro contrato; copia os escolhidos para este.
- Campos do envio: `arquivo`

### POST /patrocinadores/:id/media-kit

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- mudar etapa (formulário ou arrastar no quadro) Prova social: a marca aparece em "Marcas que escolheram estar nessas conversas" no media kit.
- Campos do envio: `mostrar`

### POST /patrocinadores/:id/nota

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `nota`

### POST /patrocinadores/:id/pagamento

- Permissão: `finance.write` (Lançar, pagar, acertar e fechar o mês), e a rota confere mais por dentro
- Campos do envio: `first_due`, `installments`

### POST /patrocinadores/:id/plano

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Reaplica o plano da cota: traz de volta o que foi retirado e tira o que o plano não tem mais.

### POST /patrocinadores/:id/reunioes

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/reunioes/:mid

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /patrocinadores/:id/reunioes/:mid/cancelar

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro

### POST /patrocinadores/:id/reunioes/:mid/meet

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro

### POST /patrocinadores/:id/reunioes/:mid/resumo

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Campos do envio: `resumo_html`

### POST /patrocinadores/:id/reunioes/:mid/tentar

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro

### POST /patrocinadores/:id/site

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- Site (podcastpulso.com): um patrocinador oficial (no máximo) e "esconder do site". O formulário manda os dois interruptores juntos.
- Campos do envio: `official`, `hidden`

### POST /patrocinadores/:id/tambem

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- a mesma empresa em outro projeto "Abrir negociação também no Projeto 100": cria o contrato lá, em Prospecção, com os dados da empresa.
- Campos do envio: `project_id`

### GET /patrocinadores/novo

- Permissão: `sponsors.write` (Cadastrar, mover e cuidar dos patrocinadores), e a rota confere mais por dentro
- criar

## pautas

### POST /pautas

- Permissão: `pautas.write` (Escrever, mandar para aprovação e registrar a resposta), e a rota confere mais por dentro
- Escrever ou editar (o documento nasce aqui, ligado ao vídeo ou ao convidado).
- Campos do envio: `episode_id`, `guest_id`, `kind`, formulário inteiro (ver a tela com --html)

### POST /pautas/:id/enviada

- Permissão: `pautas.write` (Escrever, mandar para aprovação e registrar a resposta), e a rota confere mais por dentro
- "Copiar para o WhatsApp": o texto já foi para a área de transferência no navegador; aqui fica o registro.
- Campos do envio: `to`

### POST /pautas/:id/link

- Permissão: `pautas.write` (Escrever, mandar para aprovação e registrar a resposta), e a rota confere mais por dentro
- Campos do envio: `to`

### POST /pautas/:id/resposta

- Permissão: `pautas.write` (Escrever, mandar para aprovação e registrar a resposta), e a rota confere mais por dentro
- A resposta que veio pelo WhatsApp: aprovada, ou com ajustes pedidos.
- Campos do envio: `resposta`, `by`, `note`

## perfil

### GET /perfil

- Permissão: pessoal: só chave sem permissão desmarcada
- perfil

### POST /perfil

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: `name`

### POST /perfil/senha

- Permissão: pessoal: só chave sem permissão desmarcada
- Campos do envio: formulário inteiro (ver a tela com --html)

## plateia

### GET /plateia/painel

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- painel
- Parâmetros na URL: `dias`, `anteriores`

### POST /plateia/painel/ajustes

- Permissão: `audience.manage` (Ajustar a página da plateia), e a rota confere mais por dentro
- ajustes da página (gestão)
- Campos do envio: `price`, `whatsapp`, `meta_pixel`, `ga4`, `duration`, `location`, `active`

### POST /plateia/painel/imagem/:slot

- Permissão: `audience.manage` (Ajustar a página da plateia), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /plateia/painel/inscricoes.csv

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Planilha das inscrições (UTM incluídas) para cruzar com as campanhas.

### POST /plateia/painel/leads

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Adicionar uma pessoa à mão (já combinada por fora): entra no pedido da gravação escolhida; pode já nascer Selecionada.
- Campos do envio: `guest_id`, `name`, `country`, `phone`, `status`, formulário inteiro (ver a tela com --html)

### POST /plateia/painel/leads/:id

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Muda a situação do pedido (Selecionado tem janela própria: pede o valor combinado).
- Campos do envio: `status`, `notes`

### POST /plateia/painel/leads/:id/confirmar

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Confirmar a participação: valor combinado, vencimento e (se já pagou) a data do recebimento. Vira conta a receber no financeiro.
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /plateia/painel/leads/:id/editar

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Editar os dados do pedido (nome, WhatsApp, gravação, observações). A situação muda no chip da lista ou arrastando no quadro.
- Campos do envio: `name`, `country`, `phone`, `guest_id`, `notes`

### POST /plateia/painel/leads/:id/excluir

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Excluir o pedido. Não apaga o que já foi pago: o recebimento precisa ser desfeito antes (o dinheiro não some do financeiro sem querer).

### POST /plateia/painel/leads/:id/link

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Link de pagamento (InfinitePay): gerar ou trocar o valor. Cria um link novo; o anterior deixa de ser o atual.
- Campos do envio: `amount`

### POST /plateia/painel/leads/:id/mover

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Arrastar no quadro: mesma regra, resposta em JSON. Selecionado não passa por aqui (a janela pede o valor combinado).
- Campos do envio: `status`

### POST /plateia/painel/leads/:id/recebido

- Permissão: `audience.read` (Ver inscrições da plateia), e a rota confere mais por dentro
- Campos do envio: `desfazer`, `paid_on`

## previa-link

### GET /previa-link

- Permissão: pessoal: só chave sem permissão desmarcada
- Parâmetros na URL: `url`

## projeto

### POST /projeto

- Permissão: pessoal: só chave sem permissão desmarcada
- Seletor de projeto (topo do menu): guarda a escolha da pessoa e volta para a mesma tela. Vazio = todos os projetos.
- Campos do envio: `project`, `voltar`

## quadros

### GET /quadros/:fid

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `w`

### POST /quadros/:fid/rostos

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

## reacoes

### POST /reacoes

- Permissão: `comments.write` (Comentar), e a rota confere mais por dentro
- comentários Reação com emoji: clicar de novo tira. Devolve a barra pronta para trocar na página.
- Campos do envio: formulário inteiro (ver a tela com --html)

## responsavel

### POST /responsavel

- Permissão: pessoal: só chave sem permissão desmarcada
- responsável (bolinha)
- Campos do envio: `tipo`, `id`, `user_id`

## roteiros

### GET /roteiros

- Permissão: conferida dentro da rota
- Parâmetros na URL: `sessao`, `aba`

### GET /roteiros/:id

- Permissão: conferida dentro da rota
- Parâmetros na URL: `editar`, `aba`

### POST /roteiros/:id/comentario

- Permissão: conferida dentro da rota
- Campos do envio: `texto`

### POST /roteiros/:id/estado

- Permissão: conferida dentro da rota
- Campos do envio: `mover`

### POST /roteiros/:id/gravado

- Permissão: conferida dentro da rota

### POST /roteiros/:id/producao

- Permissão: conferida dentro da rota
- Campos do envio: `telao`, `parte`, formulário inteiro (ver a tela com --html)

### GET /roteiros/:id/producao/:parte

- Permissão: conferida dentro da rota
- Parâmetros na URL: `editar`

### POST /roteiros/:id/resposta

- Permissão: conferida dentro da rota
- Campos do envio: `resposta`, `recado`

### POST /roteiros/:id/shorts

- Permissão: conferida dentro da rota
- Campos do envio: `trecho`, `origem`

### GET /roteiros/:id/teleprompter

- Permissão: conferida dentro da rota

### POST /roteiros/:id/texto

- Permissão: conferida dentro da rota
- Campos do envio: `body_html`, `base`

### GET /roteiros/links

- Permissão: conferida dentro da rota

### POST /roteiros/links

- Permissão: conferida dentro da rota
- Campos do envio: `nome`, `papel`

### POST /roteiros/links/:id/revogar

- Permissão: conferida dentro da rota

### GET /roteiros/lista-lateral

- Permissão: conferida dentro da rota
- Parâmetros na URL: `atual`

### GET /roteiros/novo

- Permissão: conferida dentro da rota
- Parâmetros na URL: `sessao`

### POST /roteiros/novo

- Permissão: conferida dentro da rota
- Campos do envio: `sessao`, `titulo`, `formato`

### GET /roteiros/shorts/:id

- Permissão: conferida dentro da rota
- Parâmetros na URL: `aba`, `editar`

### POST /roteiros/shorts/:id

- Permissão: conferida dentro da rota
- Campos do envio: `acao`, `recado`, `texto`, `feito`, formulário inteiro (ver a tela com --html)

### GET /roteiros/shorts/:id/teleprompter

- Permissão: conferida dentro da rota

### GET /roteiros/voltar

- Permissão: conferida dentro da rota

## sessoes

### GET /sessoes

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro

### POST /sessoes

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /sessoes/:id

- Permissão: `episodes.read` (Ver vídeos e episódios), e a rota confere mais por dentro
- Parâmetros na URL: `abrir`

### POST /sessoes/:id

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/arquivos

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/cancelar

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/duracao

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/encerrar

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/link

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/videos

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/videos/:eid/gravado

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/videos/:eid/mover

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/videos/:eid/nota

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

### POST /sessoes/:id/videos/:eid/tirar

- Permissão: `production.manage` (Tocar a produção (gravado, liberar, tarefas)), e a rota confere mais por dentro

## social

### GET /social

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro

### GET /social/automacoes

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- Parâmetros na URL: `nova`

### POST /social/automacoes

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /social/automacoes/:id

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro

### POST /social/automacoes/:id

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /social/automacoes/:id/:acao(ativar|pausar|excluir|rodar)

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Campos do envio: `confirmar`

### POST /social/automacoes/links

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Links que a automação manda no direct: canal do YouTube, comunidade do WhatsApp e Spotify.
- Campos do envio: formulário inteiro (ver a tela com --html)

### GET /social/comentarios

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro
- Parâmetros na URL: `pub`, `vista`, `todos`

### POST /social/comentarios/:id/:acao(aprovar|ignorar|tirar|tentar|apagar|sem-direct)

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro

### POST /social/comentarios/:id/resposta

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro
- Campos do envio: `texto`, `direct`

### POST /social/comentarios/aprovar-todas

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro
- Campos do envio: `pub`

### POST /social/comentarios/buscar

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro

### POST /social/comentarios/config

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Campos do envio: formulário inteiro (ver a tela com --html)

### POST /social/comentarios/ligar

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Campos do envio: `on`

### GET /social/comentarios/numeros

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro
- Números dos comentários e das automações, por dia (?dia=AAAA-MM-DD; sem ele, hoje).
- Parâmetros na URL: `dia`

### POST /social/comentarios/tentar-todas

- Permissão: `social.comments` (Cuidar dos comentários), e a rota confere mais por dentro
- Campos do envio: `pub`

### GET /social/ideias

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- ideias
- Parâmetros na URL: `status`

### POST /social/ideias/:id/:acao(aprovar|feita|descartar|reabrir)

- Permissão: `social.ideas` (Pedir ideias à IA), e a rota confere mais por dentro

### POST /social/ideias/gerar

- Permissão: `social.ideas` (Pedir ideias à IA), e a rota confere mais por dentro
- Campos do envio: `episodes`, `kinds`

### GET /social/insights

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- insights
- Parâmetros na URL: `atualizar`

### GET /social/instagram/sugestoes

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- Instagram: alternativas para collab e marcação (convidado do episódio primeiro, convidados com @ e perfis já usados).
- Parâmetros na URL: `episodio`, `q`

### GET /social/novo

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- novo post (só o que ainda não foi usado)
- Parâmetros na URL: `tipo`, `publicados`, `item`

### GET /social/publicacoes

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro
- publicações
- Parâmetros na URL: `status`, `tipo`, `q`

### GET /social/publicacoes/:id

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro

### POST /social/publicacoes/:id

- Permissão: `social.request` (Montar posts (vão para revisão)), e a rota confere mais por dentro
- Campos do envio: `agendar`, `title`, `description`, `reenviar`

### POST /social/publicacoes/:id/:acao(atualizar|repetir|parar|cancelar)

- Permissão: `social.read` (Ver publicações, ideias e números), e a rota confere mais por dentro

### POST /social/publicacoes/:id/aprovar

- Permissão: `social.publish` (Publicar direto e aprovar posts), e a rota confere mais por dentro

### POST /social/publicacoes/:id/por-fora

- Permissão: `social.publish` (Publicar direto e aprovar posts), e a rota confere mais por dentro
- revisão da gestão Uma rede foi postada por fora (pelo app da rede): registra o link e a rede passa a contar como no ar.
- Campos do envio: `platform`, `url`

### POST /social/publicacoes/:id/recusar

- Permissão: `social.publish` (Publicar direto e aprovar posts), e a rota confere mais por dentro
- Campos do envio: `note`

### POST /social/publicacoes/:id/reenviar

- Permissão: `social.publish` (Publicar direto e aprovar posts), e a rota confere mais por dentro
- Reenviar editando: só as redes marcadas, com o texto e o collab do Instagram desta vez (o que já saiu não muda).
- Campos do envio: `platforms`, `title`, `description`, formulário inteiro (ver a tela com --html)

### POST /social/publicacoes/:id/respostas-ia

- Permissão: `social.automate` (Automações de comentários e directs), e a rota confere mais por dentro
- Liga ou desliga a IA nos comentários de uma publicação.
- Campos do envio: `on`

### POST /social/publicar

- Permissão: `social.request` (Montar posts (vão para revisão)), e a rota confere mais por dentro
- Campos do envio: `tipo`, `confirmar`, `platforms`, `agendar`, `title`, `description`, `clip_id`, `cover_ids`, formulário inteiro (ver a tela com --html)

## tarefas

### GET /tarefas

- Permissão: `tasks.read` (Ver tarefas), e a rota confere mais por dentro
- Parâmetros na URL: `escopo`, `visao`, `q`, `mes`, `episodio`, `convidado`, `patrocinador`, `nova`, `feitas`

### POST /tarefas

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro
- Campos do envio: `assignee_id`, `project_id`, `source_message_id`, `source_scope`, `repete`, formulário inteiro (ver a tela com --html)

### GET /tarefas/:id

- Permissão: `tasks.read` (Ver tarefas), e a rota confere mais por dentro

### POST /tarefas/:id

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro
- Campos do envio: `assignee_id`, `episode_id`, formulário inteiro (ver a tela com --html)

### POST /tarefas/:id/excluir

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro

### POST /tarefas/:id/parar-de-repetir

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro

### POST /tarefas/:id/status

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro
- Mudança rápida de status (quadro e lista). Bloqueada exige motivo.
- Campos do envio: `status`, `block_reason`

### POST /tarefas/voz

- Permissão: `tasks.write` (Criar e mexer nas próprias tarefas), e a rota confere mais por dentro
- Tarefa por voz: o navegador manda o áudio, o servidor transcreve e organiza em um rascunho de tarefa (nada é criado aqui).
- Campos do envio: `length`, formulário inteiro (ver a tela com --html)

## usuarios

### GET /usuarios

- Permissão: `users.read` (Ver usuários), e a rota confere mais por dentro
- listagem
- Parâmetros na URL: `q`, `role`, `status`

### POST /usuarios

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
- Campos do envio: `name`, `email`, `role`, `house`, `access_until`, formulário inteiro (ver a tela com --html)

### POST /usuarios/:id

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
- Campos do envio: `name`, `email`, `acesso`, `house`, `access_until`, formulário inteiro (ver a tela com --html)

### GET /usuarios/:id/editar

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
- editar

### POST /usuarios/:id/excluir

- Permissão: `users.delete` (Excluir usuários), e a rota confere mais por dentro
- excluir (só superadmin)

### POST /usuarios/:id/reenviar

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
- reenviar link de acesso / forçar redefinição

### POST /usuarios/:id/status

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
- ativar / desativar
- Campos do envio: `active`

### GET /usuarios/novo

- Permissão: `users.write` (Criar e editar usuários), e a rota confere mais por dentro
