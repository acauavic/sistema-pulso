-- Reel de teste pela categoria (2.25.0). O tipo de vídeo pode sair como Reel de teste no Instagram (aparece primeiro só para quem
-- ainda não segue o perfil): onde se publica (janela do corte, Novo post, Publicar em massa e agenda da semana), a caixa "Reel de
-- teste" já vem marcada, e dá para desmarcar. Na agenda, o "Reel de teste por dia" passa a contar só os outros cortes.
-- Combinado com o dono em 14/12/2026: os Cortes de teste saem assim.
ALTER TABLE video_types ADD COLUMN IF NOT EXISTS ig_trial BOOLEAN NOT NULL DEFAULT false;
UPDATE video_types SET ig_trial = true WHERE key = 't_cortes_de_teste';
