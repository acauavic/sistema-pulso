# CLAUDE.md

**Health Scale Studio**: painel da equipe da Health Scale (antes "Pulso Gestão"). Hoje gerencia o **Podcast Pulso** (usuários e perfis, CRM de convidados, convites, produção, social, financeiro) e está virando multiprojetos (`docs/superpowers/specs/2026-11-20-multiprojetos-design.md`). Node 22 + Express + EJS + `pg`.
Doc pra humano: `README.md`. Memória pra IA (estado + decisões): `memory.md`.

@AGENTS.md
@docs/design-system.md
@docs/manual-de-marca.md

## Regras deste projeto

- **Design e marca são lei, e são duas identidades.** O painel (o que a equipe vê) é Health Scale Studio e segue `docs/design-system.md`
  (tokens, componentes, checklist). O que sai para fora pelo projeto Pulso (convite, portal, media kit, plateia, capas, e-mails ao convidado e ao
  patrocinador) segue `docs/manual-de-marca.md` (logo, cores, tipografia, tom de voz) e não usa os tokens do painel. Originais do designer em `docs/referencias/`. Em dúvida, o design system vence;
  se algo precisar divergir, avise o usuário antes e registre a decisão no `memory.md`.
- **Experiência primeiro ("o copo fica na cozinha").** Antes de criar ou mexer em tela, descreva a jornada (quem, quando, próximo passo) e, depois de pronta, **percorra no navegador** (desktop e celular). Mostre só o que a pessoa precisa agora: edição eventual vira botão + janela, listas mostram resumo, muito conteúdo vira abas, campo só aparece quando faz sentido. Detalhes e checklist em `docs/design-system.md` ("Experiência e jornada").
- **Tokens, não cores soltas.** Estilo só em `src/public/app.css` usando as variáveis (`--bg`, `--surface`, `--action`…). Sem hex solto em view nova,
  sem `style=` inline (a CSP do painel é `'self'`), sem CDN/Google Fonts (fontes e ícones Lucide ficam no repo).
- **Verde é ação (um por área), texto normal em tudo (mono só para código, nada de caixa alta), lilás é externo, serifa só para "voz".** No painel não existe mais lime nem o wordmark "pulso."; página pública nunca usa o ícone do painel (`/static/brand/pulso/…`). Sem emoji na interface; ícones via `icon('nome')`.
- **Idioma e tom**: tudo em português do Brasil, direto, sem "!!!", sem urgência falsa (ver "Evitamos" no manual).
- **Projetos**: cadastro é da casa, trabalho e dinheiro são sempre de um projeto. Lista de convidados, patrocinadores, episódios, cortes, pedidos ou tarefas usa `scope.where(req, where, params, 'apelido')` (`src/services/scope.js`); página de detalhe usa `scope.assert`; todo `INSERT` nessas tabelas informa `project_id` (item ligado a outro herda o projeto dele; item solto usa `scope.target`). Especificação: `docs/superpowers/specs/2026-11-20-multiprojetos-design.md`.
- **Vídeo, não só episódio**: `episodes.format` é `podcast` ou `video` (padrão do projeto) e a numeração é por projeto. Número na tela sempre por `videoNo(numero, projeto)`; nunca escreva `EP.` à mão em tela nova.
- **Toda funcionalidade sai com API** (`docs/api.md`, "Rota nova"): rota com `requirePerm` (ou classificada em `services/apiAccess.js`), pergunta feita à pessoa (`can(req.user, …)`, nunca `req.user.role`), comentário acima da rota e `npm run docs:api`. Toda chave alcança o que for novo.
- **Permissões** só em `src/permissions.js` (matriz provisória). **Segredos** nunca no repo (`.env.example` documenta as variáveis).
- **Releases**: o sistema tem versão (`package.json`, semver). A cada lançamento, acrescente a entrada **no topo** de `src/releases.js` (versão, data, título, itens novo/ajuste/correção) e suba o `version` do `package.json` para o mesmo número; o teste confere. Isso gera a página **Novidades** (`/novidades`) e o aviso "Sistema atualizado" que cada pessoa vê uma vez por versão. Correção pequena = patch (1.1.1), funcionalidade = minor (1.2.0), mudança grande = major.
- **Ao terminar uma feature ou mudar arquitetura**: atualizar `memory.md` ("Estado Atual" e "Últimas Decisões", mais recente no topo) e commitar junto.
- Se a mudança mexe no que o README descreve, atualize o `README.md` também.

## Comandos

- `npm run dev` (porta 3100) · `npm run migrate` · `npm run create-superadmin -- email "Nome"`.
- **Deploy (produção, https://sistema.podcastpulso.com)**: o SSH da VPS **só aceita chave** (senha desligada desde 2026-11-18, fail2ban ligado). Host e usuário ficam em `.env.vps.local` na raiz (arquivo local, fora do git); a chave é `~/.ssh/pulso_vps_root` neste Mac (emergência: console web da Contabo). Nunca copie segredos para o repositório, para o chat ou para o log. Para publicar: `set -a; . ./.env.vps.local; set +a; ssh -i ~/.ssh/pulso_vps_root -o IdentitiesOnly=yes "$VPS_USER@$VPS_HOST" 'cd /opt/pulso && git pull -q && cd deploy && docker compose up -d --build'` (o código precisa estar no GitHub antes).
- **Agir no painel** (ler ou fazer o que a pessoa faria na tela): `npm run studio -- GET /convidados` usa a chave de `.env.api.local`; guia em `docs/api.md`. Rota nova de tela já vale na API; rota nova com permissão precisa de `requirePerm`, senão chave limitada não chega nela.
- `npm test` precisa de Postgres e de `TEST_DATABASE_URL` apontando para um banco que **termine em `_test`** (a suíte recria o schema).
- Rodar localmente para ver a UI: `MAIL_DRY_RUN=true`, `YOURLS_*` vazios, `PODCAST_DATABASE_URL` de um banco de dev (ver README).

## Mapa rápido

- `src/views/` (EJS) + `src/views/partials/` (layout com barra lateral, `brand.ejs` = marca do painel, `signal.ejs` = o Sinal; `pulse-line.ejs` é só da plateia do Pulso) · `src/public/` (`app.css`, `app.js`, `theme.js`, `fonts/`).
- `src/utils/icons.js` (Lucide embutido) · `src/utils/format.js` (datas em Brasília, `shortDate`, `greeting`).
- `src/services/mailer.js` (e-mails na marca) · `src/templates/convite-pulso.html` (convite público do convidado, sandbox, tem identidade própria).

<!-- BEGIN AWS Agent Toolkit rules -->
## AWS (Agent Toolkit)

Regras da AWS para o projeto da conta (perfil `pulso`, região `us-east-2`), gravadas pelo Agent Toolkit em 27/12/2026. Valem só para trabalho na AWS (hoje, o envio da newsletter pelo SES). Onde conflitarem com as regras acima, valem as do projeto.

## AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

### Context

#### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

#### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

#### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion
<!-- END AWS Agent Toolkit rules -->
