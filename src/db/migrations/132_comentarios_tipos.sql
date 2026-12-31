-- Junção das linhas de trabalho: os comentários dos roteiros (113) e da newsletter (130) convivem.
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_entity_type_check;
ALTER TABLE comments ADD CONSTRAINT comments_entity_type_check
  CHECK (entity_type IN ('guest', 'sponsor', 'episode', 'task', 'clip', 'content_request', 'newsletter', 'pauta', 'roteiro_short'));
