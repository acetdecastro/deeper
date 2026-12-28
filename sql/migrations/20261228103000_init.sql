CREATE TABLE public.world_state (
  id TEXT PRIMARY KEY DEFAULT 'earth',
  total_depth_meters BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.world_state (id, total_depth_meters)
VALUES ('earth', 0)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.world_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.contributions (
  submission_id TEXT PRIMARY KEY,
  player_uid TEXT NOT NULL,
  delta_meters INTEGER NOT NULL CHECK (delta_meters > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX contributions_player_uid_idx ON public.contributions (player_uid);

ALTER TABLE public.contributions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.record_dig(
  p_submission_id TEXT,
  p_player_uid TEXT,
  p_delta_meters INTEGER
)
RETURNS TABLE (
  total_depth_meters BIGINT,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_delta_meters <= 0 THEN
    RAISE EXCEPTION 'delta_meters must be positive' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.contributions (submission_id, player_uid, delta_meters)
  VALUES (p_submission_id, p_player_uid, p_delta_meters);

  RETURN QUERY
  UPDATE public.world_state
  SET total_depth_meters = public.world_state.total_depth_meters + p_delta_meters,
      updated_at = now()
  WHERE public.world_state.id = 'earth'
  RETURNING public.world_state.total_depth_meters, public.world_state.updated_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_dig(TEXT, TEXT, INTEGER) FROM PUBLIC;
