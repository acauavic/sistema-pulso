# Formato do vídeo, capa enviada à mão e regras por categoria (v2.14.0)

Aprovado pelo dono em 01/12/2026.

## Por quê

- A IA às vezes não monta as capas (falha, sem crédito, texto que não cabe). A equipe faz a capa fora (Canva, Photoshop) e precisa pôr no lugar.
- Chegam cortes horizontais longos (formato YouTube). Hoje toda capa de corte sai em pé (1080×1920), o YouTube recebe todo corte como Short (sem
  capa) e o Facebook como Reel.
- Cada categoria de vídeo tem as suas redes: um corte horizontal longo vai para YouTube, TikTok e talvez Instagram, nunca para X ou Threads.

## Objetivos

1. **Capa enviada à mão** ("Enviar capa pronta") no corte (por tamanho) e no episódio (abas YouTube e Spotify). Imagem fora da proporção é
   recortada no centro, com aviso; dá para reposicionar no editor completo.
2. **Formato do vídeo detectado** pelo que o envio já grava (largura × altura): Vertical 9:16 (proporção < 0,7), Quadrado ou 4:5 (0,7–1,2),
   Horizontal 16:9 (> 1,2). Sem medidas: sem formato e sem aviso.
3. **Capa no tamanho do vídeo**: corte horizontal ganha capas 16:9 (os modelos do YouTube: YT-B tarja, YT-A painel, YT-F frase); vertical e
   quadrado, as 9:16 de sempre.
4. **Regras por categoria** (Gestão > Sistema > Categorias > Tipos de vídeo, botão "Regras", janela):
   - formatos aceitos (Vertical, Quadrado ou 4:5, Horizontal; nenhum marcado = todos);
   - capas que nascem (em pé 9:16, deitada 16:9; nenhuma marcada = segue o formato do vídeo);
   - redes já marcadas ao publicar (nenhuma marcada = o padrão de hoje: TikTok, YouTube, Instagram).
5. **Aviso** quando o formato não é aceito pela categoria: na página do corte (`.notice`) e na janela de publicar.
6. **Publicar**: as redes marcadas vêm da categoria (as outras continuam disponíveis); cada rede recebe a capa do tamanho dela.

## Não objetivos

- Converter vídeo de formato (recortar horizontal em vertical).
- Capas em lote para capas 16:9 (a página "Capas e textos" continua só com as capas em pé).
- Mexer nas capas de posts e carrosséis.

## Anti-objetivos

- Mudar o que acontece hoje para quem não configurar nada: sem regra, tudo segue igual (mesmas redes, mesma capa em pé para vertical).
- Corte horizontal sair como Short ou Reel.

## Abordagens consideradas

- **A. Capa enviada como "foto" de uma capa (escolhida).** A imagem vira um quadro enviado (o mesmo `addCustomImage`, sem a leitura da IA)
  e a capa é um desenho com uma camada de foto que ocupa tudo. Passa pelo mesmo motor, cabe nos limites (YouTube < 2 MB), abre no editor
  completo e funciona com publicação, miniaturas e lixeira sem caminho novo.
- B. Guardar o arquivo enviado direto como capa, sem desenho. Mais fiel ao arquivo, mas o editor, a conferência e as miniaturas
  precisariam de caminho próprio. Descartada.
- **Regras na tabela `video_types`** (colunas novas) — escolhida, porque a categoria já é de cada corte (`episode_clips.video_type`).
  Alternativa (regras por projeto) não atende "a depender da categoria".

## Desenho

- **Banco** (migração 110): `video_types.formats text[]`, `video_types.cover_sizes text[]`, `video_types.networks text[]` (NULL = sem regra);
  `episode_clips.cover_alt_id` (FK `episode_covers`, SET NULL). `cover_id` continua sendo a capa principal (a que aparece em toda parte):
  a do tamanho do vídeo, quando a categoria pede esse tamanho; `cover_alt_id` é a do outro tamanho. Capa 16:9 de corte é
  `kind = 'youtube_thumb'` com `clip_id`; as consultas das capas do episódio passam a filtrar `clip_id IS NULL`.
- **Serviço `videoFormats.js`**: `formatOf(w, h)`, `LABELS`, `rulesOf(videoType)` (com cache do `catalog`), `sizesFor(clip)`,
  `accepts(clip)`, `networksFor(clip)`, `kindOfSize`, `slotFor(clip, kind)`.
- **Geração** (`clips.buildCovers`): para cada tamanho de `sizesFor(clip)`, as opções do tamanho (9:16: as de sempre; 16:9: `wideOptions`).
  A principal e a outra ficam escolhidas, se ainda não houver.
- **Enviar capa pronta**: `POST /cortes/:id/capa/enviar?tamanho=vertical|horizontal` e `POST /episodios/:id/capas/enviar?tipo=youtube_thumb|spotify_cover`
  (corpo = a imagem). No corte, a capa nasce escolhida e aprovada; no episódio, nasce como as outras (aprovar é o passo de sempre).
- **Publicação**: `options.covers = { reel, wide }` na criação. `prepareMedia` manda a capa em pé para Instagram/TikTok (como hoje) e,
  no corte horizontal, a 16:9 como miniatura do YouTube. Corte horizontal: YouTube como vídeo normal (`isShort` fora) e Facebook como vídeo,
  não Reel (Outstand e Zernio).
- **Publicar em massa e agenda da semana**: cada corte sai nas redes escolhidas que a categoria marca (quando a categoria tem regra de redes);
  se não sobrar nenhuma, o corte fica de fora com o motivo.
- **Telas**: linha mono do formato na página do corte; aviso âmbar; capas por tamanho com "Enviar capa pronta"; na janela de publicar, as
  redes da categoria marcadas e o aviso de formato; na lista de categorias, a linha mono das regras e o botão "Regras".

## Decisões do construtor (minhas)

- Limites da proporção (0,7 e 1,2) e o rótulo "Quadrado ou 4:5".
- Sem regra nenhuma de fábrica: a gestão configura.
- Imagem enviada: mínimo 400 px, recorte no centro, sem leitura da IA (não depende dela).
