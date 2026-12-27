-- Automação de comentário: várias respostas públicas para a mesma regra (o sistema alterna, uma por comentário).
-- reply_text continua com a primeira, para quem lê uma só. Os gatilhos já eram uma lista (social_rules.keywords).
ALTER TABLE social_rules ADD COLUMN IF NOT EXISTS reply_texts TEXT[] NOT NULL DEFAULT '{}';
UPDATE social_rules SET reply_texts = ARRAY[btrim(regexp_replace(reply_text, '\s*\n+\s*', ' ', 'g'))] WHERE coalesce(btrim(reply_text), '') <> '';
