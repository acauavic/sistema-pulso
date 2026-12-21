-- Notícias da saúde (carrosséis diários do Instagram do Pulso): toda manhã a IA busca as notícias das últimas 24 h, a equipe
-- aprova as que saem e cada aprovada vira um carrossel (pedido de conteúdo tipo carrossel, com os slides em episode_covers).
-- O número 116 pula 113–115, que são da branch `roteiros`.

-- Uma rodada de busca por projeto e por dia (a marca de "já buscou hoje" da rotina; "Buscar de novo" refaz).
CREATE TABLE news_runs (
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'buscando' CHECK (status IN ('buscando', 'pronta', 'erro')),
  trigger     TEXT NOT NULL DEFAULT 'rotina' CHECK (trigger IN ('rotina', 'manual')),
  found       INTEGER NOT NULL DEFAULT 0,
  attempts    INTEGER NOT NULL DEFAULT 0, -- quantas vezes a rotina tentou neste dia (até 3)
  error       TEXT,
  started_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (project_id, day)
);

CREATE TABLE news_items (
  id           SERIAL PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day          DATE NOT NULL,                       -- dia da rodada (Brasília)
  title        TEXT NOT NULL,                       -- título como a fonte publicou (vem do resultado da busca, não da IA)
  source       TEXT NOT NULL,                       -- veículo (Agência Brasil, Folha…)
  url          TEXT NOT NULL,
  summary      TEXT,                                -- resumo em 2 ou 3 frases
  why          TEXT,                                -- por que interessa ao público do Pulso
  kicker       TEXT,                                -- editoria curta: SAÚDE PÚBLICA, PESQUISA…
  number       TEXT,                                -- dado em destaque, se a notícia tiver
  published_at TIMESTAMPTZ,
  image_url    TEXT,                                -- foto da própria matéria (og:image); direitos a conferir
  status       TEXT NOT NULL DEFAULT 'sugerida' CHECK (status IN ('sugerida', 'aprovada', 'descartada')),
  model        TEXT CHECK (model IN ('manchete', 'boletim', 'destaque')),
  version      TEXT CHECK (version IN ('curta', 'completa')),
  request_id   INTEGER REFERENCES content_requests(id) ON DELETE SET NULL, -- o carrossel gerado
  caption      TEXT,                                -- legenda gerada (a chamada do NEWS vai à parte)
  gen_status   TEXT CHECK (gen_status IN ('gerando', 'pronto', 'erro')),
  gen_error    TEXT,
  decided_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, url)
);
CREATE INDEX news_items_day_idx ON news_items (project_id, day DESC);

-- Publicação de imagem que não é de episódio nem de corte (carrossel de notícia): o projeto fica na própria publicação,
-- para as contas das redes, o recorte do menu e os avisos.
ALTER TABLE episode_publications ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;

-- Consumo da IA com mais de um provedor: quem atendeu e quantas buscas na web (cobradas à parte).
ALTER TABLE ai_usage ADD COLUMN provider TEXT NOT NULL DEFAULT 'gemini';
ALTER TABLE ai_usage ADD COLUMN searches INTEGER NOT NULL DEFAULT 0;

-- O Pulso passa a usar as notícias (módulo dentro de Social).
UPDATE projects SET modules = modules || '{"noticias": true}' WHERE slug = 'pulso';

-- A foto da notícia vira um "quadro" do pedido (o editor de capas usa como fundo e deixa trocar), como os quadros de corte.
ALTER TABLE episode_frames ADD COLUMN request_id INTEGER REFERENCES content_requests(id) ON DELETE CASCADE;
CREATE INDEX episode_frames_request_idx ON episode_frames (request_id) WHERE request_id IS NOT NULL;

-- Aviso "as notícias do dia chegaram" (vai para quem cuida das redes; a gestão ajusta em Gestão > Avisos).
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN ('tarefa', 'comentario', 'reacao', 'agendamento', 'rotina', 'financeiro', 'plateia', 'convite', 'lembrete', 'cadencia', 'episodio', 'alteracao', 'exclusao', 'integracao', 'mensagem', 'site', 'redes', 'aprovacao', 'noticias'));
ALTER TABLE notification_settings DROP CONSTRAINT IF EXISTS notification_settings_type_check;
ALTER TABLE notification_settings ADD CONSTRAINT notification_settings_type_check CHECK (type IN ('tarefa', 'comentario', 'reacao', 'agendamento', 'rotina', 'financeiro', 'plateia', 'convite', 'lembrete', 'cadencia', 'episodio', 'alteracao', 'exclusao', 'integracao', 'mensagem', 'site', 'redes', 'aprovacao', 'noticias'));
INSERT INTO notification_settings (type, roles) VALUES ('noticias', ARRAY['superadmin', 'gestao', 'produtora']) ON CONFLICT (type) DO NOTHING;
