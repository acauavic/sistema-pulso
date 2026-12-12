-- Regras por categoria de vídeo (Gestão > Sistema > Categorias > Tipos de vídeo > Regras): em que formatos o vídeo pode vir, que capas
-- nascem e que redes já vêm marcadas ao publicar. NULL = sem regra (o comportamento de antes: aceita tudo, a capa segue o formato do
-- vídeo e as redes são as de sempre). E a segunda capa do corte: cover_id é a principal (a que aparece em toda parte); cover_alt_id é a
-- do outro tamanho (ex.: corte horizontal com a capa 16:9 para o YouTube e a 9:16 para o Instagram e o TikTok).
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS formats TEXT[];
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS cover_sizes TEXT[];
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS networks TEXT[];
ALTER TABLE episode_clips ADD COLUMN IF NOT EXISTS cover_alt_id INTEGER REFERENCES episode_covers(id) ON DELETE SET NULL;
