-- Standalone Early Access migration. Apply once in a transaction after the
-- legacy 20261228 schema. No dependency on expedition tables or generation.
-- Keep playtest outside PostgREST's exposed schemas. Only the trusted Hono
-- database principal may receive EXECUTE on the six public RPCs below.
CREATE SCHEMA playtest;
REVOKE ALL ON SCHEMA playtest FROM PUBLIC;

-- Contract 1 is the only legacy contract. 5B.1 owns world_generation
-- and prohibits legacy settlement under every subsequent contract.
ALTER TABLE public.world_state ADD COLUMN legacy_round integer NOT NULL DEFAULT 1
  CHECK (legacy_round > 0);
CREATE FUNCTION playtest.guard_round() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.total_depth_meters > 2900000
     AND NEW.legacy_round > 1 AND coalesce((to_jsonb(NEW)->>'world_generation')::int,1)=1
  THEN RAISE EXCEPTION 'Playtest depth limit'; END IF;
  IF TG_OP='DELETE' OR NEW.legacy_round < OLD.legacy_round OR
     (NEW.legacy_round <> OLD.legacy_round AND
       (NEW.total_depth_meters <> 0 OR coalesce((to_jsonb(NEW)->>'world_generation')::int,1) <> 1))
  THEN RAISE EXCEPTION 'Invalid legacy round transition'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER playtest_round BEFORE UPDATE OR DELETE ON public.world_state
 FOR EACH ROW EXECUTE FUNCTION playtest.guard_round();

CREATE FUNCTION public.playtest_generation() RETURNS integer
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT legacy_round FROM public.world_state w WHERE id='earth'
   AND coalesce((to_jsonb(w)->>'world_generation')::int,1)=1
$$;
REVOKE ALL ON FUNCTION public.playtest_generation FROM PUBLIC;

-- Lock before checking. Never read a cached generation for admission or writes.
CREATE FUNCTION playtest.matches(p_round integer, writing boolean) RETURNS boolean
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF writing THEN
   PERFORM 1 FROM public.world_state WHERE id='earth' FOR UPDATE;
 ELSE
   PERFORM 1 FROM public.world_state WHERE id='earth' FOR SHARE;
 END IF;
 RETURN p_round IS NOT NULL AND public.playtest_generation() IS NOT DISTINCT FROM p_round;
END $$;

-- Older server binaries do not set this transaction-local proof. Fence even
-- those callers after cutover. Existing zero/positive receipts stay immutable.
CREATE FUNCTION playtest.guard_legacy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT playtest.matches(coalesce(nullif(current_setting('playtest.round',true),'')::int,1),true)
 THEN RAISE EXCEPTION 'WORLD_GENERATION_MISMATCH' USING ERRCODE='PT409'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER playtest_positive BEFORE INSERT ON public.contributions
 FOR EACH ROW EXECUTE FUNCTION playtest.guard_legacy();
CREATE TRIGGER playtest_zero BEFORE INSERT ON public.dig_zero_receipts
 FOR EACH ROW EXECUTE FUNCTION playtest.guard_legacy();

CREATE TABLE playtest.leases (
  generation integer NOT NULL,
  slot integer PRIMARY KEY CHECK (slot BETWEEN 1 AND 100),
  uid text NOT NULL UNIQUE,
  session_id uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
REVOKE ALL ON playtest.leases FROM PUBLIC;

CREATE FUNCTION public.playtest_lease(
  p_uid text, p_action text, p_session uuid, p_previous uuid, p_limit integer, p_round integer DEFAULT 1
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_session uuid;
  valid_until timestamptz;
  free_slot integer;
  duration CONSTANT interval := interval '90 seconds';
BEGIN
  IF nullif(trim(p_uid),'') IS NULL OR p_session IS NULL
     OR p_action IS NULL OR p_action NOT IN ('acquire','renew','release')
     OR (p_action <> 'acquire' AND p_previous IS NOT NULL)
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid admission request' USING ERRCODE='22023';
  END IF;

  IF NOT playtest.matches(p_round,false) THEN RETURN 'WORLD_GENERATION_MISMATCH'; END IF;
  IF p_action = 'release' THEN
    -- A late pagehide must never evict a refreshed or transferred session.
    DELETE FROM playtest.leases WHERE uid=p_uid AND session_id=p_session AND generation=p_round;
    RETURN 'OK';
  END IF;

  IF p_action = 'renew' THEN
    -- Take the owner's row before checking the actual server clock. A
    -- heartbeat cannot revive an expired slot or admit a different session.
    -- Take the eventual UPDATE lock first, avoiding a relation lock upgrade
    -- behind an acquisition waiting on this same row.
    LOCK TABLE playtest.leases IN ROW EXCLUSIVE MODE;
    SELECT expires_at INTO valid_until FROM playtest.leases
      WHERE uid=p_uid AND session_id=p_session AND generation=p_round FOR UPDATE;
    IF NOT FOUND OR valid_until <= clock_timestamp() THEN RETURN 'LEASE_LOST'; END IF;
    UPDATE playtest.leases SET expires_at=clock_timestamp()+duration WHERE uid=p_uid;
    RETURN 'OK';
  END IF;

  -- Serialize only admission decisions on this bounded, private table.
  -- Ordinary heartbeats and releases do not serialize against one another.
  LOCK TABLE playtest.leases IN SHARE ROW EXCLUSIVE MODE;
  DELETE FROM playtest.leases WHERE generation<>p_round OR expires_at <= clock_timestamp();
  SELECT session_id INTO current_session FROM playtest.leases WHERE uid=p_uid;
  IF FOUND THEN
    IF current_session <> p_session AND current_session IS DISTINCT FROM p_previous THEN
      RETURN 'SESSION_ACTIVE';
    END IF;
    UPDATE playtest.leases SET session_id=p_session, expires_at=clock_timestamp()+duration
      WHERE uid=p_uid;
    RETURN 'OK';
  END IF;

  IF (SELECT count(*) FROM playtest.leases) >= p_limit THEN RETURN 'MINE_FULL'; END IF;
  SELECT n INTO free_slot FROM generate_series(1,p_limit) n
    WHERE NOT EXISTS (SELECT FROM playtest.leases WHERE slot=n)
    ORDER BY n LIMIT 1;
  INSERT INTO playtest.leases(generation,slot,uid,session_id,expires_at)
    VALUES(p_round,free_slot,p_uid,p_session,clock_timestamp()+duration);
  RETURN 'OK';
END $$;
REVOKE ALL ON FUNCTION public.playtest_lease FROM PUBLIC;

-- Check and hold the same lease through the legacy write, without charging
-- another network round trip or extending the lease on gameplay traffic.
CREATE FUNCTION playtest.require_lease(p_uid text, p_session uuid,p_round integer) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  valid_until timestamptz;
BEGIN
  IF NOT playtest.matches(p_round,true) THEN
    RAISE EXCEPTION 'WORLD_GENERATION_MISMATCH' USING ERRCODE='PT409';
  END IF;
  PERFORM set_config('playtest.round',p_round::text,true);
  SELECT expires_at INTO valid_until FROM playtest.leases
    WHERE uid=p_uid AND session_id=p_session AND generation=p_round FOR SHARE;
  IF NOT FOUND OR valid_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'LEASE_REQUIRED' USING ERRCODE='PT403';
  END IF;
END $$;
REVOKE ALL ON FUNCTION playtest.require_lease FROM PUBLIC;

-- Keep the legacy operations authoritative, including their exact ID checks,
-- allowance, error categories and authenticated profile ownership.
CREATE FUNCTION public.playtest_record_dig_raw(
  p_submission_id text, p_player_uid text, p_raw_power integer, p_auth_time bigint, p_session uuid, p_round integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  depth bigint;
  offered integer := p_raw_power;
  receipt jsonb;
  at_edge boolean := false;
BEGIN
  PERFORM playtest.require_lease(p_player_uid,p_session,p_round);
  -- require_lease holds Earth's row lock through both receipt tables.
  SELECT total_depth_meters INTO STRICT depth FROM public.world_state WHERE id='earth';
  IF p_raw_power IS NULL OR p_raw_power NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Invalid raw power' USING ERRCODE='22023';
  END IF;

  -- Even a maximum legacy batch starting in Crust cannot reach Core.
  -- Always pass the original amount on replay, including a conflicting ID.
  IF depth >= 35000 AND p_raw_power > (2900000-depth)*10
     AND NOT EXISTS (SELECT FROM public.contributions WHERE submission_id=p_submission_id)
     AND NOT EXISTS (SELECT FROM public.dig_zero_receipts WHERE submission_id=p_submission_id) THEN
    IF depth >= 2900000 THEN
      -- No rejection or debit. Preserve unspent work and settle this ID once.
      INSERT INTO public.dig_zero_receipts VALUES (p_submission_id,p_player_uid,p_raw_power,0);
      at_edge := true;
    ELSE
      offered := (2900000-depth)*10;
    END IF;
  END IF;
  SELECT to_jsonb(r) INTO STRICT receipt FROM public.record_dig_raw(
    p_submission_id,p_player_uid,offered,p_auth_time) r;
  IF at_edge THEN
    RETURN receipt || '{"already_applied":false}'::jsonb;
  END IF;
  IF offered <> p_raw_power THEN
    -- Bind the receipt to the full request before releasing the lock. The
    -- surplus stays pending, separate from any legacy anti-abuse rejection.
    IF (receipt->>'accepted_delta_meters')::integer > 0 THEN
      UPDATE public.contributions SET requested_raw_power=p_raw_power WHERE submission_id=p_submission_id;
    ELSE
      UPDATE public.dig_zero_receipts SET requested_raw_power=p_raw_power WHERE submission_id=p_submission_id;
    END IF;
  END IF;
  RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.playtest_record_dig_raw FROM PUBLIC;

CREATE FUNCTION public.playtest_record_dig(
  p_submission_id text, p_player_uid text, p_delta_meters integer, p_session uuid, p_round integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM playtest.require_lease(p_player_uid,p_session,p_round);
  RETURN (SELECT to_jsonb(r) FROM public.record_dig(p_submission_id,p_player_uid,p_delta_meters) r);
END $$;
REVOKE ALL ON FUNCTION public.playtest_record_dig FROM PUBLIC;

CREATE FUNCTION public.playtest_update_player_country(
  p_player_uid text, p_country_code text, p_session uuid, p_round integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM playtest.require_lease(p_player_uid,p_session,p_round);
  RETURN (SELECT to_jsonb(r) FROM public.update_player_country(p_player_uid,p_country_code) r);
END $$;
REVOKE ALL ON FUNCTION public.playtest_update_player_country FROM PUBLIC;

CREATE FUNCTION public.playtest_reroll_player_callsign(
  p_player_uid text, p_session uuid, p_round integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM playtest.require_lease(p_player_uid,p_session,p_round);
  RETURN (SELECT to_jsonb(r) FROM public.reroll_player_callsign(p_player_uid) r);
END $$;
REVOKE ALL ON FUNCTION public.playtest_reroll_player_callsign FROM PUBLIC;
