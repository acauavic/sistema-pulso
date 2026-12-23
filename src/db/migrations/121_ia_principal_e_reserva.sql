-- IA com principal e reserva: quem atendeu foi a reserva? E o custo de cada chamada, calculado pelo preço do dia em que ela foi feita
-- (o preço do Gemini dobra em 01/01/2027; sem isto, o histórico mudaria junto).
ALTER TABLE ai_usage ADD COLUMN backup BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ai_usage ADD COLUMN cost_usd NUMERIC(12, 6);
-- O que já existe: Gemini 3.8 Flash a US$ 0,75 (entrada) e US$ 3,75 (saída e raciocínio) por milhão. O resto fica sem custo gravado e a
-- tela calcula pelo preço de tabela.
UPDATE ai_usage SET cost_usd = (input_tokens * 0.75 + (output_tokens + thinking_tokens) * 3.75) / 1000000.0 WHERE provider = 'gemini' AND model = 'gemini-3.8-flash';
