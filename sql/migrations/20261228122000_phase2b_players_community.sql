-- Phase 2B: Players, Callsigns, Community Leaderboard, Recent Activity,
-- and Pre-Flight Legacy Resistance Guard

CREATE TABLE IF NOT EXISTS public.players (
  player_uid TEXT PRIMARY KEY,
  public_player_id UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  display_name TEXT UNIQUE NOT NULL,
  country_code TEXT NULL,
  total_meters BIGINT NOT NULL DEFAULT 0 CHECK (total_meters >= 0),
  last_reroll_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.contributions
  ADD COLUMN IF NOT EXISTS event_id UUID NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS contributions_event_id_idx
  ON public.contributions (event_id);

CREATE INDEX IF NOT EXISTS players_leaderboard_idx
  ON public.players (total_meters DESC, created_at ASC, public_player_id ASC)
  WHERE total_meters > 0;

CREATE INDEX IF NOT EXISTS contributions_recent_activity_idx
  ON public.contributions (created_at DESC, event_id DESC)
  WHERE delta_meters > 0;

-- Curated mining-themed callsign generator (e.g. CopperMole-42, QuartzDuck-18)
CREATE OR REPLACE FUNCTION public.generate_miner_callsign()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_adjectives CONSTANT TEXT[] := ARRAY[
    'Copper', 'Quartz', 'Iron', 'Rusty', 'Granite',
    'Cobalt', 'Basalt', 'Flint', 'Slate', 'Bronze',
    'Silver', 'Amber', 'Shale', 'Beryl', 'Nickel',
    'Pyrite', 'Ochre', 'Onyx', 'Mica', 'Pumice',
    'Jasper', 'Garnet', 'Chalk', 'Nickel', 'Topaz'
  ];
  v_animals CONSTANT TEXT[] := ARRAY[
    'Mole', 'Duck', 'Otter', 'Fox', 'Badger',
    'Gopher', 'Beetle', 'Marmot', 'Vole', 'Ferret',
    'Wombat', 'Shrew', 'Newt', 'Toad', 'Wren',
    'Owl', 'Hare', 'Mink', 'Gecko', 'Beaver',
    'Finch', 'Crab', 'Mole', 'Puffin', 'Bison'
  ];
  v_adj TEXT;
  v_animal TEXT;
  v_num TEXT;
  v_candidate TEXT;
  v_attempt INTEGER := 0;
BEGIN
  LOOP
    v_attempt := v_attempt + 1;
    v_adj := v_adjectives[1 + floor(random() * array_length(v_adjectives, 1))::INTEGER];
    v_animal := v_animals[1 + floor(random() * array_length(v_animals, 1))::INTEGER];
    IF v_attempt <= 20 THEN
      v_num := lpad((1 + floor(random() * 99)::INTEGER)::TEXT, 2, '0');
    ELSE
      v_num := lpad((1000 + floor(random() * 8999)::INTEGER)::TEXT, 4, '0');
    END IF;
    v_candidate := v_adj || v_animal || '-' || v_num;

    IF NOT EXISTS (
      SELECT 1 FROM public.players WHERE display_name = v_candidate
    ) THEN
      RETURN v_candidate;
    END IF;

    IF v_attempt >= 50 THEN
      RETURN v_adj || v_animal || '-' || substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 6);
    END IF;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_miner_callsign() FROM PUBLIC;

-- Lazily create a player record if it does not yet exist, with collision retry
CREATE OR REPLACE FUNCTION public.ensure_player(p_player_uid TEXT)
RETURNS public.players
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_player public.players%ROWTYPE;
  v_attempt INTEGER := 0;
BEGIN
  SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
  IF FOUND THEN
    RETURN v_player;
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    BEGIN
      INSERT INTO public.players (player_uid, display_name, total_meters)
      VALUES (p_player_uid, public.generate_miner_callsign(), 0)
      ON CONFLICT (player_uid) DO NOTHING;

      SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
      IF FOUND THEN
        RETURN v_player;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- display_name collision under concurrency; retry with a new callsign
      IF v_attempt >= 10 THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_player(TEXT) FROM PUBLIC;

-- Repeatable backfill of existing historical contributions into public.players
-- Computes exact SUM(delta_meters) per player_uid without touching world_state.
DO $$
DECLARE
  v_rec RECORD;
  v_player public.players%ROWTYPE;
BEGIN
  FOR v_rec IN
    SELECT
      c.player_uid,
      COALESCE(SUM(c.delta_meters), 0)::BIGINT AS total_accepted_meters,
      MIN(c.created_at) AS first_dig_at,
      MAX(c.created_at) AS last_dig_at
    FROM public.contributions AS c
    WHERE c.delta_meters > 0
    GROUP BY c.player_uid
  LOOP
    v_player := public.ensure_player(v_rec.player_uid);
    UPDATE public.players
    SET total_meters = v_rec.total_accepted_meters,
        created_at = LEAST(public.players.created_at, v_rec.first_dig_at),
        updated_at = GREATEST(public.players.updated_at, v_rec.last_dig_at)
    WHERE player_uid = v_rec.player_uid;
  END LOOP;
END;
$$;

-- Extend record_dig_raw to lazily create player, credit players.total_meters,
-- and return event + player metadata in the same atomic transaction.
DROP FUNCTION IF EXISTS public.record_dig_raw(TEXT, TEXT, INTEGER);

CREATE FUNCTION public.record_dig_raw(
  p_submission_id TEXT,
  p_player_uid TEXT,
  p_raw_power INTEGER
)
RETURNS TABLE (
  total_depth_meters BIGINT,
  updated_at TIMESTAMPTZ,
  accepted_raw_power INTEGER,
  accepted_delta_meters INTEGER,
  already_applied BOOLEAN,
  event_id UUID,
  event_created_at TIMESTAMPTZ,
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  player_total_meters BIGINT
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_max_depth CONSTANT BIGINT := 6371000;
  v_max_raw_power CONSTANT INTEGER := 1000000;
  v_existing public.contributions%ROWTYPE;
  v_world public.world_state%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_accepted_power INTEGER;
  v_accepted_meters INTEGER;
  v_event_id UUID;
  v_event_created_at TIMESTAMPTZ;
BEGIN
  IF p_raw_power IS NULL OR p_raw_power <= 0 OR p_raw_power > v_max_raw_power THEN
    RAISE EXCEPTION 'raw_power must be between 1 and %', v_max_raw_power USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_world
  FROM public.world_state
  WHERE id = 'earth'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'world_state row "earth" not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.contributions
  WHERE submission_id = p_submission_id;

  IF FOUND THEN
    IF v_existing.player_uid = p_player_uid
       AND v_existing.requested_raw_power IS NOT NULL
       AND v_existing.requested_raw_power = p_raw_power THEN
      SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
      RETURN QUERY
      SELECT
        v_world.total_depth_meters,
        v_world.updated_at,
        COALESCE(v_existing.accepted_raw_power, 0),
        v_existing.delta_meters,
        TRUE,
        v_existing.event_id,
        v_existing.created_at,
        v_player.public_player_id,
        v_player.display_name,
        v_player.country_code,
        COALESCE(v_player.total_meters, 0::BIGINT);
      RETURN;
    ELSE
      RAISE EXCEPTION 'Conflicting duplicate submission_id' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_world.total_depth_meters >= v_max_depth THEN
    RAISE EXCEPTION 'EXCAVATION_COMPLETE' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.accepted_raw_power, c.accepted_delta_meters
  INTO v_accepted_power, v_accepted_meters
  FROM public.compute_raw_power_excavation(v_world.total_depth_meters, p_raw_power) AS c;

  -- Insufficient raw power for 1 whole meter: do not create player or contribution
  IF v_accepted_meters <= 0 OR v_accepted_power <= 0 THEN
    SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
    RETURN QUERY
    SELECT
      v_world.total_depth_meters,
      v_world.updated_at,
      0,
      0,
      FALSE,
      NULL::UUID,
      NULL::TIMESTAMPTZ,
      v_player.public_player_id,
      v_player.display_name,
      v_player.country_code,
      COALESCE(v_player.total_meters, 0::BIGINT);
    RETURN;
  END IF;

  v_player := public.ensure_player(p_player_uid);

  UPDATE public.players
  SET total_meters = public.players.total_meters + v_accepted_meters,
      updated_at = now()
  WHERE player_uid = p_player_uid
  RETURNING * INTO v_player;

  INSERT INTO public.contributions (
    submission_id,
    player_uid,
    delta_meters,
    requested_delta_meters,
    requested_raw_power,
    accepted_raw_power
  )
  VALUES (
    p_submission_id,
    p_player_uid,
    v_accepted_meters,
    NULL,
    p_raw_power,
    v_accepted_power
  )
  RETURNING public.contributions.event_id, public.contributions.created_at
  INTO v_event_id, v_event_created_at;

  UPDATE public.world_state
  SET total_depth_meters = public.world_state.total_depth_meters + v_accepted_meters,
      updated_at = now()
  WHERE public.world_state.id = 'earth'
  RETURNING public.world_state.total_depth_meters, public.world_state.updated_at
  INTO v_world.total_depth_meters, v_world.updated_at;

  RETURN QUERY
  SELECT
    v_world.total_depth_meters,
    v_world.updated_at,
    v_accepted_power,
    v_accepted_meters,
    FALSE,
    v_event_id,
    v_event_created_at,
    v_player.public_player_id,
    v_player.display_name,
    v_player.country_code,
    v_player.total_meters;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig_raw(TEXT, TEXT, INTEGER) FROM PUBLIC;

-- Pre-flight fix #1: Restrict legacy record_dig (deltaMeters) so new legacy
-- submissions cannot bypass server-side geological resistance beyond Crust (1x).
DROP FUNCTION IF EXISTS public.record_dig(TEXT, TEXT, INTEGER);

CREATE FUNCTION public.record_dig(
  p_submission_id TEXT,
  p_player_uid TEXT,
  p_delta_meters INTEGER
)
RETURNS TABLE (
  total_depth_meters BIGINT,
  updated_at TIMESTAMPTZ,
  accepted_delta_meters INTEGER,
  already_applied BOOLEAN,
  event_id UUID,
  event_created_at TIMESTAMPTZ,
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  player_total_meters BIGINT
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_max_depth CONSTANT BIGINT := 6371000;
  v_existing public.contributions%ROWTYPE;
  v_world public.world_state%ROWTYPE;
  v_player public.players%ROWTYPE;
  v_accepted_power INTEGER;
  v_accepted_meters INTEGER;
  v_event_id UUID;
  v_event_created_at TIMESTAMPTZ;
BEGIN
  IF p_delta_meters IS NULL OR p_delta_meters <= 0 OR p_delta_meters > 10000 THEN
    RAISE EXCEPTION 'delta_meters must be between 1 and 10000' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_world
  FROM public.world_state
  WHERE id = 'earth'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'world_state row "earth" not found' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent reconciliation of an already-applied Phase 1 submission
  SELECT *
  INTO v_existing
  FROM public.contributions
  WHERE submission_id = p_submission_id;

  IF FOUND THEN
    IF v_existing.player_uid = p_player_uid
       AND v_existing.requested_raw_power IS NULL
       AND COALESCE(v_existing.requested_delta_meters, v_existing.delta_meters) = p_delta_meters THEN
      SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
      RETURN QUERY
      SELECT
        v_world.total_depth_meters,
        v_world.updated_at,
        v_existing.delta_meters,
        TRUE,
        v_existing.event_id,
        v_existing.created_at,
        v_player.public_player_id,
        v_player.display_name,
        v_player.country_code,
        COALESCE(v_player.total_meters, 0::BIGINT);
      RETURN;
    ELSE
      RAISE EXCEPTION 'Conflicting duplicate submission_id' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_world.total_depth_meters >= v_max_depth THEN
    RAISE EXCEPTION 'EXCAVATION_COMPLETE' USING ERRCODE = 'P0001';
  END IF;

  -- Block new legacy deltaMeters submissions once Earth has passed Crust (1x)
  -- so legacy payloads can never bypass Mantle/Core geological resistance.
  IF v_world.total_depth_meters >= 35000 THEN
    RAISE EXCEPTION 'LEGACY_PATH_DISABLED' USING ERRCODE = 'P0003';
  END IF;

  -- Inside Crust (1x), apply server-side boundary resistance in case the batch crosses 35,000 m
  SELECT c.accepted_raw_power, c.accepted_delta_meters
  INTO v_accepted_power, v_accepted_meters
  FROM public.compute_raw_power_excavation(v_world.total_depth_meters, p_delta_meters) AS c;

  IF v_accepted_meters <= 0 THEN
    SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
    RETURN QUERY
    SELECT
      v_world.total_depth_meters,
      v_world.updated_at,
      0,
      FALSE,
      NULL::UUID,
      NULL::TIMESTAMPTZ,
      v_player.public_player_id,
      v_player.display_name,
      v_player.country_code,
      COALESCE(v_player.total_meters, 0::BIGINT);
    RETURN;
  END IF;

  v_player := public.ensure_player(p_player_uid);

  UPDATE public.players
  SET total_meters = public.players.total_meters + v_accepted_meters,
      updated_at = now()
  WHERE player_uid = p_player_uid
  RETURNING * INTO v_player;

  INSERT INTO public.contributions (
    submission_id,
    player_uid,
    delta_meters,
    requested_delta_meters,
    requested_raw_power,
    accepted_raw_power
  )
  VALUES (
    p_submission_id,
    p_player_uid,
    v_accepted_meters,
    p_delta_meters,
    NULL,
    v_accepted_power
  )
  RETURNING public.contributions.event_id, public.contributions.created_at
  INTO v_event_id, v_event_created_at;

  UPDATE public.world_state
  SET total_depth_meters = public.world_state.total_depth_meters + v_accepted_meters,
      updated_at = now()
  WHERE public.world_state.id = 'earth'
  RETURNING public.world_state.total_depth_meters, public.world_state.updated_at
  INTO v_world.total_depth_meters, v_world.updated_at;

  RETURN QUERY
  SELECT
    v_world.total_depth_meters,
    v_world.updated_at,
    v_accepted_meters,
    FALSE,
    v_event_id,
    v_event_created_at,
    v_player.public_player_id,
    v_player.display_name,
    v_player.country_code,
    v_player.total_meters;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig(TEXT, TEXT, INTEGER) FROM PUBLIC;

-- Profile RPCs (authenticated backend service_role only)
CREATE OR REPLACE FUNCTION public.get_player_profile(p_player_uid TEXT)
RETURNS TABLE (
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  total_meters BIGINT,
  reroll_cooldown_seconds INTEGER
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_player public.players%ROWTYPE;
  v_elapsed DOUBLE PRECISION;
  v_remaining INTEGER := 0;
BEGIN
  SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_player.last_reroll_at IS NOT NULL THEN
    v_elapsed := EXTRACT(EPOCH FROM (now() - v_player.last_reroll_at));
    v_remaining := GREATEST(0, CEIL(60.0 - v_elapsed)::INTEGER);
  END IF;

  RETURN QUERY
  SELECT
    v_player.public_player_id,
    v_player.display_name,
    v_player.country_code,
    v_player.total_meters,
    v_remaining;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_player_profile(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.reroll_player_callsign(p_player_uid TEXT)
RETURNS TABLE (
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  total_meters BIGINT,
  reroll_cooldown_seconds INTEGER
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_player public.players%ROWTYPE;
  v_elapsed DOUBLE PRECISION;
  v_remaining INTEGER;
  v_new_name TEXT;
  v_attempt INTEGER := 0;
BEGIN
  v_player := public.ensure_player(p_player_uid);

  SELECT * INTO v_player FROM public.players WHERE player_uid = p_player_uid FOR UPDATE;

  IF v_player.last_reroll_at IS NOT NULL THEN
    v_elapsed := EXTRACT(EPOCH FROM (now() - v_player.last_reroll_at));
    IF v_elapsed < 60.0 THEN
      v_remaining := GREATEST(1, CEIL(60.0 - v_elapsed)::INTEGER);
      RAISE EXCEPTION 'REROLL_COOLDOWN:%', v_remaining USING ERRCODE = 'P0004';
    END IF;
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_new_name := public.generate_miner_callsign();
    IF v_new_name = v_player.display_name AND v_attempt < 5 THEN
      CONTINUE;
    END IF;

    BEGIN
      UPDATE public.players
      SET display_name = v_new_name,
          last_reroll_at = now(),
          updated_at = now()
      WHERE player_uid = p_player_uid
      RETURNING * INTO v_player;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 10 THEN
        RAISE;
      END IF;
    END;
  END LOOP;

  RETURN QUERY
  SELECT
    v_player.public_player_id,
    v_player.display_name,
    v_player.country_code,
    v_player.total_meters,
    60;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reroll_player_callsign(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.update_player_country(
  p_player_uid TEXT,
  p_country_code TEXT
)
RETURNS TABLE (
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  total_meters BIGINT,
  reroll_cooldown_seconds INTEGER
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_player public.players%ROWTYPE;
  v_elapsed DOUBLE PRECISION;
  v_remaining INTEGER := 0;
BEGIN
  v_player := public.ensure_player(p_player_uid);

  UPDATE public.players
  SET country_code = p_country_code,
      updated_at = now()
  WHERE player_uid = p_player_uid
  RETURNING * INTO v_player;

  IF v_player.last_reroll_at IS NOT NULL THEN
    v_elapsed := EXTRACT(EPOCH FROM (now() - v_player.last_reroll_at));
    v_remaining := GREATEST(0, CEIL(60.0 - v_elapsed)::INTEGER);
  END IF;

  RETURN QUERY
  SELECT
    v_player.public_player_id,
    v_player.display_name,
    v_player.country_code,
    v_player.total_meters,
    v_remaining;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_player_country(TEXT, TEXT) FROM PUBLIC;

-- Public community read RPCs (strictly zero player_uid or submission_id exposure)
CREATE OR REPLACE FUNCTION public.get_community_leaderboard()
RETURNS TABLE (
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  total_meters BIGINT,
  total_unique_diggers BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH counts AS (
    SELECT COUNT(*)::BIGINT AS total_diggers
    FROM public.players
    WHERE total_meters > 0
  ),
  top10 AS (
    SELECT
      p.public_player_id,
      p.display_name,
      p.country_code,
      p.total_meters
    FROM public.players AS p
    WHERE p.total_meters > 0
    ORDER BY p.total_meters DESC, p.created_at ASC, p.public_player_id ASC
    LIMIT 10
  )
  SELECT
    t.public_player_id,
    t.display_name,
    t.country_code,
    t.total_meters,
    c.total_diggers AS total_unique_diggers
  FROM top10 AS t
  CROSS JOIN counts AS c;
$$;

REVOKE EXECUTE ON FUNCTION public.get_community_leaderboard() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.get_recent_activity()
RETURNS TABLE (
  event_id UUID,
  public_player_id UUID,
  display_name TEXT,
  country_code TEXT,
  delta_meters INTEGER,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    c.event_id,
    p.public_player_id,
    p.display_name,
    p.country_code,
    c.delta_meters,
    c.created_at
  FROM public.contributions AS c
  INNER JOIN public.players AS p ON p.player_uid = c.player_uid
  WHERE c.delta_meters > 0
  ORDER BY c.created_at DESC, c.event_id DESC
  LIMIT 10;
$$;

REVOKE EXECUTE ON FUNCTION public.get_recent_activity() FROM PUBLIC;

-- Read-only integrity verification helper (compares world_state vs contributions vs players)
CREATE OR REPLACE FUNCTION public.verify_player_totals_integrity()
RETURNS TABLE (
  world_depth BIGINT,
  sum_contributions BIGINT,
  sum_players BIGINT,
  total_players BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    (SELECT total_depth_meters FROM public.world_state WHERE id = 'earth')::BIGINT AS world_depth,
    (SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions WHERE delta_meters > 0)::BIGINT AS sum_contributions,
    (SELECT COALESCE(SUM(total_meters), 0) FROM public.players)::BIGINT AS sum_players,
    (SELECT COUNT(*) FROM public.players WHERE total_meters > 0)::BIGINT AS total_players;
$$;

REVOKE EXECUTE ON FUNCTION public.verify_player_totals_integrity() FROM PUBLIC;
