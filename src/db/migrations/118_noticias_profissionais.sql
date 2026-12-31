-- Notícias em duas linhas: a da saúde em geral e a de quem trabalha na saúde. Cada notícia tem a sua chamada: o canal no
-- YouTube (o padrão), um episódio já publicado sobre o assunto ou a newsletter. O 117 é da branch dos links curtos.
ALTER TABLE news_items
  ADD COLUMN line           TEXT NOT NULL DEFAULT 'saude' CHECK (line IN ('saude', 'profissional')),
  ADD COLUMN cta_kind       TEXT NOT NULL DEFAULT 'youtube' CHECK (cta_kind IN ('newsletter', 'episodio', 'youtube')),
  ADD COLUMN cta_episode_id INTEGER REFERENCES episodes(id) ON DELETE SET NULL,
  ADD COLUMN cta_hook       TEXT,                           -- frase da IA no alto do último slide
  ADD COLUMN cta_manual     BOOLEAN NOT NULL DEFAULT false; -- alguém escolheu a chamada: refazer não troca
