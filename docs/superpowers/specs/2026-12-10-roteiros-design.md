# Roteiros no Studio — especificação

Data: 2026-12-10 · Autor: Matheus (dono) com Claude · Estado: **para aprovação** (revisada por construtor sem contexto; respostas do dono na seção 16).
Protótipo aprovado: `Studio/roteiros/` (página única gerada por `_gerar.py`), publicado como artefato "Studio · Roteiros (protótipo)".
Código alvo: `~/Documents/Code/sistema-pulso` (Health Scale Studio). Quando a construção começar, copiar este arquivo para
`docs/superpowers/specs/2026-12-10-roteiros-design.md` daquele repositório.

## 1. Por que

O Projeto 100 grava em lote (cerca de 10 vídeos por sessão) com dois médicos seniores. Hoje o roteiro nasce em
markdown e PDF, vai por WhatsApp, volta com ajustes por áudio e é lido na gravação num artefato avulso. A informação
fica espalhada e ninguém sabe ao certo o que foi aprovado, o que foi gravado e o que mudou.

O módulo junta num lugar só: escrever o roteiro, os médicos lerem, editarem, comentarem e aprovarem, a ordem do dia de
gravação com o check de gravado, o teleprompter e o material de produção de cada vídeo (títulos, miniaturas, Shorts,
números do telão, descrição). Serve ao Projeto 100 agora e a qualquer projeto do Studio depois.

## 2. Quem usa e como

| Pessoa | Entra por | Faz |
|---|---|---|
| Matheus, Acauã (equipe) | login do Studio | Cria e edita roteiros, monta o dia de gravação, preenche a produção, gera os links pessoais |
| Dr. José Bento, Dr. Sang (revisores) | link pessoal, sem senha | Lê, edita o texto, comenta, aprova ou pede ajuste, usa o teleprompter |
| Pedro (leitor) | link pessoal, sem senha | Lê e acompanha; usa o teleprompter |

Momentos: antes do dia (equipe escreve e envia; médicos revisam no celular ou no PC) e no dia (teleprompter em tablet,
notebook ou celular; a equipe dá o check de gravado ao fim de cada vídeo).

## 3. Escopo

Dentro: roteiro e gravação. Vídeos e Shorts como itens do mesmo tipo, com o mesmo fluxo de status.

Fora (agora): gestão do canal (publicação, status "publicado", agendamento, métricas), escrita de roteiro por IA,
edição de vídeo. O status do episódio depois de gravado continua sendo o fluxo de produção que já existe no Studio
(`disponivel_edicao` em diante) e não aparece neste módulo.

Anti-objetivos (falhou mesmo funcionando): exigir senha ou cadastro dos médicos; tela que pareça sistema de gestão
(tabelas, filtros, colunas) para quem só precisa ler e aprovar; roteiro disputando espaço com controles.

## 4. Decisões do dono

1. Fica **dentro do Studio**, com o banco e a estrutura dele, adaptável a outros projetos (logo e falantes por projeto).
2. **Médicos editam e comentam**, além de aprovar ou pedir ajuste. Recebem antes do dia para aprovar.
3. **Status de um item**: Para revisar, Ajuste pedido, Aprovado, Gravado, Descartado. Shorts usam os mesmos status.
   Nada de "publicado" ou "a cortar" neste módulo.
4. **Shorts são vídeos curtos**: mesma linha na lista, página própria com Roteiro e Produção, mesmo check.
5. **O roteiro mostra só o que os médicos falam.** Títulos, miniaturas, Shorts, telão, descrição e capítulos ficam na
   aba Produção, cada um com tela própria, para não poluir o texto.
6. **Visual**: estrutura e tokens da identidade nova do Studio (`Studio/redesign/css/tokens.css`) com cores
   **neutras** (sem o verde da HS, porque é subsistema de um projeto), jeito de app do iOS, letra grande, um botão
   principal pequeno no topo, o resto no menu "…". Logo do projeto no canto. Tema claro e escuro, seguindo o sistema.
7. **Foco no texto em todos os aparelhos**, como no Google Docs: controles pequenos nas bordas; no PC a lista vira
   gaveta lateral (botão ou mouse na borda esquerda) quando um roteiro está aberto.
8. **Teleprompter sempre à vista**: botão na tela inicial (abre no próximo vídeo a gravar) e ícone no topo de cada
   roteiro. Escolhe o vídeo pelo título.
9. **Sem gestão do canal por enquanto**; pode entrar depois.

Divergência registrada: o `CLAUDE.md` do Studio manda páginas externas usarem a marca do projeto
(`docs/manual-de-marca-projeto-100.md`). Aqui o dono escolheu tema neutro com o logo do projeto. Registrar em `memory.md`.

## 5. O que já existe no Studio e será reaproveitado

| Precisa | Já existe | Uso |
|---|---|---|
| Vídeo | `episodes` (`format='video'`, numeração por projeto, `videoNo`) | Cada roteiro pertence a um episódio |
| Roteiro | `pautas` com `kind='roteiro'`, `body_html`+`body`, `pauta_versions`, `pauta_events` | Texto, versões e histórico |
| Estados do roteiro | `pautas.state` a_fazer, elaboracao, aprovacao, ajustes, aprovada | Mapa na seção 6 |
| Dia de gravação | `recording_sessions` + `episodes.session_id/session_position` | Ordem e check |
| Gravado | episódio sai de `pre_producao` (já é o check da sessão) | Mesmo gesto |
| Produção | `episode_metadata` (`yt_title`, `yt_description`, `chapters`, `thumb_text`) | Estender (seção 7) |
| Comentários | `comments` polimórfico com `body_html` | Estender para pessoa de fora |
| Link sem login | padrão de `sponsorPublic.js` (link mágico, sessão em cookie, CSRF, revogar) | Base do link pessoal |
| Aprovação por link | `approval_links` (um link por versão, 30 dias) | Continua para aprovação avulsa; o link pessoal não o substitui |
| Editor de texto | `partials/rich-editor.ejs` + `richText.js` (sanitize) | Edição do roteiro |
| Lixeira | `trash_items` | Excluir de verdade; "Descartado" é status |
| Escopo e permissões | `scope.where/assert/target`, `permissions.js`, `project_members` | Toda rota nova |

## 6. Modelo de dados

Migrações a partir de `113_`.

**Estados.** O status mostrado é calculado:

| Mostrado | Regra |
|---|---|
| Para revisar | `pautas.state` em `a_fazer`, `elaboracao` ou `aprovacao` |
| Ajuste pedido | `pautas.state = 'ajustes'` |
| Aprovado | `pautas.state = 'aprovada'` e episódio em `pre_producao` |
| Gravado | episódio fora de `pre_producao` (para Short: `roteiro_shorts.state = 'gravado'`) |
| Descartado | `pautas.state = 'descartada'` (novo valor no CHECK) |

A equipe ainda vê "Ideia" e "Em escrita" (`a_fazer`, `elaboracao`) no painel; para revisores, esses roteiros não
aparecem (só a partir de `aprovacao`). Chamada minha: o médico só vê o que foi enviado para ele.

**Falantes por projeto** (`projects.speakers JSONB`, novo): lista de `{tag: "BENTO", nome: "Dr. José Bento", cor: "#2A4FE0"}`.
A etiqueta é escrita em maiúsculas no texto e o renderizador a destaca. Cor clara e escura derivadas no CSS.

**`roteiro_shorts`** (nova): `id`, `project_id`, `episode_id`, `position`, `origem` (`corte`|`a_parte`), `trecho`
(texto do roteiro do Short), `titulo`, `descricao`, `state` (`aprovacao`|`ajustes`|`aprovada`|`gravado`|`descartada`),
`session_id` e `session_position` (só `a_parte`), `clip_id` (opcional, liga ao `episode_clips` quando o corte existir),
`created_at`, `updated_at`. Índice `(episode_id, position)`.
- `corte`: sai do vídeo longo. Fica "Gravado" quando o vídeo de origem é gravado; sem check próprio nem teleprompter.
- `a_parte`: gravado à parte na sessão. Entra na ordem do dia, tem teleprompter e check próprio (só equipe).

**`episode_metadata`** (estender): `title_options JSONB` (lista de textos A, B, C), `thumb_briefs JSONB` (lista de
descrições), `keyword TEXT` (palavra do primeiro minuto), `pinned_comment TEXT`, `telao JSONB` (linhas `{dado, fonte}`).
`yt_description` guarda a primeira linha; `chapters` guarda um capítulo por linha.

**`project_access_links`** (nova): `id`, `project_id`, `name`, `role` (`revisor`|`leitor`), `token_hash`,
`created_by`, `created_at`, `revoked_at`, `revoked_by`, `last_seen_at`. Sessão em cookie como no patrocinador.

**Autoria de fora**: `comments.external_link_id` e `pauta_events.external_link_id` (FK para `project_access_links`)
para registrar "Dr. José Bento comentou" sem ser usuário. `pauta_versions` ganha `saved_by_link_id`.

**Aprovação**: `roteiro_approvals` (nova) `pauta_id` ou `short_id`, `link_id` ou `user_id`, `version_id`,
`answer` (`aprovado`|`ajustes`), `note`, `created_at`. Aprovado quando **um** revisor aprova (chamada minha; a tela
mostra quem). **Vale a resposta mais recente**: se um aprova e o outro pede ajuste depois, fica "Ajuste pedido".
Quem editou pode aprovar a própria edição. Editar o texto depois de aprovado volta para "Para revisar" e mostra
"Texto mudou depois da aprovação".

**Versões**: salvar uma edição atualiza `pautas.body_html` e grava evento com o autor; **não** cria `pauta_version`.
A versão (foto) é criada quando o status muda: enviar para revisar, aprovar, pedir ajuste. Assim um ajuste de vírgula
não multiplica versões. O conflito de edição usa `pautas.updated_at` como versão base. Os links de aprovação avulsos
(`approval_links`) seguem a regra deles (ficam desatualizados quando o texto muda).

## 7. Telas

Referência visual e de comportamento: o protótipo. Todas em celular, tablet e PC, claro e escuro.

**Início (lista).** Título "Roteiros", linha "Gravação de <dia>" (sessão escolhida: a próxima `planejada`; seletor de
sessão no "…" para ver anteriores). Abas Vídeos e Shorts. Em Vídeos: cartão "N de M gravados", botão "Abrir
teleprompter · <próximo>", lista na ordem da sessão com círculo de gravado e status escrito. Em Shorts: agrupados pelo
vídeo, mesma linha. Descartados num grupo recolhido. Para a equipe, o "…" tem "Novo roteiro" e "Montar gravação".

**Roteiro.** Barra fina no topo: voltar, botão de lista (PC), pílula "Aprovar" (só para revisor e equipe, só em
Para revisar e Ajuste pedido; "Recuperar" em Descartado), ícone do teleprompter, "…". Abaixo: abas de texto Roteiro e
Produção; número, quadro e duração; título; linha de status com quem aprovou e contagem de comentários.
Aba Roteiro: o texto diagramado (seção 8), "Para o colega" recolhido, comentários, histórico.
Aba Produção: lista com Títulos, Miniaturas, Shorts, Números do telão, Descrição e capítulos; cada um abre tela própria
com "Copiar" onde é texto de colar. Revisor vê Produção só para leitura (chamada minha: não é o trabalho dele).
Menu "…": Comentar, Pedir ajuste, Editar o texto, Marcar como gravado (só equipe), Voltar para revisão, Descartar
(por último, em vermelho). Leitor não comenta (chamada minha: o Pedro é "para ver"); dá para mudar depois.

**Short.** Igual ao roteiro. Roteiro: trecho e atalho para o vídeo completo; o "…" mostra se é corte ou gravado à parte
e deixa trocar. Teleprompter e check só no Short gravado à parte. Produção: título e descrição do Short, editáveis.

**Check de gravado (só equipe).** Usa a permissão que já move a produção (`production.manage`) e o mesmo serviço
(`sessions.markRecorded`). Para um toque errado não disparar a produção: o check aparece na hora com aviso
"Marcado como gravado · Desfazer" e o movimento real só roda quando o aviso some (6 s). Depois disso, desfazer é pelo
fluxo de produção que já existe. Revisor e leitor veem o check só como estado, sem tocar.

**Teleprompter.** Tela cheia preta. Topo: fechar, título que abre a escolha do vídeo, botão "Aa" (velocidade, letra,
espelhar, tela cheia). Embaixo: reiniciar, voltar, iniciar/pausar, avançar. Tocar no texto pausa; controles somem
rodando; teclas espaço, setas, Home, Esc. Fim do roteiro: "Marcar como gravado" e "Próximo vídeo". Ajustes guardados
no aparelho. Mostra só a aba Roteiro do texto.

**Gaveta no PC (≥1024 px).** Com item aberto a lista some; abre pelo botão ou com o mouse na borda esquerda; fecha ao
tirar o mouse (quando aberta pela borda), Esc ou clique fora. Item aberto destacado.

**Edição.** Botão "Editar o texto" troca a barra do topo por Cancelar e Salvar. Editor: o `rich-editor` com barra
mínima (negrito, lista, etiqueta de falante). Ao salvar: nova `pauta_version`, evento no histórico com o autor. Se
outra pessoa salvou antes (versão base diferente), não sobrescreve: mostra "Alguém salvou antes. Ver a versão nova" e
mantém o rascunho na tela.

**Links pessoais (equipe).** Em Projeto › Acessos por link: criar (nome, papel), copiar mensagem pronta para o
WhatsApp, revogar, ver último acesso. Gerar de novo invalida o anterior.

## 8. Renderização do texto

Portar `Projeto 100/roteiros/2026-12-14/_falantes.py` para `src/services/roteiroRender.js`, aplicado na exibição
(o banco guarda o HTML limpo):

- etiquetas de falante do projeto (`BENTO`, `SANG`, `OS DOIS`) fora de aspas viram selo colorido;
- citações entre aspas em negrito; números com unidade em negrito (mesma expressão regular e exclusões do Python);
- cabeçalho de ponto "N. Título (m:ss a m:ss) · QUEM" vira bloco com número, título, tempo e quem fala;
  Abertura, Promessa e Fecho idem; "Nada antes disso…" vira dica; item de lista que começa com falante ganha barra.

Testes com os 10 roteiros de 14/12 como casos (comparar com a saída atual do Python).

## 9. Acesso por link pessoal

- Token de 32 bytes, guardado só o hash. O link troca o token por sessão em cookie (`HttpOnly`, `SameSite=Lax`,
  `Secure`), 90 dias renovados a cada uso; bots de prévia não ganham sessão (como no patrocinador).
- Escopo: só o projeto do link e só as rotas do módulo. Nenhuma outra página do Studio.
- Limites: 300 leituras e 60 escritas por 10 minutos por link; CSP estrita; `noindex`.
- Revogar derruba as sessões. Tudo que a pessoa faz fica no histórico com o nome do link.
- Abre no domínio público do projeto quando houver (`public_host`), senão no do Studio.
- O que cada papel pode: revisor = ler, editar texto, comentar, aprovar, pedir ajuste, teleprompter;
  leitor = ler e teleprompter. Marcar gravado é só da equipe.
- **Avisos à equipe**: aprovação, pedido de ajuste e comentário feitos por link geram notificação (tipo `aprovacao` que
  já existe) para os membros do projeto com `pautas.write`. Edição salva não avisa; aparece no histórico.

## 10. Permissões da equipe

Reaproveitar `pautas.read` (ver), `pautas.write` (escrever, montar gravação, links). Aprovar pela equipe usa
`pautas.write`. Gerir links pessoais: nova permissão `roteiros.links` (superadmin e gestão). Rotas novas entram em
`scope.ITEMS`; lista usa `scope.where`, detalhe usa `scope.assert`, todo INSERT com `project_id`.

## 11. Importar o que já existe

Script único `src/scripts/importRoteiros.js` que lê `Projeto 100/roteiros/2026-12-14/*.md` (mesma lógica de
`Studio/roteiros/_gerar.py`) e cria, no projeto Projeto 100: episódio (se não existir pelo número), pauta roteiro
em `aprovacao`, metadados de produção, Shorts, e a sessão de 14/12 com a ordem. Roda com `--dry-run` primeiro.

## 12. Estados obrigatórios

Vazio (sem roteiros: "Nenhum roteiro ainda" + "Novo roteiro" para a equipe; para revisor: "Nada para revisar
agora"), carregando (esqueleto), erro ao salvar (mensagem e rascunho mantido), sem conexão no teleprompter (continua
com o texto já carregado), link revogado ou vencido (página explicando e pedindo novo link à equipe), item de outro
projeto (404), texto longo, só teclado, leitor de tela, movimento reduzido, fonte a 200%.

## 13. Testes

- Renderização: os 10 roteiros; etiquetas, aspas, números, pontos.
- Estados: cada transição e a regra "editou depois de aprovado volta para revisar".
- Link pessoal: criar, entrar, cookie, revogar derruba sessão, escopo (outro projeto 404, rota fora do módulo 404),
  limites, papel leitor não escreve.
- Conflito de edição: versão base diferente não sobrescreve.
- Escopo da equipe: lista e detalhe respeitam `scope`.
- Navegador: celular 375, tablet 768, PC 1280; claro e escuro; teleprompter rolando; gaveta.

## 14. Fases e versões

1. Dados e renderização (migrações, `roteiroRender`, importação em dry-run). Sem tela.
2. Telas da equipe: lista, roteiro, produção, Shorts, edição.
3. Teleprompter.
4. Links pessoais e telas para revisor e leitor.

Cada fase é uma versão *minor* nova, com número escolhido na hora do lançamento a partir do topo de `releases.js`
(nunca reaproveitar número que já apareceu, nem o 2.21.0 revertido). **Branch**: `roteiros`, criada do estado atual de
`sistema-pulso` (hoje `natal-homepage-emocional`, à frente da `main`); volta por merge local quando o dono aprovar.
Sem prazo para 14/12: a gravação de segunda usa o artefato atual.

Cada fase: entrada no topo de `src/releases.js`, `package.json` com a mesma versão, `memory.md` atualizado, testes
passando. Nada vai para produção sem autorização do dono.

## 15. Deixado para quem constrói

Nomes de rotas e arquivos, componente de folha (sheet) e gaveta, estratégia de cache do teleprompter.

**CSS (chamada minha):** o painel ainda roda no `app.css` antigo e o redesign não está no `sistema-pulso`. O módulo
tem layout próprio em tela cheia (lista, roteiro e teleprompter, sem a barra lateral do painel) e uma folha de estilo
só dele (`src/public/roteiros.css`), com os nomes de token do redesign e as cores neutras do protótipo. Fontes e
ícones do repositório; sem `style=` inline (CSP). Quando o redesign entrar no painel, trocar os valores pelos tokens
dele. Entrada no módulo: item "Roteiros" no menu do projeto.

## 16. Respostas do dono (2026-12-10) e chamadas registradas

- Prazo: **não** precisa funcionar em 14/12; aquela gravação usa o artefato atual.
- Shorts: **depende do Short** (corte do vídeo ou gravado à parte), por isso o campo `origem`.
- Check de gravado: **só a equipe**.
- Chamadas minhas (o dono pode mudar): aprovação vale com um revisor e a resposta mais recente vence; versões só na
  mudança de status; avisos à equipe em aprovação, ajuste e comentário; revisor vê Produção só para leitura; leitor
  não comenta; médico só vê roteiros a partir de "Para revisar"; CSS próprio do módulo até o redesign entrar.

## 17. Em aberto

Nada que bloqueie a construção.
