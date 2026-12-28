-- Chaves de API: quem apresenta a chave age como o dono, dentro do que a chave permite. Guarda só o sha256.
CREATE TABLE api_keys (
  id           serial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  prefix       text NOT NULL DEFAULT '',      -- começo da chave, para reconhecer qual é
  token_hash   text NOT NULL UNIQUE,
  denied       text[],                        -- permissões desmarcadas; NULL = nada bloqueado. Permissão nova não está aqui: entra sozinha
  project_ids  integer[],                     -- projetos liberados; NULL = todos os do dono
  read_only    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  last_ip      text
);
-- Cada chamada feita com a chave (inclusive as recusadas). Sem corpo nem parâmetros.
CREATE TABLE api_key_hits (
  id      bigserial PRIMARY KEY,
  key_id  integer NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now(),
  method  text NOT NULL,
  path    text NOT NULL,
  status  integer NOT NULL,
  ms      integer NOT NULL DEFAULT 0,
  ip      text
);
CREATE INDEX api_key_hits_key_at ON api_key_hits (key_id, at DESC);
