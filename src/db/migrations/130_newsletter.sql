-- Newsletter do pulso.news dentro do Studio (docs/superpowers/specs/2026-12-27-newsletter-design.md).
-- O Studio guarda a lista, as edições, a fila de envio e a medição; o motor (Amazon SES) só entrega.

-- Quem assina. Um e-mail por projeto. Ninguém entra sem pedir: toda linha nasce de um formulário, com o texto aceito e a origem.
CREATE TABLE newsletter_subscribers (
  id              SERIAL PRIMARY KEY,
  project_id      INTEGER NOT NULL REFERENCES projects(id),
  email           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'ativo', 'pausado', 'saiu', 'devolvido', 'reclamou')),
  source          TEXT NOT NULL DEFAULT 'pagina',      -- bloco ou lugar de onde veio (topo, meio, fim, faixa, pagina, news, pos-gravacao, youtube, painel…)
  source_post_id  INTEGER REFERENCES blog_posts(id) ON DELETE SET NULL, -- a matéria que a pessoa estava lendo
  source_ref      TEXT,                                -- referência livre da origem (ex.: publicação do Instagram)
  profile         TEXT CHECK (profile IN ('medico', 'profissional', 'gestor', 'estudante', 'fora')),
  consent_text    TEXT,
  consent_at      TIMESTAMPTZ,
  consent_ip      TEXT,                                -- IP resumido (sem o último bloco)
  confirmed_at    TIMESTAMPTZ,
  reminded_at     TIMESTAMPTZ,
  welcomed_at     TIMESTAMPTZ,
  paused_until    DATE,
  unsubscribed_at TIMESTAMPTZ,
  unsub_reason    TEXT,
  bounce_note     TEXT,
  last_open_at    TIMESTAMPTZ,
  last_click_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX newsletter_subscribers_email_idx ON newsletter_subscribers (project_id, lower(email));
CREATE INDEX newsletter_subscribers_status_idx ON newsletter_subscribers (project_id, status);

-- Quantas vezes cada bloco de inscrição foi visto, por dia (a contagem vem do navegador, quando o bloco aparece na tela).
CREATE TABLE newsletter_form_views (
  project_id INTEGER NOT NULL REFERENCES projects(id),
  form       TEXT NOT NULL,
  post_id    INTEGER NOT NULL DEFAULT 0,
  day        DATE NOT NULL,
  views      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, form, post_id, day)
);

-- A edição. `blocks` é a lista de blocos (tipo, campos, visível); `html`, `text` e os links ficam congelados na hora do envio.
CREATE TABLE newsletter_issues (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id),
  kind          TEXT NOT NULL DEFAULT 'edicao' CHECK (kind IN ('edicao', 'especial')),
  send_on       DATE,
  episode_id    INTEGER REFERENCES episodes(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'montagem' CHECK (status IN ('montagem', 'aprovada', 'pronta', 'enviando', 'pausada', 'enviada', 'cancelada')),
  trigger       TEXT NOT NULL DEFAULT 'episodio' CHECK (trigger IN ('episodio', 'hora', 'agora')),
  scheduled_at  TIMESTAMPTZ,
  audience      TEXT NOT NULL DEFAULT 'todos',          -- todos | leem | perfil:<chave>
  subject       TEXT NOT NULL DEFAULT '',
  preheader     TEXT NOT NULL DEFAULT '',
  blocks        JSONB NOT NULL DEFAULT '[]',
  slug          TEXT,
  approved_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at   TIMESTAMPTZ,
  content_hash  TEXT,
  tested_at     TIMESTAMPTZ,
  html          TEXT,
  text          TEXT,
  recipients    INTEGER,
  started_at    TIMESTAMPTZ,
  sent_at       TIMESTAMPTZ,
  pause_reason  TEXT,
  pause_kind    TEXT,                                  -- equipe | trava | conta | rede | desligado
  safety_ack    BOOLEAN NOT NULL DEFAULT false,        -- alguém viu a pausa da trava e mandou seguir: o limite dobra
  late_notified BOOLEAN NOT NULL DEFAULT false,
  summary_at    TIMESTAMPTZ,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX newsletter_issues_episode_idx ON newsletter_issues (episode_id) WHERE episode_id IS NOT NULL AND status <> 'cancelada';
CREATE UNIQUE INDEX newsletter_issues_slug_idx ON newsletter_issues (project_id, slug) WHERE slug IS NOT NULL;
CREATE INDEX newsletter_issues_status_idx ON newsletter_issues (status);

-- Os links de uma edição enviada, com o bloco de onde saíram (é o que dá o clique por bloco).
CREATE TABLE newsletter_links (
  id         SERIAL PRIMARY KEY,
  issue_id   INTEGER NOT NULL REFERENCES newsletter_issues(id) ON DELETE CASCADE,
  n          INTEGER NOT NULL,
  block_id   TEXT,
  block_type TEXT,
  label      TEXT,
  url        TEXT NOT NULL,
  clicks     INTEGER NOT NULL DEFAULT 0,
  people     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (issue_id, n)
);

-- Um envio por edição e assinante: é a linha única que impede mandar duas vezes.
CREATE TABLE newsletter_sends (
  id            BIGSERIAL PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES newsletter_issues(id) ON DELETE CASCADE,
  subscriber_id INTEGER NOT NULL REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'fila' CHECK (status IN ('fila', 'enviando', 'aceito', 'entregue', 'devolvido', 'reclamou', 'incerto', 'erro')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  message_id    TEXT,
  error         TEXT,
  claimed_at    TIMESTAMPTZ,
  sent_at       TIMESTAMPTZ,
  delivered_at  TIMESTAMPTZ,
  opened_at     TIMESTAMPTZ,
  open_auto     BOOLEAN,
  opens         INTEGER NOT NULL DEFAULT 0,
  clicked_at    TIMESTAMPTZ,
  clicks        INTEGER NOT NULL DEFAULT 0,
  poll          TEXT,
  UNIQUE (issue_id, subscriber_id)
);
CREATE INDEX newsletter_sends_queue_idx ON newsletter_sends (issue_id, status);
CREATE INDEX newsletter_sends_subscriber_idx ON newsletter_sends (subscriber_id);

-- O que aconteceu com cada envio (abertura, clique, devolução…). `auto` = aplicativo ou filtro abrindo sozinho, não uma pessoa.
CREATE TABLE newsletter_events (
  id         BIGSERIAL PRIMARY KEY,
  issue_id   INTEGER REFERENCES newsletter_issues(id) ON DELETE CASCADE,
  send_id    BIGINT REFERENCES newsletter_sends(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  link_id    INTEGER REFERENCES newsletter_links(id) ON DELETE SET NULL,
  auto       BOOLEAN NOT NULL DEFAULT false,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX newsletter_events_issue_idx ON newsletter_events (issue_id, type, created_at);
CREATE INDEX newsletter_events_send_idx ON newsletter_events (send_id);

-- Avisos da newsletter (edição montada, envio pausado, episódio que não foi finalizado, resumo de 48 horas).
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN ('tarefa', 'comentario', 'reacao', 'agendamento', 'rotina', 'financeiro', 'plateia', 'convite', 'lembrete', 'cadencia', 'episodio', 'alteracao', 'exclusao', 'integracao', 'mensagem', 'site', 'redes', 'aprovacao', 'noticias', 'newsletter'));
ALTER TABLE notification_settings DROP CONSTRAINT IF EXISTS notification_settings_type_check;
ALTER TABLE notification_settings ADD CONSTRAINT notification_settings_type_check CHECK (type IN ('tarefa', 'comentario', 'reacao', 'agendamento', 'rotina', 'financeiro', 'plateia', 'convite', 'lembrete', 'cadencia', 'episodio', 'alteracao', 'exclusao', 'integracao', 'mensagem', 'site', 'redes', 'aprovacao', 'noticias', 'newsletter'));
INSERT INTO notification_settings (type, roles) VALUES ('newsletter', ARRAY['superadmin', 'gestao', 'produtora']) ON CONFLICT (type) DO NOTHING;

-- Comentários na edição (aba Revisar), com o editor de comentários do resto do painel.
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_entity_type_check;
ALTER TABLE comments ADD CONSTRAINT comments_entity_type_check CHECK (entity_type IN ('guest', 'sponsor', 'episode', 'task', 'clip', 'content_request', 'newsletter'));

-- Função editada à mão guarda a própria lista de permissões: as novas entram nela, para a tela não sumir de quem já trabalhava no blog.
UPDATE roles SET perms = perms || ARRAY['newsletter.read', 'newsletter.write', 'newsletter.approve']
 WHERE perms IS NOT NULL AND 'social.request' = ANY(perms) AND NOT ('newsletter.read' = ANY(perms));
UPDATE roles SET perms = perms || ARRAY['newsletter.subscribers', 'newsletter.manage']
 WHERE perms IS NOT NULL AND 'social.publish' = ANY(perms) AND NOT ('newsletter.manage' = ANY(perms));
