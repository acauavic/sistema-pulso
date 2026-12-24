-- Avisos reais (2.23.0): o sino fica só com o que pede uma pessoa. O que virou aviso na tela, o que deixou de valer e o que se
-- repetia saem do sino: ficam lidos (nada é apagado; continuam na lista "Todas" das Notificações).

-- 1) Assunto dos avisos de publicação, para saírem do sino sozinhos quando o problema passar (services/publishing.js, settle).
UPDATE notifications SET topic = 'acao' WHERE topic IS NULL AND entity_type = 'publication' AND title LIKE 'Precisa de ação:%';
UPDATE notifications SET topic = 'atencao' WHERE topic IS NULL AND entity_type = 'publication' AND title LIKE 'Atenção antes de publicar:%';

-- 2) O que agora é aviso na tela ou deixou de avisar: "Corte N está pronto", "Tentando de novo", "Publicado" (de quem pediu o post)
--    e "O estúdio começou a enviar".
UPDATE notifications SET read_at = now()
 WHERE read_at IS NULL
   AND ((type = 'rotina' AND (title ~ '^Corte [0-9]+ está pronto' OR title LIKE 'Tentando de novo:%' OR title LIKE 'Publicado:%'))
        OR title LIKE 'O estúdio começou a enviar o material%');

-- 3) Falha de publicação que já não vale: o post saiu, foi apagado, a conferência de antes do horário ficou para trás (o post já
--    foi enviado), nenhuma rede precisa mais de ação, ou só falta o X (desligado nas Contas das redes em 13/12).
UPDATE notifications n SET read_at = now()
 WHERE n.read_at IS NULL AND n.entity_type = 'publication' AND n.topic IN ('acao', 'atencao')
   AND (NOT EXISTS (SELECT 1 FROM episode_publications p WHERE p.id = n.entity_id)
        OR EXISTS (SELECT 1 FROM episode_publications p WHERE p.id = n.entity_id AND (
             p.status = 'publicado'
             OR (n.topic = 'atencao' AND p.status <> 'agendado')
             OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p.results, '[]'::jsonb)) r
                             WHERE (r->>'ok')::boolean IS NOT TRUE AND coalesce((r->>'skipped')::boolean, false) = false
                               AND (r->>'action')::boolean IS TRUE AND r->>'platform' <> 'x'))));

-- 4) Falha antiga (mais de 7 dias) que ninguém tratou: continua à vista na publicação e no filtro "Falha ao publicar" do Conteúdo.
UPDATE notifications SET read_at = now()
 WHERE read_at IS NULL AND entity_type = 'publication' AND topic IN ('acao', 'atencao') AND created_at < now() - interval '7 days';

-- 5) A mesma falha avisada várias vezes (uma por rede e por erro): fica a mais nova de cada post para cada pessoa.
UPDATE notifications n SET read_at = now()
 WHERE n.read_at IS NULL AND n.entity_type = 'publication' AND n.topic IN ('acao', 'atencao')
   AND EXISTS (SELECT 1 FROM notifications m WHERE m.user_id = n.user_id AND m.entity_type = n.entity_type AND m.entity_id = n.entity_id
                 AND m.topic = n.topic AND m.read_at IS NULL AND m.id > n.id);

-- 6) "Corte disponível" (um por corte): agora é um resumo por dia ("8 cortes novos de …"); os cortes continuam em Conteúdo > Cortes.
UPDATE notifications SET read_at = now() WHERE read_at IS NULL AND title LIKE 'Corte disponível:%';

-- 7) Tarefa atrasada avisada todo dia: fica o aviso mais novo de cada tarefa.
UPDATE notifications n SET read_at = now()
 WHERE n.read_at IS NULL AND n.entity_type = 'task' AND n.dedupe_key LIKE 'late-%'
   AND EXISTS (SELECT 1 FROM notifications m WHERE m.user_id = n.user_id AND m.entity_type = 'task' AND m.entity_id = n.entity_id
                 AND m.dedupe_key LIKE 'late-%' AND m.read_at IS NULL AND m.id > n.id);

-- 8) "Comentário precisa de você" de post que não tem mais nenhum comentário esperando a equipe.
UPDATE notifications n SET read_at = now()
 WHERE n.read_at IS NULL AND n.entity_type = 'publication' AND n.topic = 'comentarios-equipe'
   AND NOT EXISTS (SELECT 1 FROM social_comments c WHERE c.publication_id = n.entity_id AND c.status = 'equipe');
