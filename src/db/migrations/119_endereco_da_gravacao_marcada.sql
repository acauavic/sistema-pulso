-- Convite da agenda: ao trocar o endereço "só daqui para frente", o que já está marcado (convidado e sessão de gravação) guarda o que valia (NULL = o geral).
ALTER TABLE guests ADD COLUMN recording_address TEXT;
ALTER TABLE guests ADD COLUMN recording_minutes INTEGER;
ALTER TABLE recording_sessions ADD COLUMN recording_address TEXT;
ALTER TABLE recording_sessions ADD COLUMN recording_minutes INTEGER;

-- Saiu de Agendado: a próxima vez que marcar é um agendamento novo, com o endereço geral.
CREATE FUNCTION guests_clear_recording_place() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'agendado' AND NEW.status IS DISTINCT FROM OLD.status THEN NEW.recording_address := NULL; NEW.recording_minutes := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guests_clear_recording_place BEFORE UPDATE OF status ON guests FOR EACH ROW EXECUTE FUNCTION guests_clear_recording_place();
