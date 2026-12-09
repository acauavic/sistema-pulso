-- Cartinha guardada pela equipe para um embaixador da campanha. Quem preenche é a equipe, então não há aceite da pessoa na página.
ALTER TABLE natal_doacoes ADD COLUMN IF NOT EXISTS embaixador BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE natal_doacoes ALTER COLUMN aceite_lgpd_em DROP NOT NULL;
