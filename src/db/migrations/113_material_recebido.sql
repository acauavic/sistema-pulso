-- Link do estúdio: quem deu o material como recebido. Antes só o estúdio fechava ("Terminei o envio"); agora o sistema fecha
-- sozinho depois de 2 horas sem nada subindo, e a equipe pode marcar no painel.
ALTER TABLE episode_upload_links
  ADD COLUMN finished_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN finish_reason TEXT CHECK (finish_reason IN ('estudio', 'automatico', 'equipe'));
UPDATE episode_upload_links SET finish_reason = 'estudio' WHERE finished_at IS NOT NULL;
