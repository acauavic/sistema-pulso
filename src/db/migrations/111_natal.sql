-- Natal que Pulsa (campanha beneficente do Pulso para o CEPAC Barueri, dez/2026): cartinhas, doações por PIX (direto ao
-- CEPAC, confirmadas pela equipe), nomes à mão da linha de batimento e empresas apoiadoras. Sem project_id: o dinheiro não
-- é de projeto nenhum. Textos e links da página ficam em app_settings (natal_*).
CREATE TABLE IF NOT EXISTS natal_cartinhas (
  id SERIAL PRIMARY KEY,
  numero INTEGER NOT NULL UNIQUE,
  genero TEXT NOT NULL CHECK (genero IN ('menino', 'menina')),
  faixa_etaria TEXT NOT NULL,
  presente TEXT NOT NULL,
  valor INTEGER NOT NULL CHECK (valor > 0),
  nome TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel', 'reservada', 'aguardando', 'doada')),
  reservada_ate TIMESTAMPTZ,
  reserva_token TEXT,
  reserva_ip TEXT,
  doacao_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS natal_cartinhas_status_idx ON natal_cartinhas (status);

CREATE TABLE IF NOT EXISTS natal_doacoes (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('cartinha', 'pix')),
  cartinha_id INTEGER REFERENCES natal_cartinhas(id) ON DELETE SET NULL,
  reserva_token TEXT,
  valor INTEGER NOT NULL CHECK (valor > 0),
  nome TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  email TEXT NOT NULL,
  aparecer_na_linha BOOLEAN NOT NULL DEFAULT true,
  aceite_lgpd_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'confirmada', 'cancelada')),
  pix_txid TEXT,
  informou_pix_em TIMESTAMPTZ,
  confirmada_em TIMESTAMPTZ,
  confirmada_por UUID REFERENCES users(id) ON DELETE SET NULL,
  email_enviado_em TIMESTAMPTZ,
  ip TEXT,
  utm JSONB,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS natal_doacoes_status_idx ON natal_doacoes (status, criado_em);

ALTER TABLE natal_cartinhas DROP CONSTRAINT IF EXISTS natal_cartinhas_doacao_fk;
ALTER TABLE natal_cartinhas ADD CONSTRAINT natal_cartinhas_doacao_fk FOREIGN KEY (doacao_id) REFERENCES natal_doacoes(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS natal_linha_manual (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS natal_apoiadoras (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  logo_key TEXT,
  link TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  ativa BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- quem rodou uma versão anterior desta migração (só desenvolvimento) ganha a coluna do limite por IP
ALTER TABLE natal_cartinhas ADD COLUMN IF NOT EXISTS reserva_ip TEXT;
