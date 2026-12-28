-- Roteiros (2.22.0): roteiro do vídeo e do Short, revisão por link pessoal, produção e falantes por projeto.
-- Spec: docs/superpowers/specs/2026-12-10-roteiros-design.md

-- Falantes do projeto: etiqueta em maiúsculas no texto vira selo colorido na leitura e no teleprompter.
ALTER TABLE projects ADD COLUMN speakers JSONB NOT NULL DEFAULT '[]';
UPDATE projects SET speakers = '[{"tag":"BENTO","nome":"Dr. José Bento","cor":"#2A4FE0"},{"tag":"SANG","nome":"Dr. Sang","cor":"#C21F6A"},{"tag":"OS DOIS","nome":"Os dois","cor":"#7A45D0"}]'
 WHERE slug = 'projeto-100';
-- O Projeto 100 usa o módulo (menu "Roteiros"); outros projetos ligam em Gestão > Projetos.
UPDATE projects SET modules = modules || '{"roteiros": true}'::jsonb WHERE slug = 'projeto-100';

-- Roteiro descartado continua guardado (não é lixeira).
ALTER TABLE pautas DROP CONSTRAINT IF EXISTS pautas_state_check;
ALTER TABLE pautas ADD CONSTRAINT pautas_state_check
  CHECK (state IN ('a_fazer', 'elaboracao', 'aprovacao', 'ajustes', 'aprovada', 'descartada'));

-- Material de produção do vídeo (títulos para teste, miniaturas, palavra do primeiro minuto, comentário fixado, telão).
ALTER TABLE episode_metadata
  ADD COLUMN title_options  JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN thumb_briefs   JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN keyword        TEXT,
  ADD COLUMN pinned_comment TEXT,
  ADD COLUMN telao          JSONB NOT NULL DEFAULT '[]';

-- Link pessoal (sem senha) de quem revisa ou acompanha: um por pessoa e projeto; guarda só o hash do token.
CREATE TABLE project_access_links (
  id           SERIAL PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('revisor', 'leitor')),
  token_hash   TEXT NOT NULL UNIQUE,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  last_seen_at TIMESTAMPTZ
);
CREATE INDEX project_access_links_project_idx ON project_access_links (project_id);

CREATE TABLE access_sessions (
  id           SERIAL PRIMARY KEY,
  link_id      INTEGER NOT NULL REFERENCES project_access_links(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  expires_at   TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent   TEXT
);

-- Short: vídeo curto com roteiro próprio. "corte" sai do vídeo longo; "a_parte" é gravado à parte na sessão.
CREATE TABLE roteiro_shorts (
  id               SERIAL PRIMARY KEY,
  project_id       INTEGER NOT NULL REFERENCES projects(id),
  episode_id       INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL DEFAULT 0,
  origem           TEXT NOT NULL DEFAULT 'corte' CHECK (origem IN ('corte', 'a_parte')),
  trecho           TEXT NOT NULL,
  titulo           TEXT,
  descricao        TEXT,
  state            TEXT NOT NULL DEFAULT 'aprovacao' CHECK (state IN ('aprovacao', 'ajustes', 'aprovada', 'gravado', 'descartada')),
  session_id       INTEGER REFERENCES recording_sessions(id) ON DELETE SET NULL,
  session_position INTEGER,
  clip_id          INTEGER REFERENCES episode_clips(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX roteiro_shorts_episode_idx ON roteiro_shorts (episode_id, position);

-- Cada resposta de revisão (de pessoa da equipe ou de link): a mais recente decide o estado.
CREATE TABLE roteiro_approvals (
  id         SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  pauta_id   INTEGER REFERENCES pautas(id) ON DELETE CASCADE,
  short_id   INTEGER REFERENCES roteiro_shorts(id) ON DELETE CASCADE,
  link_id    INTEGER REFERENCES project_access_links(id) ON DELETE SET NULL,
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  answer     TEXT NOT NULL CHECK (answer IN ('aprovado', 'ajustes')),
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((pauta_id IS NULL) <> (short_id IS NULL))
);
CREATE INDEX roteiro_approvals_pauta_idx ON roteiro_approvals (pauta_id, created_at);
CREATE INDEX roteiro_approvals_short_idx ON roteiro_approvals (short_id, created_at);

-- Autoria de quem entrou por link (não é usuário).
ALTER TABLE comments ADD COLUMN external_link_id INTEGER REFERENCES project_access_links(id) ON DELETE SET NULL;
ALTER TABLE pauta_events ADD COLUMN external_link_id INTEGER REFERENCES project_access_links(id) ON DELETE SET NULL;
ALTER TABLE pauta_versions ADD COLUMN saved_by_link_id INTEGER REFERENCES project_access_links(id) ON DELETE SET NULL;
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_entity_type_check;
ALTER TABLE comments ADD CONSTRAINT comments_entity_type_check
  CHECK (entity_type IN ('guest', 'sponsor', 'episode', 'task', 'clip', 'content_request', 'newsletter', 'pauta', 'roteiro_short'));
