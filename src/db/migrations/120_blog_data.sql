-- Data própria da matéria no blog. Vazia: a matéria sai junto com o post do Instagram. Preenchida: sai nessa hora, com ou sem o post.
ALTER TABLE blog_posts ADD COLUMN publish_at TIMESTAMPTZ;
