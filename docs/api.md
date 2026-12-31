# API do painel (para assistentes e integrações)

Toda tela do painel é a API: mesma rota, mesmos campos, mesmas permissões. Com `Authorization: Bearer hss_…`
a resposta vem em JSON. A chave **age como o dono dela**: apaga, publica e envia de verdade. Antes de ação
irreversível ou que chega a gente de fora (publicar, enviar e-mail ou convite, apagar), confirme com o dono.

Referência de todas as rotas (permissão, parâmetros e campos): [api-referencia.md](api-referencia.md).

## Para uma IA (sem o repositório)

Base: `https://studio.healthscale.com.br`. A chave vem da variável `HSS_API_KEY`; nunca a escreva na conversa nem em log.

```bash
curl -H "Authorization: Bearer $HSS_API_KEY" https://studio.healthscale.com.br/api/studio/eu       # quem sou e projetos
curl -H "Authorization: Bearer $HSS_API_KEY" https://studio.healthscale.com.br/api/studio/rotas    # rotas
curl -H "Authorization: Bearer $HSS_API_KEY" https://studio.healthscale.com.br/api/docs/referencia.md
curl -H "Authorization: Bearer $HSS_API_KEY" https://studio.healthscale.com.br/convidados          # ler (JSON)
curl -H "Authorization: Bearer $HSS_API_KEY" -H "Accept: text/html" https://studio.healthscale.com.br/convidados/12   # formulários e campos
curl -H "Authorization: Bearer $HSS_API_KEY" --data-urlencode "title=Ligar" https://studio.healthscale.com.br/tarefas  # agir
```

Onde o guia usa `npm run studio`, faça o mesmo pedido em HTTP.

## Criar a chave (uma vez)

1. No painel: **Meu perfil > Chaves de API > Nova chave** (qualquer pessoa; a chave faz só o que ela já pode). Escolha nome, validade (7, 30, 90 ou
   365 dias, ou sem validade), projetos e o que ela pode: tudo, só ler, ou desmarcar o que não pode.
2. A chave aparece uma vez. Cole em `.env.api.local` na raiz do repositório (fora do git):
   `HSS_API_URL=https://studio.healthscale.com.br` e `HSS_API_KEY=hss_…`.
3. Conferir: `npm run studio -- GET /api/studio/eu`.

Revogar e ver o que cada chave fez: mesma tela.

## Usar

```bash
npm run studio -- routes convidados                         # que rotas existem
npm run studio -- GET /convidados                           # dados que a tela usa (view + data)
npm run studio -- GET /convidados/12 --html                 # a tela em HTML: formulários, campos e opções
npm run studio -- POST /convidados name="Ana" email=ana@x.com --project pulso
npm run studio -- POST /anexos --file ./nota.pdf            # rota de envio: o arquivo é o corpo
npm run studio -- upload /episodios/12/arquivos/iniciar ./bruto.mp4 kind=bruto_video   # envio em partes
npm run studio -- GET "/baixar.zip?itens=c12,c13" --out arquivos.zip
```

Sem o script: qualquer cliente HTTP com `Authorization: Bearer hss_…`, corpo em
`application/x-www-form-urlencoded` (ou o arquivo cru nas rotas de envio), sem cookie e sem `_csrf`. Cabeçalhos:
`X-Project` (slug ou id; sem ele, todos os projetos da chave) e `Accept: text/html` para receber a tela em HTML.

- **Descobrir os campos:** a referência, ou a tela com `--html` (leia o `<form action method>`). Repita o campo para
  mandar uma lista.
- **Projeto:** ao criar algo em "todos os projetos", mande `project_id`. A escolha não mexe no menu do dono.
- **Envio em partes** (vídeos, material, cortes): `studio upload <rota …/iniciar> <arquivo>` faz os três passos.
- **Baixar arquivo:** `--out` segue o endereço assinado (sem a chave).

> **Editar é mandar o formulário inteiro.** Vários envios de edição apagam o campo que não veio. Antes de editar, leia a
> tela com `--html`, reenvie todos os campos com os valores atuais e troque só o que muda. Convidado, patrocinador e corte
> recusam (422) o envio incompleto e dizem o que falta.

## Exemplos

```bash
npm run studio -- POST /convidados name="Ana Souza" instagram=@anasouza profile=medico --project pulso
npm run studio -- GET /convidados q=ana                      # achar o id
npm run studio -- GET /tarefas escopo=todas
npm run studio -- POST /tarefas title="Mandar o convite" due_on=2027-01-15 --project pulso
npm run studio -- GET /conteudo vista=cortes
npm run studio -- GET /cortes/34 --html                      # antes de publicar: redes, título e legenda da tela
```

Para qualquer outra ação: ache a rota em `api-referencia.md`, abra a tela com `--html`, mande os mesmos campos e
leia de novo para confirmar. Onde a referência não lista campos, o formulário da tela é a fonte.

## Respostas

- **Tela (GET):** `{ ok, view, flash, data }`. `data` é o que a tela recebe; campos com nome de segredo saem.
- **Envio:** `{ ok, type, message, location }`. `message` é o aviso que a pessoa veria; leia `location` para achar o que
  foi criado. Redirecionamento sem aviso (id que não existe, ação que não mudou nada) também vem `ok: true`: confirme
  lendo de novo.
- **Algumas rotas** respondem o JSON próprio do navegador (`{ ok, error }`) ou um arquivo.

| Status | Significa |
|---|---|
| 200 | feito (confira o `ok`) |
| 400 | pedido inválido, projeto que a chave não alcança |
| 401 | chave errada, revogada, vencida, ou dono desativado |
| 403 | sem permissão, chave só de leitura, ou ação que só existe na tela |
| 404 | não existe, ou é de outro projeto |
| 422 | a tela recusaria: `message` diz por quê |
| 429 | chave errada depois de 20 erradas em 15 minutos no mesmo endereço (a certa continua entrando) |

## O que a chave pode

Sempre o que **o dono pode agora**, menos o que foi desmarcado na chave.

- **Funções** (Gestão > Funções) ajustadas valem na hora para a chave, como valem para a pessoa.
- **Funcionalidade ou permissão nova** passa a valer para toda chave sem mexer nela (a chave guarda o que foi
  desmarcado, não o que foi marcado). Só leitura continua só lendo; chave limitada a projetos não ganha projeto novo.
- **Chave com alguma permissão desmarcada** fica fora das telas pessoais (início, avisos, assistente, lixeira,
  preferências), que não conferem permissão.
- **Só na tela, para qualquer chave:** senha do dono, criar ou revogar chaves, criar ou mudar usuários, funções e quem
  participa de cada projeto, ligar avisos num aparelho e criar ou revogar link pessoal de revisão.
- **Presa a projetos:** item de outro projeto responde 404, no endereço ou no corpo (`services/scope.js`). Campo novo
  que aponte para um item entra em `FIELDS`/`BULK` de lá.
- **Presa a projetos** também não lê avisos nem o assistente.
- **Links públicos** (convite, portal, aprovação, extrato, estúdio) funcionam sem login e continuam valendo depois da
  revogação. Chave só de leitura ou com permissão desmarcada não os recebe.
- Chave não sobrevive ao dono: usuário desativado ou com acesso vencido derruba as chaves dele.

## Rastro

Cada chamada de uma chave conhecida (até as recusadas) fica 90 dias: hora, método, caminho, status, duração e IP, sem
corpo nem parâmetros. As ações ficam na Auditoria com o nome da chave. Só o sha256 da chave é guardado.

## Como funciona

Não existe uma segunda API: são as rotas do painel.

1. `middleware.attachSession` vê o `Bearer hss_…` e chama `apiAccess.authenticate`, que monta `req.user` = o dono
   (com `keyDenied`). Sem sessão, não há CSRF.
2. `apiAccess.limitScoped` barra chave restrita em rota pessoal. `requirePerm` e o recorte de projeto são os de sempre.
3. `apiAccess.adapt` troca `res.render` e `res.redirect` por JSON.

Arquivos: `src/services/apiAccess.js` (acesso e respostas), `src/services/apiKeys.js` (criar, medir, revogar),
`src/scripts/studio.js` (cliente), `src/scripts/apiDocs.js` (referência), tabelas `api_keys` e `api_key_hits`.

## Rota nova (regra para toda funcionalidade)

Feita como as outras, a tela já é a API e toda chave já a alcança. O que precisa valer:

1. **Permissão na rota:** `requirePerm('area.acao')`. Permissão nova entra em `src/permissions.js` (`PERMISSIONS`,
   `AREAS`, `PERM_LABELS`) e em `services/assistantGuide.js`. Se a rota só confere por dentro, com
   `can(req.user, …)`, o grupo dela entra em `CHECKS_INSIDE` (`apiAccess.js`). Tela pessoal entra em `PERSONAL`; página
   sem login, em `PUBLIC`.
2. **Pergunte à pessoa, nunca ao texto:** `can(req.user, …)`, jamais `can(req.user.role, …)`, que ignora Funções e a
   chave.
3. **Resposta:** `res.render` com os dados em `locals` (é o que a API devolve), e envio com `req.flash` + `res.redirect`.
   Erro de formulário: `flash('error', …)` ou `error` nas opções do `render`. `res.send`/`sendFile` passam como estão.
4. **Entrada:** formulário ou arquivo cru, nada que só o navegador consiga montar.
5. **Segredo** nunca em campo de `locals` com nome que o filtro não reconheça (`SECRET_FIELD`, `apiAccess.js`).
6. **Comentário** em uma linha acima da rota (vira a descrição) e `npm run docs:api`.

`test/api-rotas.test.js` recusa rota sem regra, permissão perguntada ao texto e referência desatualizada.

## Auditoria

Gestão > Chaves de API > Auditoria mostra as chamadas de todas as chaves (90 dias), o que mudou e os alertas: chave revogada ou inexistente sendo tentada, endereço novo, muitas exclusões ou recusas e rajada de chamadas. Os limites ficam em `src/services/apiAudit.js`.
