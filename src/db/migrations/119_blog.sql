-- Blog pulso.news: a matéria de cada notícia aprovada. Rascunho até o post do Instagram sair (services/blog.js, tick).
CREATE TABLE blog_posts (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  news_id INTEGER UNIQUE REFERENCES news_items(id) ON DELETE SET NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  deck TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  practice TEXT NOT NULL DEFAULT '',
  kicker TEXT NOT NULL DEFAULT '',
  line TEXT NOT NULL DEFAULT 'saude' CHECK (line IN ('saude', 'profissional')),
  source TEXT,
  source_url TEXT,
  image_key TEXT,
  image_credit TEXT,
  image_alt TEXT,
  on_blog BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'no_ar', 'fora')),
  gen_status TEXT CHECK (gen_status IN ('gerando', 'pronto', 'erro')),
  gen_error TEXT,
  review TEXT, -- motivo para uma pessoa conferir antes de ir ao ar; salvar a matéria limpa
  published_at TIMESTAMPTZ,
  corrected_at TIMESTAMPTZ,
  correction_note TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, slug)
);
CREATE INDEX blog_posts_public_idx ON blog_posts (project_id, published_at DESC) WHERE status = 'no_ar';

UPDATE projects SET modules = modules || '{"blog": true}' WHERE slug = 'pulso';
