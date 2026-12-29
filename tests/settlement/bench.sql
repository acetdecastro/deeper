-- Installed only by the throwaway Docker test, never a migration.
CREATE TABLE samples(label text,wait_ms numeric,body_ms numeric,outcome text);
CREATE SEQUENCE attempt;
CREATE FUNCTION measure(label text,g int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  k text:=label||nextval('attempt'); u text:=k; started timestamptz;
  acquired timestamptz; outcome text; response jsonb;
BEGIN
  IF label='duplicate' THEN k:=label; u:=label; END IF;
  IF label='shared' THEN u:=label; END IF;
  started:=clock_timestamp();
  PERFORM 1 FROM world_state WHERE id='earth' FOR UPDATE;
  acquired:=clock_timestamp();
  BEGIN
    response:=settle_v1(u,g,k,10,null);
    outcome:=CASE WHEN (response->>'alreadyApplied')::boolean THEN 'replay' ELSE 'new' END;
  EXCEPTION WHEN SQLSTATE 'P0006' THEN outcome:='closed'; END;
  INSERT INTO samples VALUES(label,1000*extract(epoch FROM acquired-started),
    1000*extract(epoch FROM clock_timestamp()-acquired),outcome);
END $$;
