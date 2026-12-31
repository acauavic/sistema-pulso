-- Fotos buscadas em banco com licença e imagens geradas por IA (services/imageAssets.js): de onde veio, de quem é, com que licença ou
-- com que pedido foi feita. É a prova de uso: a linha fica mesmo se a foto sair da peça.
CREATE TABLE image_assets (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('banco', 'ia')),
  storage_key TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  title TEXT,
  author TEXT,
  source TEXT,       -- Wikimedia Commons, Flickr…
  source_url TEXT,   -- a página da foto no banco
  license TEXT,      -- cc0, pdm, by, by-sa
  license_label TEXT,
  license_url TEXT,
  prompt TEXT,
  style TEXT,        -- ilustracao, foto (só IA)
  model TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX image_assets_project_idx ON image_assets (project_id, created_at DESC);
ALTER TABLE blog_posts ADD COLUMN image_asset_id INTEGER REFERENCES image_assets(id) ON DELETE SET NULL;
ALTER TABLE news_items ADD COLUMN image_asset_id INTEGER REFERENCES image_assets(id) ON DELETE SET NULL;
