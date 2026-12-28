-- Revisão de cortes e de posts (o que não é episódio nem pedido): quem revisa manda de volta com um comentário, o editor devolve e
-- quem revisa marca como revisado. Vazio = ninguém revisou ainda.
--   ajustes  = em revisão, com o editor · conferir = voltou, falta conferir · revisado = pode publicar
-- Sem NOT NULL de propósito: o que está na lixeira volta sem estas colunas.
ALTER TABLE episode_clips
  ADD COLUMN IF NOT EXISTS review_state TEXT CHECK (review_state IN ('ajustes', 'conferir', 'revisado')),
  ADD COLUMN IF NOT EXISTS review_round INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS review_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_to UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE episode_covers
  ADD COLUMN IF NOT EXISTS review_state TEXT CHECK (review_state IN ('ajustes', 'conferir', 'revisado')),
  ADD COLUMN IF NOT EXISTS review_round INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS review_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_to UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS episode_clips_review_idx ON episode_clips (review_to) WHERE review_state = 'ajustes';
CREATE INDEX IF NOT EXISTS episode_covers_review_idx ON episode_covers (review_to) WHERE review_state = 'ajustes';
