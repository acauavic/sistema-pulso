-- Roteiros: o Short gravado vira pedido de corte ao editor (Conteúdo > Pedidos); a entrega vira o corte pelo fluxo de sempre.
ALTER TABLE roteiro_shorts ADD COLUMN request_id INTEGER REFERENCES content_requests(id) ON DELETE SET NULL;
