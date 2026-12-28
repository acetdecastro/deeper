ALTER TABLE public.contributions
  ADD COLUMN IF NOT EXISTS requested_raw_power INTEGER,
  ADD COLUMN IF NOT EXISTS accepted_raw_power INTEGER;

CREATE OR REPLACE FUNCTION public.compute_raw_power_excavation(
  p_start_depth BIGINT,
  p_raw_power INTEGER
)
RETURNS TABLE (
  accepted_raw_power INTEGER,
  accepted_delta_meters INTEGER
)
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_max_depth CONSTANT BIGINT := 6371000;
  v_depth BIGINT := GREATEST(0, LEAST(COALESCE(p_start_depth, 0), v_max_depth));
  v_remaining_power BIGINT := GREATEST(0, COALESCE(p_raw_power, 0));
  v_consumed_power BIGINT := 0;
  v_total_meters BIGINT := 0;
  v_layer_end BIGINT;
  v_resistance BIGINT;
  v_meters_left BIGINT;
  v_affordable_meters BIGINT;
  v_step_meters BIGINT;
  v_step_power BIGINT;
BEGIN
  WHILE v_remaining_power > 0 AND v_depth < v_max_depth LOOP
    IF v_depth < 35000 THEN
      v_layer_end := 35000;
      v_resistance := 1;
    ELSIF v_depth < 2900000 THEN
      v_layer_end := 2900000;
      v_resistance := 10;
    ELSE
      v_layer_end := v_max_depth;
      v_resistance := 100;
    END IF;

    v_meters_left := v_layer_end - v_depth;
    v_affordable_meters := v_remaining_power / v_resistance;

    IF v_affordable_meters <= 0 THEN
      EXIT;
    END IF;

    v_step_meters := LEAST(v_meters_left, v_affordable_meters);
    v_step_power := v_step_meters * v_resistance;

    v_depth := v_depth + v_step_meters;
    v_total_meters := v_total_meters + v_step_meters;
    v_consumed_power := v_consumed_power + v_step_power;
    v_remaining_power := v_remaining_power - v_step_power;
  END LOOP;

  RETURN QUERY
  SELECT v_consumed_power::INTEGER, v_total_meters::INTEGER;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.compute_raw_power_excavation(BIGINT, INTEGER) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.record_dig_raw(
  p_submission_id TEXT,
  p_player_uid TEXT,
  p_raw_power INTEGER
)
RETURNS TABLE (
  total_depth_meters BIGINT,
  updated_at TIMESTAMPTZ,
  accepted_raw_power INTEGER,
  accepted_delta_meters INTEGER,
  already_applied BOOLEAN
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
  v_accepted_power INTEGER;
  v_accepted_meters INTEGER;
BEGIN
  IF p_raw_power IS NULL OR p_raw_power <= 0 OR p_raw_power > v_max_raw_power THEN
    RAISE EXCEPTION 'raw_power must be between 1 and %', v_max_raw_power USING ERRCODE = '22023';
  END IF;

  -- Lock earth row first to serialize concurrent contributions and layer boundary checks
  SELECT *
  INTO v_world
  FROM public.world_state
  WHERE id = 'earth'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'world_state row "earth" not found' USING ERRCODE = 'P0002';
  END IF;

  -- Check for an existing submission with the same submission_id
  SELECT *
  INTO v_existing
  FROM public.contributions
  WHERE submission_id = p_submission_id;

  IF FOUND THEN
    IF v_existing.player_uid = p_player_uid
       AND v_existing.requested_raw_power IS NOT NULL
       AND v_existing.requested_raw_power = p_raw_power THEN
      RETURN QUERY
      SELECT
        v_world.total_depth_meters,
        v_world.updated_at,
        COALESCE(v_existing.accepted_raw_power, 0),
        v_existing.delta_meters,
        TRUE;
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

  -- Insufficient raw power to excavate 1 whole meter at current resistance:
  -- do not consume power or create a contribution row.
  IF v_accepted_meters <= 0 OR v_accepted_power <= 0 THEN
    RETURN QUERY
    SELECT v_world.total_depth_meters, v_world.updated_at, 0, 0, FALSE;
    RETURN;
  END IF;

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
  );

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
    FALSE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig_raw(TEXT, TEXT, INTEGER) FROM PUBLIC;
