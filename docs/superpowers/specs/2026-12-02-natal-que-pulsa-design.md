# Natal que Pulsa — página da campanha e painel (podcastpulso.com/natal)

Data: 2026-12-02 · Pedido do dono · Design de referência: canvas "Natal que Pulsa — Site da campanha"
(https://claude.ai/artifact/TonYdj2tju7EpNLqTqCSjC: `Main` = página, `Cartinha` = fluxo da cartinha, `Pix` = fluxo do PIX).

## Por que e para quem

Campanha beneficente do Pulso Podcast para o **CEPAC Barueri**, de 01 a 15/12/2026. A pessoa chega pelo Instagram (celular),
escolhe adotar uma cartinha (o caminho principal) ou doar um valor livre, e faz o PIX **direto na conta do CEPAC**
(CNPJ 65.698.052/0001-29). O Pulso é só o canal: o site não recebe dinheiro e não sabe sozinho que o PIX entrou. A equipe
confere o extrato com o CEPAC e confirma no painel; a confirmação fecha a cartinha e põe o nome na linha de batimento.

Urgência: a campanha já começou (hoje é 02/12). Entra no ar o quanto antes; o que falta de conteúdo (links dos ingressos,
número da produtora, endereço do encontro, logos) fica editável no painel.

## Metas

- `podcastpulso.com/natal`: a página do design, no celular primeiro, com os dois fluxos funcionando de verdade.
- Cartinha sorteada no servidor e reservada por 30 min; "Pegar outra" libera a atual e sorteia outra; acabou tudo → o botão
  vira "Todas as cartinhas foram adotadas" e leva ao PIX livre.
- PIX copia e cola e QR Code gerados no próprio sistema, com o valor da cartinha ou o escolhido, e um identificador da doação
  no código (ex.: `NATAL0042`) para a equipe achar no extrato.
- Painel da campanha: cartinhas (uma a uma e em lote), doações (confirmar, cancelar, avisar no WhatsApp), linha de batimento
  (nomes das doações confirmadas + nomes à mão), apoiadoras (logo, link, ordem) e os textos que faltam.
- E-mail automático ao doador quando a doação é confirmada.

## Fora do escopo (não fazer)

- Integração com banco ou conferência automática do PIX (opção A do briefing: confirmação manual).
- Lançar as doações no Financeiro do Pulso (o dinheiro não é do Pulso).
- Mexer no repositório `site-pulso` além de, no máximo, um link para /natal (não é obrigatório).
- WhatsApp automático (fica o botão com a mensagem pronta no painel).

## Anti-metas (falharia mesmo funcionando)

- Mostrar valor, ranking ou ordem de quem doou mais na linha de batimento. Só o nome.
- Nome de criança real, ou qualquer dado que identifique uma criança do CEPAC. O primeiro nome é inventado pelo sistema.
- Duas pessoas com a mesma cartinha ao mesmo tempo (o sorteio e a reserva são atômicos no banco).
- PIX com valor ou chave errados (o código passa por teste com CRC conferido e um exemplo conhecido).

## Como (decidido)

**A página mora dentro do sistema** (escolha do dono). O Caddy, no bloco do `podcastpulso.com` (`{$SITE_DOMINIO}`), manda
`/natal` e `/natal/*` para o serviço `web` (o mesmo `reverse_proxy` do painel); o resto do site estático continua igual. A
CSP fixa do site estático passa a valer só fora de `/natal`; a página da campanha manda a CSP dela (`'self'`, YouTube
`youtube-nocookie.com` no `frame-src`, Turnstile se ligado). Os arquivos da página (CSS, JS, fontes, logos) vêm de
`/natal/...` para passar pelo mesmo proxy. No `hostContext`, `/natal` entra em `PUBLIC`.

### Dados (migração 111)

- `natal_cartinhas`: `id`, `numero` (sequencial, mostrado `CARTINHA•012`), `genero` (`menino`|`menina`), `faixa_etaria`
  (texto livre: "6 a 8 anos"), `presente`, `valor` (centavos), `nome` (primeiro nome inventado, pelo gênero, escolhido de uma
  lista fixa no código e editável), `status` (`disponivel` → `reservada` → `aguardando` → `doada`), `reservada_ate`,
  `reserva_token` (o navegador que reservou), `doacao_id`, `created_at`, `updated_at`.
- `natal_doacoes`: `id`, `tipo` (`cartinha`|`pix`), `cartinha_id`, `valor` (centavos), `nome`, `whatsapp`, `email`,
  `aparecer_na_linha`, `aceite_lgpd_em`, `status` (`pendente` → `confirmada`; ou `cancelada`), `pix_txid`, `informou_pix_em`
  ("Já fiz o PIX"), `confirmada_em`, `confirmada_por`, `email_enviado_em`, `criado_em`, `ip`/`utm` (como os leads do site).
- `natal_linha_manual`: `id`, `nome`, `ordem`, `created_at` (nomes que a equipe sobe à mão).
- `natal_apoiadoras`: `id`, `nome`, `logo_key` (Backblaze, como as outras imagens), `link`, `ordem`, `ativa`.
- Textos e links em `app_settings` (`natal_*`): link do ingresso Estúdio e Social, endereço/local e programação do encontro,
  nome do favorecido e cidade do PIX. O WhatsApp da produtora reaproveita o de Gestão > WhatsApp dos convites (grupo
  `patrocinio`, que é quem fala com empresa), com a mensagem "Quero apoiar o Natal que Pulsa".

### Regras da cartinha

- **Sorteio**: `UPDATE … WHERE id = (SELECT id FROM natal_cartinhas WHERE status = 'disponivel' OR (status = 'reservada' AND
  reservada_ate < now()) ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING …` → `reservada`, 30 min, token novo.
- **Pegar outra**: libera a do token atual e sorteia outra que não seja ela (se só sobrou ela, volta a mesma).
- **Formulário enviado** (vai para o PIX): cria a doação `pendente` e renova a reserva por mais 30 min a partir dali.
- **"Já fiz o PIX"**: cartinha vai para `aguardando` (sem prazo) e a doação guarda `informou_pix_em`.
- Doação pendente de quem não clicou em "Já fiz o PIX" continua no painel: a equipe pode confirmar mesmo assim (se a cartinha
  já tiver outra dona, o painel avisa e confirma como doação livre com o mesmo valor).
- **Confirmar** (painel): doação `confirmada`, cartinha `doada`, nome entra na linha (se pediu), e-mail de agradecimento.
- **Cancelar** (painel, com confirmação): doação `cancelada`, cartinha volta a `disponivel`.

### PIX (gerado no sistema, sem serviço de fora)

BR Code estático (padrão EMV do Banco Central): chave `65698052000129`, favorecido e cidade das configurações (padrão "CEPAC
BARUERI" / "BARUERI"), valor com duas casas, `txid` = `NATAL` + id da doação com 4 dígitos, CRC16-CCITT. QR Code em SVG pelo
pacote `qrcode` (npm, nova dependência). **Condição**: o CNPJ precisa estar cadastrado como chave PIX na conta do CEPAC.

### Página pública (o design, ajustado ao celular)

Seções na ordem do briefing: topo fixo (marca "natal que pulsa.", âncoras, botão), hero (dois botões e contador de dias até
15/12), linha de batimento (letreiro em loop com os nomes), como participar, para quem vai (CEPAC, vídeo do YouTube embutido
com capa que vira player no clique), o encontro de 15/12 (data, local, convidados, programação, ingressos Estúdio R$997 e
Social R$197 com os links, "o valor do ingresso é revertido para o CEPAC"), para empresas (entregáveis, 3 cotas, WhatsApp),
apoiadoras (grade de logos com a mesma altura, `object-fit: contain`), dúvidas (acordeão `<details>`), rodapé (Realização
HealthScale e Estúdio Black House, logo do CEPAC). Os fluxos (cartinha e PIX) abrem numa camada por cima da página (tela
cheia no celular), com os passos 01-02-03, a animação do envelope (aba abre, carta sobe), o QR e o copia e cola, e a tela de
obrigado com o nome na linha e "Passa o pulso no WhatsApp" (`wa.me` com o link da página). Sem JavaScript, os botões de doar
levam a `/natal/pix` e `/natal/cartinha` (páginas simples com o mesmo fluxo por formulário).

Visual: o do canvas (preto, bone, lime do Pulso, vermelho e dourado de Natal, Space Grotesk, Instrument Serif itálico, Inter,
JetBrains Mono e Caveat para a letra de criança). É página de fora do Pulso, então segue o manual de marca, com o acréscimo
de Natal que o design já trouxe. Fontes hospedadas no repositório (sem Google Fonts); falta só a Caveat (OFL, ~30 KB).
Animações param com `prefers-reduced-motion`. Sem emoji: "Todas as cartinhas foram adotadas" leva um ícone de árvore.

### Painel ("Natal que Pulsa", item do menu, permissão `natal.manage`: superadmin, gestão e produtora)

Abas `.seg.seg-tabs`: **Doações** (a principal: pendentes primeiro, com quem, valor em mono, cartinha, `txid`, se clicou em
"Já fiz o PIX"; **Confirmar** é o verde; "Avisar no WhatsApp" abre `wa.me` com a mensagem pronta; cancelar no menu da linha;
contagens e total confirmado em `.stat`), **Cartinhas** (lista com número, gênero, faixa, presente, valor, chip do estado;
"Nova cartinha" em janela; "Adicionar em lote" com uma por linha `faixa; menino|menina; presente; valor`; editar e excluir só
enquanto disponível), **Linha de batimento** (nomes confirmados + manuais, adicionar um ou vários de uma vez, tirar),
**Apoiadoras** (logo, nome, link, ordem, ativa) e **Página** (os textos e links que faltam, valor atual + Editar em janela,
e o link da página). Segue o design system do painel.

### Segurança e LGPD

Formulário com isca, validação campo a campo, limite por IP e Turnstile quando ligado (como os formulários do site). Aceite
de uso dos dados obrigatório, com a data guardada. Endpoints públicos só devolvem o necessário (nunca dados de outros
doadores). A linha pública mostra o nome como a pessoa escreveu no campo "Como quer aparecer na linha" (o formulário pede
isso); a equipe pode corrigir o nome no painel antes de confirmar.

## Abordagens consideradas

- **Dentro do sistema (escolhida)**: página, dados e painel num lugar só; resposta na hora (reserva, PIX, linha); uma
  publicação. Custa uma regra no Caddy e cuidado com a CSP do bloco do site.
- **No site estático + API do sistema**: segue o desenho atual do site, mas são dois repositórios e duas publicações, e a
  página dependeria de JavaScript para tudo que é vivo.
- **Supabase/Airtable**: sugerido no briefing como exemplo; descartado porque o sistema já tem banco, painel, e-mail,
  Turnstile e armazenamento de imagens.

## Respostas da revisão do construtor

- **Textos e layout**: vêm do canvas (cópia lida em 2026-12-02: `Main.dc.html`, `Cartinha.dc.html`, `Pix.dc.html`): hero,
  como participar, CEPAC, encontro (convidada Elainne Ourives — o Dr. Juan Lambert saiu em 2026-12-03, não vai participar —, programação), empresas (entregáveis e 3
  cotas), dúvidas e rodapé ficam fixos no template, como no design. Vídeo: `AsPbgbMiDzw`.
- **Projeto**: a campanha é do Pulso, mas o dinheiro não é de projeto nenhum. As tabelas `natal_*` não levam `project_id`;
  o item do menu aparece para quem tem `natal.manage` e participa do Pulso (id 1). `podcastpulso.com` não é `public_host`
  de projeto (o do Pulso é `sistema.podcastpulso.com`), então o `hostContext` o trata como endereço do painel; `/natal`
  entra em `PUBLIC` mesmo assim, para valer também no domínio do projeto. Só `/natal*` chega ao sistema por esse domínio.
- **Identificação do navegador**: cookie `natal_r` (HttpOnly, `SameSite=Lax`, `Path=/natal`, 2 h) com um token aleatório;
  o JavaScript usa `fetch` na mesma origem e os fluxos sem JavaScript usam o mesmo cookie.
- **POST**: tudo posta em `/natal/...` na mesma origem da página. As rotas públicas da campanha ficam fora do CSRF do painel
  (como `/api/site`), com conferência de `Origin` (podcastpulso.com, o domínio do painel e o do Pulso), isca e limite por IP.
- **Valor do PIX livre**: de R$ 10 a R$ 50.000.
- **Publicação do Caddy**: `docker compose up -d caddy` depois do `git pull` (o painel não reinicia); o `site-pulso` não
  tem rota `/natal` (conferido).
- **E-mail ao doador**: remetente e moldura do projeto Pulso (`mailer.layout({ brand: 'pulso' })`, manual de marca).

- **Presente padrão** (dono, 2026-12-02): "Kit de Material Escolar". O campo presente nasce preenchido com ele na cartinha
  nova, no lote e em **Gerar cartinhas** (janela: quantas por faixa etária e sexo, o presente e o valor; o sistema numera e
  inventa os nomes). Na página não existe "padrão": a cartinha mostra o presente como qualquer outra.

## Decisões do construtor (marcadas para o dono conferir)

- Letra de criança: sem a Caveat (baixar arquivo pede autorização, que não veio), a letra da cartinha sai em Instrument
  Serif itálico, já hospedada. Trocar pela Caveat depois é só um arquivo e uma linha de CSS.

- E-mail "recebemos sua doação" sai na **confirmação**, não no "Já fiz o PIX".
- WhatsApp da produtora para empresas = número de patrocínio de Gestão > WhatsApp dos convites.
- Lista de primeiros nomes inventados fica no código (comuns no Brasil, ~40 por gênero).
- Atualização da linha de batimento na página: a cada 60 s por `fetch` (sem tempo real).
- Depois de 15/12 a página continua no ar com os botões de doar ativos (o dono desliga em Página quando quiser:
  interruptor "Campanha aberta").
