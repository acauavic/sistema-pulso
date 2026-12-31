-- Automação de comentário → direct em corte de episódio que ainda não foi ao ar.
-- message_before: o texto que vai até a estreia (depois dela, vale `message`, com o link do episódio).
-- social_events.before_premiere: quem recebeu antes da estreia está esperando o link; link_sent_at marca quem já recebeu.
ALTER TABLE social_rules ADD COLUMN IF NOT EXISTS message_before TEXT;
ALTER TABLE social_events ADD COLUMN IF NOT EXISTS before_premiere BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE social_events ADD COLUMN IF NOT EXISTS link_sent_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS social_events_waiting_idx ON social_events (rule_id) WHERE before_premiere AND link_sent_at IS NULL;

-- Quem já comentou em corte de episódio que ainda não saiu também entra na lista.
UPDATE social_events e SET before_premiere = true
  FROM social_rules r JOIN episode_publications p ON p.id = r.publication_id LEFT JOIN episode_clips c ON c.id = p.clip_id
  JOIN episodes x ON x.id = coalesce(p.episode_id, c.episode_id)
 WHERE e.rule_id = r.id AND e.status = 'enviado' AND x.status <> 'publicado';
