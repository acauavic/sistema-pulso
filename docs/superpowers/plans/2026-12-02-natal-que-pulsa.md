# Natal que Pulsa — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** página pública `podcastpulso.com/natal` com os fluxos cartinha e PIX (QR + copia e cola gerados no sistema) e o painel "Natal que Pulsa" para a equipe.

**Architecture:** tudo no sistema (Express + EJS + Postgres). Serviço `natal.js` com as regras (sorteio atômico, doações, linha, apoiadoras), `pix.js` com o BR Code, rotas públicas `routes/natal.js` montadas antes da sessão (sem CSRF, `originCheck` de mesmo host já vale) e painel `routes/natalAdmin.js`. O Caddy manda `podcastpulso.com/natal*` para o `web`.

**Tech Stack:** Node 22, Express, EJS, `pg`, `node:test`; nova dependência `qrcode` (SVG no servidor).

**Spec:** `docs/superpowers/specs/2026-12-02-natal-que-pulsa-design.md` · Design: cópia do canvas em `scratchpad/artifact-files/.../project/{Main,Cartinha,Pix}.dc.html` (textos e layout).

## Global Constraints

- Chave PIX `65698052000129`; favorecido padrão `CEPAC BARUERI`, cidade `BARUERI`; `txid` = `NATAL` + id com 4 dígitos (`NATAL0042`).
- Reserva da cartinha: 30 min; renovada por 30 min ao enviar o formulário; `aguardando` não vence.
- PIX livre: R$ 10 a R$ 50.000; atalhos 50, 100, 200, 500.
- Presente padrão "Kit de Material Escolar" (nunca rotulado "padrão" na página).
- Linha de batimento: só o nome; sem valor, sem ordem por valor.
- Página: sem Google Fonts/CDN (fontes de `src/public/fonts`), sem `style=` inline, sem emoji, `prefers-reduced-motion` respeitado; CSP própria (`'self'`, `frame-src https://www.youtube-nocookie.com`, Turnstile quando ligado).
- Painel: design system do painel, permissão `natal.manage` (superadmin, gestao, produtora).
- Textos em pt-BR no tom do manual; mensagens do glossário (Salvar, Tirar, "Tente de novo").
- Testes em `TEST_DATABASE_URL=…/pulso_claude_test`.

## Review Focus

- Duas abas sorteando ao mesmo tempo com uma cartinha sobrando: só uma leva (teste de concorrência no Task 2).
- Doação pendente cuja cartinha venceu e foi pega por outra pessoa, depois confirmada: vira doação livre com o mesmo valor, sem roubar a cartinha (Task 2).
- Valor "outro" com vírgula, ponto de milhar ou lixo ("1.250,50", "abc", "5"): aceita o válido, recusa com frase o resto (Task 3).
- Nome com acento e longo no PIX ("Associação Beneficente São José de Barueri"): payload sem acento, cortado no limite, CRC válido (Task 1).
- Cookie ausente (outro navegador) chamando "outra" ou "Já fiz o PIX" de uma doação alheia: recusado sem mexer em nada (Task 3).

---

### Task 1: PIX (BR Code + QR)

**Files:** Create `src/services/pix.js`, `test/natal-pix.test.js`; Modify `package.json` (dependência `qrcode`).

**Interfaces — Produces:**
- `crc16(str: string) -> string` (4 hex maiúsculos, CRC16-CCITT-FALSE, poly 0x1021, init 0xFFFF).
- `payload({ key, name, city, amountCents, txid }) -> string` (campos 00=01, 26 {00=br.gov.bcb.pix, 01=key}, 52=0000, 53=986, 54=valor "120.00", 58=BR, 59=nome ASCII maiúsculo ≤25, 60=cidade ASCII maiúscula ≤15, 62 {05=txid só [A-Za-z0-9] ≤25, vazio→`***`}, 63=CRC).
- `qrSvg(text) -> Promise<string>` (pacote `qrcode`, `toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })`).

- [ ] Teste `crc16('123456789') === '29B1'`.
- [ ] Teste do payload: `payload({ key:'65698052000129', name:'CEPAC Barueri', city:'Barueri', amountCents:12000, txid:'NATAL0042' })` contém `0014br.gov.bcb.pix011465698052000129`, `5406120.00`, `5913CEPAC BARUERI`, `6007BARUERI`, `62130509NATAL0042`, termina com `6304` + `crc16(tudo até 6304)`.
- [ ] Teste: nome "Associação Beneficente São José de Barueri" → campo 59 sem acento, 25 caracteres; txid "natal-42!" → só alfanumérico.
- [ ] Teste: `qrSvg(p)` começa com `<svg`.
- [ ] Rodar (falha), `npm install qrcode`, implementar, rodar (passa), commit.

### Task 2: Banco e regras (`natal.js`)

**Files:** Create `src/db/migrations/111_natal.sql`, `src/services/natal.js`, `test/natal-regras.test.js`.

**Migração 111:** tabelas do spec (`natal_cartinhas`, `natal_doacoes` com `token text UNIQUE` aleatório e `nome_linha`, `natal_linha_manual`, `natal_apoiadoras`), checks dos estados, índice em `natal_cartinhas(status)`.

**Interfaces — Produces** (valores em centavos; `now` injetável só onde o teste precisa):
- `NOMES = { menino: [...~40], menina: [...~40] }`, `PRESENTE_PADRAO = 'Kit de Material Escolar'`.
- `createCartinha({ genero, faixa, presente, valorCents, nome? }) -> row` (número = max+1; nome sorteado se vazio).
- `parseLote(text) -> { items, errors: [{ linha, motivo }] }` (uma por linha `faixa; menino|menina; presente; valor`; presente vazio = padrão).
- `generate({ grupos: [{ faixa, genero, qtd }], presente, valorCents }) -> number`.
- `draw(token, { exceptId } = {}) -> cartinha | null` (o `UPDATE … FOR UPDATE SKIP LOCKED` do spec; vencida conta como livre).
- `another(token) -> cartinha | null` (libera a do token, sorteia excluindo-a; só sobrou ela → a mesma).
- `availableCount() -> number`.
- `createDonation({ tipo, token, valorCents?, nome, whatsapp, email, aparecer, ip, utm }) -> doacao` (cartinha: exige a reservada pelo token, valor = da cartinha, renova a reserva; pix: valida 1000..5000000; grava `pix_txid`).
- `informPaid(donationToken, cookieToken) -> doacao | null` (cartinha → `aguardando`).
- `confirm(id, userId) -> { doacao, virouLivre: bool }`; `cancel(id) -> doacao`.
- `lineNames() -> string[]` (confirmadas com `aparecer_na_linha` + manuais, ordem de entrada).
- `apoiadoras({ ativas }) -> rows`; `saveApoiadora`, `removeApoiadora`, `moveApoiadora(id, dir)`.
- `settings() -> { aberta, ingressoEstudio, ingressoSocial, local, endereco, programacao, pixNome, pixCidade, logos: { cepac, healthscale, blackhouse } }`; `saveSettings(obj)` (em `app_settings`, chaves `natal_*`).
- `summary() -> { pendentes, aguardando, confirmadas, totalConfirmadoCents, disponiveis, doadas }`.

- [ ] Testes: lote com erro de linha; `generate` cria N com nomes do gênero e presente padrão; `draw` reserva 30 min; duas chamadas `Promise.all([draw(a), draw(b)])` com 1 livre → uma `null`; reserva vencida é sorteável; `another` troca; doação de cartinha sem reserva do token recusa; `informPaid` com token alheio → `null`; `confirm` fecha cartinha e põe o nome na linha; `confirm` com cartinha já de outra → `virouLivre`; `cancel` devolve a cartinha; PIX livre fora da faixa recusa; `lineNames` não traz valor.
- [ ] Rodar (falha), implementar, rodar (passa), commit.

### Task 3: Página pública e Caddy

**Files:** Create `src/routes/natal.js`, `src/views/natal/page.ejs` (+ parciais `_fluxo-cartinha.ejs`, `_fluxo-pix.ejs`, `_form.ejs`, `_pix.ejs`, `_obrigado.ejs`), `src/views/natal/passo.ejs` (sem JavaScript), `src/public/natal/natal.css`, `src/public/natal/natal.js`, `src/public/natal/icones/` (svg do batimento e árvore), `test/natal-pagina.test.js`. Modify `src/app.js` (montar antes de `attachSession`), `src/services/hostContext.js` (`/^\/natal(\/|$)/` em `PUBLIC`), `deploy/Caddyfile`.

**Rotas** (cookie `natal_r`, HttpOnly, Lax, `Path=/natal`, 2 h; isca `site`; limite por IP; Turnstile no envio do formulário quando ligado):
- `GET /natal` (página; nomes da linha, apoiadoras, contagem de cartinhas, dias até 15/12 em Brasília, settings).
- `GET /natal/a/*` → `express.static(src/public)` com cache (fontes, css, js da página pelo proxy).
- `GET /natal/linha.json` → `{ nomes }`. `GET /natal/logo/:slot` e `/natal/apoiadora/:id/logo` (webImage).
- `POST /natal/cartinha/pegar` e `/natal/cartinha/outra` → JSON `{ ok, cartinha: { numero:'012', genero, nome, faixa, presente, valor:'120' } }` ou `{ ok:false, esgotou:true }`.
- `POST /natal/doacao` → JSON `{ ok, token, valor, txid, copiaECola, qrSvg }` ou `{ ok:false, field, error }`; sem JavaScript → 303 para `/natal/doacao/:token`.
- `GET /natal/doacao/:token` (passo do PIX sem JavaScript; só com o cookie certo). `POST /natal/doacao/:token/feito` → `{ ok, nome }` / 303 obrigado.
- `GET /natal/cartinha` e `/natal/pix` (fluxos sem JavaScript, mesmo layout).
- Campanha fechada (`aberta=false`): botões de doar viram aviso; POSTs respondem `{ ok:false, error:'A campanha está encerrada.' }`.

**Caddyfile**, no bloco `{$SITE_DOMINIO}`: `handle /natal*` com o mesmo `reverse_proxy` dinâmico do painel e `header_up X-Forwarded-For {client_ip}`; o `header` com a CSP do site estático passa para dentro de um `handle` do resto (o site continua igual).

**Front** (`natal.js`, sem bibliotecas): camada do fluxo (`<dialog>` em tela cheia no celular), passos 01-02-03, envelope (classes do canvas: `flap-open`, `letter-up`, `card-in`, `floaty`), copiar (Clipboard API com seleção como reserva), linha em loop (CSS `@keyframes` duplicando a lista; JS atualiza a cada 60 s), contador de dias, acordeão por `<details>`, vídeo do YouTube que vira `iframe` no clique, "Passa o pulso" `https://wa.me/?text=` + "Eu fiz um Natal pulsar. Faz o seu também: https://podcastpulso.com/natal".

- [ ] Testes: `GET /natal` 200 com CSP sem `unsafe-inline`, nomes confirmados na página e sem valor; `pegar` devolve cartinha e cookie; esgotado → `esgotou` e a página mostra "Todas as cartinhas foram adotadas" levando ao PIX; `POST /natal/doacao` tipo pix com "1.250,50" → valor 125050 e `copiaECola` com `54071250.50`; com "5" → `field:'valor'`; sem aceite LGPD → `field:'lgpd'`; `feito` com outro cookie → 404; Origin de outro site → 403; isca preenchida → recusa silenciosa; campanha fechada recusa.
- [ ] Rodar (falha), implementar, rodar (passa), commit.

### Task 4: Painel "Natal que Pulsa" e e-mail

**Files:** Create `src/routes/natalAdmin.js`, `src/views/natal/admin.ejs` (+ `_doacoes.ejs`, `_cartinhas.ejs`, `_linha.ejs`, `_apoiadoras.ejs`, `_pagina.ejs`), `src/public/natal-admin.js` (envio de imagem como o da plateia), `test/natal-painel.test.js`. Modify `src/permissions.js` (`'natal.manage': ['superadmin','gestao','produtora']`, área `{ key:'natal', label:'Natal que Pulsa', read:[], edit:[], manage:['natal.manage'] }`, rótulo "Cuidar da campanha de Natal"), `src/views/partials/head.ejs` (item `/natal/painel`, ícone `gift`, grupo Operação, só com `can('natal.manage')`), `src/services/mailer.js` (`sendNatalThanks({ to, nome, tipo, cartinha })`, moldura `brand: 'pulso'`), `src/app.js`, `src/public/app.css` (só classes que faltarem).

**Rotas** (`requirePerm('natal.manage')`, abas por `?aba=doacoes|cartinhas|linha|apoiadoras|pagina`):
- `POST /natal/painel/doacoes/:id/confirmar` (flash "Doação de Maria confirmada. O nome entrou na linha." / com `virouLivre`, o aviso; e-mail se houver), `/cancelar`, `/nome` (corrigir nome da linha).
- Link "Avisar no WhatsApp": `fmt.waLink(whatsapp)` + texto "Oi, {primeiro nome}! Aqui é do Pulso Podcast. Confirmamos sua doação de R$ X para o CEPAC Barueri no Natal que Pulsa. Obrigado por fazer um Natal pulsar."
- `POST /natal/painel/cartinhas` (nova), `/lote`, `/gerar`, `/:id` (editar, só disponível), `/:id/excluir` (só disponível, confirmação), `/:id/liberar` (reservada/aguardando → disponível, confirmação).
- `POST /natal/painel/linha` (um ou vários, um por linha), `/linha/:id/tirar`.
- `POST /natal/painel/apoiadoras` (nome, link), `/:id`, `/:id/logo` (raw, 5 MB, PNG/JPEG/WebP/SVG não), `/:id/mover`, `/:id/tirar`.
- `POST /natal/painel/pagina` (textos e links), `/pagina/logo/:slot` (cepac, healthscale, blackhouse).

- [ ] Testes: editor sem permissão → 403; produtora confirma → cartinha doada, nome na linha, e-mail em `h.mailer` dry-run; cancelar devolve; lote com 2 linhas boas e 1 ruim → cria 2 e mostra a linha ruim; gerar 3 meninos 6–8 → 3 com presente padrão; nome manual aparece em `/natal/linha.json`; apoiadora sem logo não aparece na página, com logo aparece; salvar links dos ingressos aparece na página.
- [ ] Rodar (falha), implementar, rodar (passa), commit.

### Task 5: Release, documentação e suíte inteira

**Files:** Modify `src/releases.js` (entrada **2.15.0** no topo, "Natal que Pulsa"), `package.json` (`version` 2.15.0), `README.md` (seção "Natal que Pulsa"), `memory.md` (Estado Atual + Últimas Decisões: página no sistema via Caddy, PIX estático, cores e Instrument Serif no lugar da Caveat), `docs/design-system.md` (linha do painel Natal e da página pública).

- [ ] `TEST_DATABASE_URL=postgresql://pulso:pulso_dev@localhost:5432/pulso_claude_test npm test` → tudo verde.
- [ ] Commit.

### Task 6: Percorrer no navegador

- [ ] `npm run dev` pelo preview, cadastrar 5 cartinhas pelo "Gerar", percorrer cartinha e PIX em 1280 e 375 px (envelope, outra, formulário, QR legível, copiar, obrigado), confirmar no painel e ver o nome na linha; conferir console sem erro de CSP.
