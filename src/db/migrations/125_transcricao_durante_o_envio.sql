-- A transcrição feita com o áudio que chega antes do vídeo: espera aqui até o envio terminar e então vira a transcrição do episódio.
ALTER TABLE episode_files ADD COLUMN early_transcript JSONB;
