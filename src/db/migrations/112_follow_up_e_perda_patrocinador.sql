-- Follow-up com data marcada à mão em Em negociação (patrocinador) e Em agendamento (convidado), e motivo de perda do patrocinador.
-- Nas etapas Prospecção e Convite enviado a cadência de abordagens segue calculando o próximo contato; aqui a pessoa escolhe a data.
ALTER TABLE guests ADD COLUMN follow_up_on DATE;
ALTER TABLE sponsors ADD COLUMN follow_up_on DATE;

ALTER TABLE sponsors ADD COLUMN loss_reason TEXT
  CHECK (loss_reason IN ('sem_orcamento', 'outra_opcao', 'parou_de_responder', 'fora_do_perfil', 'adiou', 'outros'));
ALTER TABLE sponsors ADD COLUMN loss_note TEXT;

-- Mudou de etapa: a data da etapa anterior não vale mais (a menos que a mesma gravação já traga uma data nova).
CREATE FUNCTION guests_clear_follow_up() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.follow_up_on IS NOT DISTINCT FROM OLD.follow_up_on THEN NEW.follow_up_on := NULL; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER guests_clear_follow_up BEFORE UPDATE OF status ON guests FOR EACH ROW EXECUTE FUNCTION guests_clear_follow_up();

CREATE FUNCTION sponsors_clear_follow_up() RETURNS trigger AS $$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage AND NEW.follow_up_on IS NOT DISTINCT FROM OLD.follow_up_on THEN NEW.follow_up_on := NULL; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER sponsors_clear_follow_up BEFORE UPDATE OF stage ON sponsors FOR EACH ROW EXECUTE FUNCTION sponsors_clear_follow_up();

-- Saiu de Perdido: o motivo antigo não vale mais (igual ao convidado).
CREATE FUNCTION sponsors_clear_loss() RETURNS trigger AS $$
BEGIN
  IF NEW.stage <> 'perdido' THEN NEW.loss_reason := NULL; NEW.loss_note := NULL; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER sponsors_clear_loss BEFORE INSERT OR UPDATE OF stage ON sponsors FOR EACH ROW EXECUTE FUNCTION sponsors_clear_loss();
