# Formato do vídeo, capa enviada à mão e regras por categoria — plano

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (execução nativa, pedida pelo dono: "pode desenvolver e implementar").

**Goal:** capa enviada à mão (corte e episódio), formato do vídeo detectado com capa no tamanho dele, e regras por categoria (formatos,
capas, redes já marcadas) com aviso de formato.

**Architecture:** um serviço novo (`src/services/videoFormats.js`) concentra formato, regras e escolhas; a geração de capas de corte ganha
o tamanho 16:9 com os modelos do YouTube; a capa enviada é uma capa com uma camada de foto (quadro enviado) que passa pelo mesmo motor;
a publicação escolhe a capa por rede.

**Tech Stack:** Node 22, Express, EJS, pg, @napi-rs/canvas; testes `node --test` em `pulso_claude_test`.

**Spec:** `docs/superpowers/specs/2026-12-01-formatos-e-capas-design.md`

## Global Constraints

- Sem regra configurada, nada muda (redes `['tiktok','youtube','instagram']`, capa em pé para vertical).
- Proporção: < 0,7 vertical; 0,7–1,2 quadrado; > 1,2 horizontal.
- Design system: nada verde em regra/configuração; dados em mono; janela para edição; sem `style=` inline; textos em pt-BR.
- Release 2.14.0 (`src/releases.js` + `package.json`), `memory.md`, README, design-system, assistantKnowledge.

## Review Focus

- Corte sem largura/altura (antigo): sem formato, sem aviso, comportamento de hoje — teste em `formatos-e-capas.test.js`.
- Imagem enviada pequena (< 400 px) ou que não abre: erro em português, nada criado — teste.
- Imagem fora da proporção: recortada no centro, capa no tamanho certo (1080×1920 / 1280×720) — teste.
- Categoria com regra de redes no "Publicar em massa": corte cuja categoria não tem nenhuma das redes escolhidas fica de fora com motivo — teste.
- Capas do episódio não podem ganhar as capas 16:9 dos cortes (consultas com `clip_id IS NULL`) — teste.

---

### Task 1: Banco e serviço `videoFormats`

**Files:** Create `src/db/migrations/110_formatos_e_capas.sql`, `src/services/videoFormats.js`; Modify `src/services/catalog.js`; Test `test/formatos-e-capas.test.js`.

**Produces:** `formatOf(w,h) -> 'vertical'|'quadrado'|'horizontal'|null`; `LABELS`; `SIZE_KIND = { vertical: 'reel_cover', horizontal: 'youtube_thumb' }`;
`rulesOf(type) -> { formats:[], sizes:[], networks:[] }` (síncrono, do cache do catalog); `sizesFor(clip) -> ['vertical'|'horizontal']`;
`accepts(clip) -> boolean`; `networksFor(clip) -> string[]`; `primaryKind(clip)`; `catalog.setRules(key, {formats, sizes, networks})`.

- [ ] Teste: `formatOf(1080,1920)='vertical'`, `(1080,1350)='quadrado'`, `(1920,1080)='horizontal'`, `(null,null)=null`; sem regra: `sizesFor` segue o
      formato, `networksFor` = padrão, `accepts` = true; com regra salva por `setRules`: os valores da regra.
- [ ] Implementar e rodar.

### Task 2: Capas 16:9 do corte

**Files:** Modify `src/services/coverPieces.js` (`wideOptions`, `clipText` e `adjustClip` aceitam modelos `youtube_thumb`), `src/services/clips.js`
(`buildCovers` por tamanho; escolhe `cover_id`/`cover_alt_id`), consultas de capa do episódio com `clip_id IS NULL`
(`production.js`, `siteData.js`, `routes/episodes.js`).

- [ ] Teste: corte 1920×1080 com textos gera capas `youtube_thumb` 1280×720 e `cover_id` aponta para uma delas; corte vertical continua com `reel_cover`.
- [ ] Implementar e rodar.

### Task 3: Enviar capa pronta

**Files:** Modify `src/services/coverStore.js` (`addCustomImage(..., { analyze })`, `uploadedCover(...)`), `src/routes/clips.js`, `src/routes/covers.js`,
views `content/clip.ejs`, `episodes/_capas.ejs`, `public/capa-enviar.js`.

- [ ] Teste: envio para corte (vertical e horizontal) cria capa escolhida no tamanho certo; imagem 300×300 recusada; envio no episódio cria `youtube_thumb` 1280×720.
- [ ] Implementar e rodar.

### Task 4: Regras na Gestão

**Files:** `src/routes/gestao*.js` (rota das categorias), `views/gestao/categorias.ejs`.

- [ ] Teste: `POST` das regras grava e a lista mostra a linha mono.
- [ ] Implementar e rodar.

### Task 5: Publicar

**Files:** `views/content/clip.ejs` (redes marcadas pela regra; aviso), `services/publishing.js` (`options.covers`, capa por rede), `services/outstand.js`,
`services/zernio.js` (`wide`), `services/bulkPublish.js` (redes por categoria).

- [ ] Teste: corte horizontal: Outstand sem `isShort`, com `thumbnailUrl`, Facebook sem Reel; em massa, corte sem rede em comum fica de fora.
- [ ] Implementar, rodar a suíte inteira, release 2.14.0, docs, commit.
