-- Replace only the RPC, including on volumes already running Phase 2C.
-- The optional fourth argument comes from Firebase Admin, never the request body.
DROP FUNCTION public.record_dig_raw(TEXT, TEXT, INTEGER);
CREATE FUNCTION public.record_dig_raw(
  p_submission_id TEXT,
  p_player_uid TEXT,
  p_raw_power INTEGER,
  p_auth_time BIGINT DEFAULT NULL
)
RETURNS TABLE (
  total_depth_meters BIGINT,
  updated_at TIMESTAMPTZ,
  accepted_raw_power INTEGER,
  rejected_raw_power INTEGER,
  accepted_delta_meters INTEGER,
  already_applied BOOLEAN,
  event_id UUID,
  event_created_at TIMESTAMPTZ,
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  player_total_meters BIGINT
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  miner public.players%ROWTYPE;
  prior_uid TEXT;
  prior_power INTEGER;
  settled_at TIMESTAMPTZ;
  elapsed DOUBLE PRECISION;
  window_seconds DOUBLE PRECISION;
  base_rate INTEGER;
  capacitor_cost INTEGER;
  retention INTEGER := 0;
  potential DOUBLE PRECISION;
  manual_rate INTEGER;
  drone_rate INTEGER;
  manual DOUBLE PRECISION;
  drone DOUBLE PRECISION;
  permitted INTEGER;
BEGIN
  IF p_raw_power IS NULL OR p_raw_power NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Invalid raw power' USING ERRCODE = '22023';
  END IF;

  -- Existing global serialization point covers both receipt tables and budgets.
  SELECT w.total_depth_meters, w.updated_at INTO total_depth_meters, updated_at
  FROM public.world_state w WHERE w.id = 'earth' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing Earth world' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO miner FROM public.players WHERE player_uid = p_player_uid;
  SELECT c.player_uid, c.requested_raw_power, c.accepted_raw_power,
         c.rejected_raw_power, c.delta_meters, c.event_id, c.created_at
  INTO prior_uid, prior_power, accepted_raw_power, rejected_raw_power,
       accepted_delta_meters, event_id, event_created_at
  FROM public.contributions c WHERE c.submission_id = p_submission_id
  UNION ALL
  SELECT z.player_uid, z.requested_raw_power, 0, z.rejected_raw_power, 0, NULL, NULL
  FROM public.dig_zero_receipts z WHERE z.submission_id = p_submission_id;

  already_applied := FOUND;
  IF already_applied THEN
    IF prior_uid IS DISTINCT FROM p_player_uid OR prior_power IS DISTINCT FROM p_raw_power THEN
      RAISE EXCEPTION 'Conflicting duplicate submission_id' USING ERRCODE = '23505';
    END IF;
  ELSE
    IF total_depth_meters >= 6371000 THEN
      RAISE EXCEPTION 'EXCAVATION_COMPLETE' USING ERRCODE = 'P0001';
    END IF;

    settled_at := GREATEST(clock_timestamp(), miner.credit_at);
    IF miner.credit_at IS NULL THEN
      -- The initial burst covers the first 30s. Beyond that allow one
      -- starter drone for at most two hours, once per UID.
      elapsed := EXTRACT(EPOCH FROM settled_at - LEAST(
        miner.created_at, CASE WHEN p_auth_time > 0 THEN to_timestamp(p_auth_time) END
      ));
      manual := 4096;
      drone := LEAST(7200, GREATEST(0, elapsed - 30));
    ELSE
      elapsed := EXTRACT(EPOCH FROM settled_at - miner.credit_at);
      window_seconds := LEAST(300, elapsed);

      -- Only confirmed power buys offline capacity. Try the six cumulative
      -- capacitor costs, allocating the remainder to drones. Base minus one
      -- safely accounts for flooring each upgrade price without replaying it.
      drone := 0;
      FOREACH capacitor_cost IN ARRAY ARRAY[0, 250, 537, 867, 1247, 1684] LOOP
        EXIT WHEN miner.lifetime_raw_power < capacitor_cost;
        retention := retention + 7200;
        drone_rate := LEAST(100, floor(ln(1 + 0.15 * (miner.lifetime_raw_power - capacitor_cost) / 49) / ln(1.15)));
        drone := GREATEST(drone, LEAST(retention * drone_rate,
          miner.drone_credit + drone_rate * elapsed));
      END LOOP;

      -- Only one five-minute window gets speculative upgrade headroom.
      -- The second five minutes accrue at the confirmed drill ceiling.
      base_rate := 6 * (1 + LEAST(100, floor(ln(1 + 0.15 * miner.lifetime_raw_power / 14) / ln(1.15))));
      potential := miner.lifetime_raw_power + 200 + 706 * window_seconds;
      FOR i IN 1..3 LOOP
        manual_rate := 6 * (1 + LEAST(100, floor(ln(1 + 0.15 * potential / 15) / ln(1.15))));
        potential := miner.lifetime_raw_power + 200 + manual_rate * window_seconds;
      END LOOP;
      manual_rate := GREATEST(base_rate, manual_rate);
      manual := LEAST(300 * (manual_rate + base_rate),
        miner.manual_credit + manual_rate * window_seconds
        + base_rate * LEAST(300, elapsed - window_seconds));
    END IF;

    permitted := LEAST(p_raw_power, floor(manual + drone)::INTEGER);
    rejected_raw_power := p_raw_power - permitted;
    SELECT c.accepted_raw_power, c.accepted_delta_meters
    INTO accepted_raw_power, accepted_delta_meters
    FROM public.compute_raw_power_excavation(total_depth_meters, permitted) c;

    IF accepted_delta_meters = 0 THEN
      INSERT INTO public.dig_zero_receipts VALUES
        (p_submission_id, p_player_uid, p_raw_power, rejected_raw_power);
    ELSE
      IF miner.player_uid IS NULL THEN
        PERFORM public.ensure_player(p_player_uid);
      END IF;
      UPDATE public.players p SET
        lifetime_raw_power = p.lifetime_raw_power + accepted_raw_power,
        manual_credit = GREATEST(0, manual - accepted_raw_power),
        drone_credit = GREATEST(0, drone - GREATEST(0, accepted_raw_power - manual)),
        credit_at = settled_at,
        total_meters = p.total_meters + accepted_delta_meters,
        updated_at = now()
      WHERE p.player_uid = p_player_uid RETURNING p.* INTO miner;

      INSERT INTO public.contributions AS c (
        submission_id, player_uid, delta_meters, requested_raw_power,
        accepted_raw_power, rejected_raw_power
      ) VALUES (
        p_submission_id, p_player_uid, accepted_delta_meters, p_raw_power,
        accepted_raw_power, rejected_raw_power
      ) RETURNING c.event_id, c.created_at INTO event_id, event_created_at;

      UPDATE public.world_state w SET
        total_depth_meters = w.total_depth_meters + accepted_delta_meters,
        updated_at = now()
      WHERE w.id = 'earth'
      RETURNING w.total_depth_meters, w.updated_at INTO total_depth_meters, updated_at;
    END IF;
  END IF;

  public_player_id := miner.public_player_id;
  display_name := miner.display_name;
  country_code := miner.country_code;
  player_total_meters := COALESCE(miner.total_meters, 0);
  RETURN NEXT;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_dig_raw(TEXT, TEXT, INTEGER, BIGINT) FROM PUBLIC;
