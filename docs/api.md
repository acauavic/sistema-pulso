# API do painel (para assistentes e integrações)

Toda tela do painel é a API: mesma rota, mesmos campos, mesmas permissões. Com `Authorization: Bearer hss_…`
a resposta vem em JSON. A chave **age como o dono dela**: apaga, publica e envia de verdade. Antes de ação
irreversível ou que chega a gente de fora (publicar, enviar e-mail ou convite, apagar), confirme com o dono.

## Criar a chave (uma vez)

1. No painel: **Gestão > Sistema > Chaves de API > Nova chave** (só Superadmin). Escolha nome, validade, projetos e o
   que ela pode: só ler, só o que marcar, ou tudo.
2. A chave aparece uma vez. Cole em `.env.api.local` na raiz do repositório (fora do git):
   `HSS_API_URL=https://sistema.podcastpulso.com` e `HSS_API_KEY=hss_…`.
3. Conferir: `npm run studio -- GET /api/studio/eu`.

Revogar e ver o que cada chave fez: mesma tela. Cada chamada fica 90 dias (inclusive as recusadas); as ações ficam na
Auditoria com o nome da chave. Só na tela, nunca por chave: senha do dono, criar ou
revogar chaves, criar ou mudar usuários e funções. Chave com permissões
escolhidas só alcança rotas que conferem permissão: busca, avisos pessoais, assistente, anexos soltos e lixeira pedem chave de
"tudo".

## Usar

```bash
npm run studio -- routes convidados                         # que rotas existem
npm run studio -- GET /convidados                           # dados que a tela usa (view + data)
npm run studio -- GET /convidados/12 --html                 # a tela em HTML: formulários, campos e opções
npm run studio -- POST /convidados name="Ana" email=ana@x.com --project pulso
npm run studio -- POST /anexos --file ./foto.png            # rota de envio: o arquivo é o corpo
npm run studio -- GET "/baixar.zip?..." --out arquivos.zip
```

- **Descobrir os campos** de um envio: abra a tela com `--html` e leia o `<form action method>`, ou leia a rota em
  `src/routes/`. Os envios são formulário (`campo=valor`; repita o campo para lista). `_csrf` não é preciso.
- **Resposta de um envio:** `{ ok, type, message, location }`. `message` é o aviso que a pessoa veria; erro de
  validação vem com `ok: false`. Confira sempre o `ok`, e leia `location` para achar o que foi criado.
  Redirecionamento sem aviso (id que não existe, ação que não mudou nada) também vem `ok: true`: confirme lendo de novo.
- **Projeto:** sem `--project`, vale "Todos os projetos" (ao criar, mande `project_id`). Não mexe no menu do dono.
- **Envio em partes** (vídeos, material): os mesmos passos do navegador: a rota que abre o envio, `PUT …/parte/:n`
  com `--file` e a rota que conclui. Veja o JS correspondente em `src/public/`.
- **Endereço assinado** (`location` de arquivo): baixe direto, sem a chave.
