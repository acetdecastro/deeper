-- Disposable legacy fixture. Exercise real receipts, not a simulated conversion.
DO $$
DECLARE
  sid uuid := gen_random_uuid();
  r jsonb;
BEGIN
  IF public.playtest_lease('miner','acquire',sid,null,100,1) <> 'OK' THEN RAISE EXCEPTION 'lease'; END IF;
  UPDATE public.world_state SET total_depth_meters=2899997;
  r := public.playtest_record_dig_raw('cross','miner',500,null,sid,1);
  IF NOT r @> '{"total_depth_meters":2900000,"accepted_delta_meters":3,"accepted_raw_power":30,"rejected_raw_power":0,"already_applied":false}' THEN
    RAISE EXCEPTION 'crossing %',r;
  END IF;
  IF public.playtest_record_dig_raw('cross','miner',500,null,sid,1) IS DISTINCT FROM
     (r || '{"already_applied":true}'::jsonb) THEN RAISE EXCEPTION 'replay'; END IF;
  BEGIN
    PERFORM public.playtest_record_dig_raw('cross','miner',30,null,sid,1);
    RAISE EXCEPTION 'changed amount accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  r := public.playtest_record_dig_raw('late','miner',1000,null,sid,1);
  IF NOT r @> '{"total_depth_meters":2900000,"accepted_delta_meters":0,"accepted_raw_power":0,"rejected_raw_power":0,"already_applied":false}' OR
    public.playtest_record_dig_raw('late','miner',1000,null,sid,1) IS DISTINCT FROM
      (r || '{"already_applied":true}'::jsonb) THEN RAISE EXCEPTION 'late %',r; END IF;
  IF (SELECT count(*) FROM public.contributions)<>1 OR
     (SELECT count(*) FROM public.dig_zero_receipts)<>1 OR
     (SELECT total_meters FROM public.players WHERE player_uid='miner') IS DISTINCT FROM 3::bigint
    THEN RAISE EXCEPTION 'duplicate credit'; END IF;
  UPDATE public.world_state SET total_depth_meters=0, legacy_round=2;
  BEGIN
    PERFORM public.playtest_record_dig_raw('old','miner',1,null,sid,1);
    RAISE EXCEPTION 'stale client';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.record_dig_raw('legacy','miner',1,null);
    RAISE EXCEPTION 'obsolete server';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF public.playtest_lease('miner','acquire',sid,null,100,2)<>'OK' THEN RAISE EXCEPTION 'new lease'; END IF;
  UPDATE public.world_state SET total_depth_meters=2899999;
  r := public.playtest_record_dig_raw('last','miner',1000,null,sid,2);
  IF NOT r @> '{"total_depth_meters":2900000,"accepted_delta_meters":1,"accepted_raw_power":10}' THEN RAISE EXCEPTION 'last metre %',r; END IF;
END $$;
