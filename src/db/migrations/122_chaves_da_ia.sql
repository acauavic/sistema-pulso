-- Chaves das contas de IA cadastradas pelo painel (Gestão > Sistema > IA). `cipher` é a chave cifrada (services/aiKeys.js); vazio = a
-- gestão removeu a chave, e a do servidor (.env) também deixa de valer. Sem linha, vale a do servidor.
CREATE TABLE ai_keys (
  provider TEXT PRIMARY KEY,
  cipher TEXT,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
