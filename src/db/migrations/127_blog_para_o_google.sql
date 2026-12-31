-- Blog pronto para o Google: título e descrição da busca, tema (página própria), quem assina e quem revisou.
ALTER TABLE blog_posts
  ADD COLUMN IF NOT EXISTS seo_title TEXT,
  ADD COLUMN IF NOT EXISTS seo_desc TEXT,
  ADD COLUMN IF NOT EXISTS topic TEXT,
  ADD COLUMN IF NOT EXISTS author TEXT,
  ADD COLUMN IF NOT EXISTS reviewer TEXT;
CREATE INDEX IF NOT EXISTS blog_posts_topic_idx ON blog_posts (project_id, topic, published_at DESC) WHERE status = 'no_ar';
