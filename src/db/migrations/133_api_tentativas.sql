-- Tentativa com chave que não existe também fica registrada (sem chave para apontar).
ALTER TABLE api_key_hits ALTER COLUMN key_id DROP NOT NULL;
CREATE INDEX api_key_hits_at ON api_key_hits (at DESC);
