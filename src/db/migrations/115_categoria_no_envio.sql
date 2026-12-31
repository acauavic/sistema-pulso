-- Categoria no envio (2.24.0). Cada tipo de vídeo diz quando um corte entra nele sozinho (Gestão > Categorias > Regras > "Entra
-- sozinho quando"): palavras no nome do arquivo, formato e duração mínima. A janela de envio sugere pela mesma regra e o editor confere
-- antes de enviar; quando ninguém escolheu (outro caminho de envio, ou o navegador não leu o formato), o servidor aplica depois de ler
-- o vídeo e o cartão pede para conferir.
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS auto_words TEXT[];
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS auto_formats TEXT[];
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS auto_min_seconds INTEGER;
ALTER TABLE video_types DROP CONSTRAINT IF EXISTS video_types_auto_min_seconds_check;
ALTER TABLE video_types ADD CONSTRAINT video_types_auto_min_seconds_check CHECK (auto_min_seconds IS NULL OR auto_min_seconds BETWEEN 1 AND 86400);

-- Quem decidiu a categoria do corte: 'pessoa' (escolheu ou trocou), 'sugestao' (aceitou a sugestão da janela de envio), 'sistema'
-- (a regra aplicou depois de ler o vídeo; o cartão mostra "conferir"), 'pedido' (veio do pedido de conteúdo). NULL = o padrão de
-- sempre, ninguém decidiu. video_type_reason: o porquê da sugestão ("nome tem "teste"", "horizontal · 9:12").
ALTER TABLE episode_clips ADD COLUMN IF NOT EXISTS video_type_by TEXT;
ALTER TABLE episode_clips DROP CONSTRAINT IF EXISTS episode_clips_video_type_by_check;
ALTER TABLE episode_clips ADD CONSTRAINT episode_clips_video_type_by_check CHECK (video_type_by IS NULL OR video_type_by IN ('pessoa', 'sugestao', 'sistema', 'pedido'));
ALTER TABLE episode_clips ADD COLUMN IF NOT EXISTS video_type_reason TEXT;

-- As regras combinadas com o dono em 14/12, onde essas categorias existem.
UPDATE video_types SET auto_words = '{teste}' WHERE key = 't_cortes_de_teste' AND auto_words IS NULL;
UPDATE video_types SET auto_formats = '{horizontal}', auto_min_seconds = 60 WHERE key = 't_corte_longo_horizontal' AND auto_formats IS NULL AND auto_min_seconds IS NULL;
UPDATE video_types SET auto_words = '{bastidores,bastidor}' WHERE key = 'bastidores' AND auto_words IS NULL;

-- O que já foi decidido: os cortes reclassificados à mão em 14/12 e os que vieram de um pedido.
UPDATE episode_clips SET video_type_by = 'pessoa' WHERE video_type_by IS NULL AND video_type IN ('t_cortes_de_teste', 't_corte_longo_horizontal');
UPDATE episode_clips SET video_type_by = 'pedido' WHERE video_type_by IS NULL AND request_id IS NOT NULL;
