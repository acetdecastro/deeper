-- Phase 2B.1: Restrict legacy public.record_dig (deltaMeters) strictly to
-- idempotent reconciliation of already-applied historical submissions.
-- New unseen deltaMeters submissions are rejected so all new excavations go
-- through server-authoritative rawPower (public.record_dig_raw).

CREATE OR REPLACE FUNCTION public.record_dig(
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
  v_existing public.contributions%ROWTYPE;
  v_world public.world_state%ROWTYPE;
  v_player public.players%ROWTYPE;
BEGIN
  IF p_delta_meters IS NULL OR p_delta_meters <= 0 OR p_delta_meters > 10000 THEN
    RAISE EXCEPTION 'delta_meters must be between 1 and 10000' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_world
  FROM public.world_state
  WHERE id = 'earth';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'world_state row "earth" not found' USING ERRCODE = 'P0002';
  END IF;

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

  -- Reject any previously unseen legacy deltaMeters submission
  RAISE EXCEPTION 'LEGACY_PATH_DISABLED' USING ERRCODE = 'P0003';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig(TEXT, TEXT, INTEGER) FROM PUBLIC;
