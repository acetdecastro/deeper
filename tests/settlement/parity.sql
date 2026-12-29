-- This whole fixture runs inside a rolled-back transaction in networkless Docker.
-- Pin the monotonic floor above wall time, with exact integer ms offsets.
CREATE FUNCTION test_fresh() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM pg_temp.disposable_parity;
  TRUNCATE economy.receipts,economy.members,economy.budgets;
  ALTER TABLE public.world_state DISABLE TRIGGER guard_world;
  UPDATE public.world_state SET depth_ticks=0,total_depth_meters=0,clock_ms=4000000000000,
    active_count=0,unique_count=0,peak=1,anchor_ms=4000000000000;
  ALTER TABLE public.world_state ENABLE TRIGGER guard_world;
END $$;
CREATE FUNCTION test_send(u text,k text,n int,t bigint)
RETURNS TABLE(applied int,deferred int,score bigint,depth_ticks bigint,
  members bigint,scale numeric,peak int,anchor bigint,gain bigint) LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.world_state SET clock_ms=4000000000000+t;
  PERFORM public.settle_v1(u,2,k,n,NULL);
  RETURN QUERY SELECT r.applied,r.deferred,b.score,w.depth_ticks,r.members,r.scale,
    w.peak,w.anchor_ms-4000000000000,r.after_ticks-r.before_ticks
    FROM public.world_state w,economy.receipts r,economy.budgets b
    WHERE r.submission_id=k AND b.uid=u;
END $$;
SELECT test_fresh();
