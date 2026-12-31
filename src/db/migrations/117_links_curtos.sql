-- Links curtos no próprio painel (2.26.0). O servidor do YOURLS (link.podcastpulso.com) foi cancelado em 12/2026 e os links dele
-- pararam: convites, comunidade e os QR Codes dos patrocinadores. O painel passa a responder por esse endereço
-- (SHORT_LINK_HOST), com os mesmos nomes, e nenhum QR Code impresso precisa mudar.
-- `url` é o destino: endereço inteiro (https://…) ou caminho do painel público ("/convite/…", que abre no endereço do projeto).
CREATE TABLE IF NOT EXISTS short_links (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id),
  keyword       TEXT NOT NULL,
  url           TEXT NOT NULL,
  title         TEXT NOT NULL DEFAULT '',
  guest_id      INTEGER REFERENCES guests(id) ON DELETE SET NULL,
  clicks        INTEGER NOT NULL DEFAULT 0,
  last_click_at TIMESTAMPTZ,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (keyword ~ '^[a-z0-9][a-z0-9_-]{0,79}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS short_links_keyword ON short_links (keyword);
CREATE INDEX IF NOT EXISTS short_links_url ON short_links (url);

-- Endereço curto que alguém abriu e o painel não conhece (criado direto no YOURLS): a pessoa vai para o site, e ele aparece em
-- Gestão > Links curtos para receber o destino. Enquanto está aqui, o nome não é usado por um link automático.
CREATE TABLE IF NOT EXISTS short_link_misses (
  keyword    TEXT PRIMARY KEY,
  hits       INTEGER NOT NULL DEFAULT 0,
  note       TEXT NOT NULL DEFAULT '',
  first_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Os convites de hoje: o link curto de cada convidado volta a abrir o convite dele.
INSERT INTO short_links (project_id, keyword, url, title, guest_id, created_at)
SELECT DISTINCT ON (k) project_id, k, '/convite/' || invite_token, 'Convite (' || name || ')', id, COALESCE(invite_generated_at, now())
  FROM (SELECT g.*, lower(substring(g.short_url from '/([A-Za-z0-9_-]+)/?$')) AS k FROM guests g
         WHERE g.short_url ~ '/[A-Za-z0-9][A-Za-z0-9_-]*/?$' AND g.invite_token IS NOT NULL) x
 WHERE length(k) <= 80
 ORDER BY k, invite_generated_at DESC NULLS LAST
ON CONFLICT (keyword) DO NOTHING;
