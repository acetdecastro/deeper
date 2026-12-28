ALTER TABLE public.contributions
  ADD COLUMN IF NOT EXISTS requested_delta_meters INTEGER;

UPDATE public.contributions
SET requested_delta_meters = delta_meters
WHERE requested_delta_meters IS NULL;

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
  already_applied BOOLEAN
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
  v_remaining BIGINT;
  v_accepted INTEGER;
BEGIN
  IF p_delta_meters IS NULL OR p_delta_meters <= 0 OR p_delta_meters > 10000 THEN
    RAISE EXCEPTION 'delta_meters must be between 1 and 10000' USING ERRCODE = '22023';
  END IF;

  -- Lock earth row first to serialize concurrent contributions and depth cap checks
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
       AND COALESCE(v_existing.requested_delta_meters, v_existing.delta_meters) = p_delta_meters THEN
      RETURN QUERY
      SELECT v_world.total_depth_meters, v_world.updated_at, v_existing.delta_meters, TRUE;
      RETURN;
    ELSE
      RAISE EXCEPTION 'Conflicting duplicate submission_id' USING ERRCODE = '23505';
    END IF;
  END IF;

  -- Enforce 6,371,000 m Earth depth cap
  v_remaining := GREATEST(0, v_max_depth - v_world.total_depth_meters);
  IF v_remaining <= 0 THEN
    RAISE EXCEPTION 'EXCAVATION_COMPLETE' USING ERRCODE = 'P0001';
  END IF;

  v_accepted := LEAST(p_delta_meters, v_remaining)::INTEGER;

  INSERT INTO public.contributions (
    submission_id,
    player_uid,
    delta_meters,
    requested_delta_meters
  )
  VALUES (
    p_submission_id,
    p_player_uid,
    v_accepted,
    p_delta_meters
  );

  UPDATE public.world_state
  SET total_depth_meters = public.world_state.total_depth_meters + v_accepted,
      updated_at = now()
  WHERE public.world_state.id = 'earth'
  RETURNING public.world_state.total_depth_meters, public.world_state.updated_at
  INTO v_world.total_depth_meters, v_world.updated_at;

  RETURN QUERY
  SELECT v_world.total_depth_meters, v_world.updated_at, v_accepted, FALSE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig(TEXT, TEXT, INTEGER) FROM PUBLIC;
