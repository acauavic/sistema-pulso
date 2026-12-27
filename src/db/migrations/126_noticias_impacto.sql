-- Quem sente cada notícia (paciente, profissional, empresa). Quem decide é a segunda leitura da IA (services/news.js, sift).
ALTER TABLE news_items ADD COLUMN affects TEXT[] NOT NULL DEFAULT '{}' CHECK (affects <@ ARRAY['paciente', 'profissional', 'empresa']);
