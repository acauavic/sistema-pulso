-- Dossiê do convidado (quem é, a história, o que defende), tirado da conversa e guardado por episódio: é o contexto que todo texto
-- de corte, capa, descrição e chamada recebe. E o resultado do revisor de copy em cada corte e nos textos do episódio.
ALTER TABLE episode_metadata ADD COLUMN guest_brief JSONB;
ALTER TABLE episode_metadata ADD COLUMN copy_review JSONB;
ALTER TABLE episode_clips ADD COLUMN copy_review JSONB;
