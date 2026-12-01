-- 028: Conversation coach: how long a spoken answer took to start and to say (pace and hesitation coaching).
--
-- The browser times each spoken answer (no audio is stored): `delay_ms` is the wait between the partner finishing
-- and the learner's first word; `speak_ms` is the time from first word to last. Both are the learner's own device
-- clock and only coach: they never feed a cap or a score. Typed answers carry no timing. Like the words, the timing
-- of a committed turn is evidence and cannot be changed.
ALTER TABLE rp.conv_turn ADD COLUMN timing JSONB;

CREATE OR REPLACE FUNCTION rp.conv_forbid_turn_update() RETURNS trigger AS $$
BEGIN
  IF NEW.text IS DISTINCT FROM OLD.text OR NEW.sequence IS DISTINCT FROM OLD.sequence OR NEW.speaker IS DISTINCT FROM OLD.speaker
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.elapsed_ms IS DISTINCT FROM OLD.elapsed_ms
     OR NEW.input_mode IS DISTINCT FROM OLD.input_mode OR NEW.generation IS DISTINCT FROM OLD.generation
     OR NEW.timing IS DISTINCT FROM OLD.timing
     OR (OLD.disputed AND NOT NEW.disputed) THEN
    RAISE EXCEPTION 'Committed turns are immutable.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
