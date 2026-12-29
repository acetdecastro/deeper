-- Restricted RPCs below are the only bridge into the private ledger.
-- Explicit allowlists keep owner-only fields out of shared projections.
CREATE FUNCTION economy.world(w public.world_state) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',w.id,'worldGeneration',w.world_generation,
   'contractVersion',CASE WHEN w.world_generation=1 THEN 0 ELSE 1 END,
   'depthTicks',w.depth_ticks::text,'total_depth_meters',w.total_depth_meters,
   'worldRevision',w.world_revision::text,'updated_at',w.updated_at,
   'phase',CASE WHEN w.total_depth_meters=6371000 THEN 'closed' ELSE 'open' END)
$$;

CREATE FUNCTION economy.snapshot(w public.world_state, owner_uid text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('world',economy.world(w),
   'profile',(SELECT jsonb_build_object(
     'publicPlayerId',p.public_player_id,'displayName',p.display_name,'countryCode',p.country_code,
     'rerollCooldownSeconds',coalesce(greatest(0,ceil(60-extract(epoch FROM now()-p.last_reroll_at))),0),
     'historicalMeters',p.total_meters::text,'expeditionDigPower',coalesce(b.score,0)::text,
     'lifetimeDigPower',p.verified_power::text,'positiveSessions',p.positive_sessions::text,
     'accountRevision',p.account_revision::text)
    FROM public.players p LEFT JOIN economy.budgets b ON b.uid=p.player_uid AND b.generation=w.world_generation
    WHERE p.player_uid=owner_uid),
   'budget',(SELECT jsonb_build_object('verified',b.lifetime_raw_power::text,
      'manual',b.manual_credit,'rig',b.drone_credit,'creditAt',b.credit_at,'revision',b.revision::text)
    FROM economy.budgets b WHERE b.uid=owner_uid AND b.generation=w.world_generation))
$$;

CREATE FUNCTION economy.disposition(r economy.receipts) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path='' AS $$
 SELECT jsonb_build_object('submissionId',r.submission_id,'worldGeneration',r.generation,
   'contractVersion',r.contract,'kind',r.kind,'requestedRawPower',r.requested,
   'appliedRawPower',r.applied,'surplusRawPower',r.surplus,'deferredRawPower',r.deferred,
   'verifiedRawPower',r.applied+r.surplus,'claimId',r.claim_id,'eventId',r.event_id,
   'deltaTicks',(r.after_ticks-r.before_ticks)::text,'settledMs',r.settled_ms::text,
   'receiptRevision',r.revision::text)
$$;

CREATE FUNCTION public.settle_v1(p_uid text,p_generation integer,p_id text,p_raw integer,p_auth bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  w public.world_state;
  g economy.expeditions;
  b economy.budgets;
  r economy.receipts;
  t bigint; settled timestamptz; created timestamptz;
  credit record; verified integer; removed bigint;
  prior bigint; quote numeric; observed integer; mined record; applied_raw integer:=0;
BEGIN
  IF nullif(trim(p_uid),'') IS NULL OR nullif(trim(p_id),'') IS NULL OR length(p_id)>128
     OR p_raw IS NULL OR p_raw NOT BETWEEN 1 AND 1000000 OR p_generation IS NULL THEN
    RAISE EXCEPTION 'Invalid settlement' USING ERRCODE='22023';
  END IF;
  SELECT * INTO STRICT w FROM public.world_state WHERE id='earth' FOR UPDATE;
  SELECT * INTO r FROM economy.receipts WHERE submission_id=p_id;
  IF FOUND THEN
    IF r.uid<>p_uid OR r.generation<>p_generation OR r.requested<>p_raw THEN
      RAISE EXCEPTION 'Conflict' USING ERRCODE='23505';
    END IF;
    RETURN economy.snapshot(w,p_uid)||jsonb_build_object('alreadyApplied',true,'receipt',economy.disposition(r));
  END IF;
  IF EXISTS(SELECT FROM public.contributions WHERE submission_id=p_id)
    OR EXISTS(SELECT FROM public.dig_zero_receipts WHERE submission_id=p_id) THEN
    RAISE EXCEPTION 'Conflict' USING ERRCODE='23505';
  END IF;
  SELECT * INTO STRICT g FROM economy.expeditions WHERE generation=w.world_generation FOR SHARE;
  IF g.contract<>1 OR g.generation<>p_generation OR g.archived_ticks IS NOT NULL THEN
    RAISE EXCEPTION 'REFRESH_REQUIRED:%',w.world_generation USING ERRCODE='P0005';
  END IF;
  IF w.depth_ticks=3420404580352000 THEN RAISE EXCEPTION 'Closed' USING ERRCODE='P0006'; END IF;
  IF NOT g.writable THEN RAISE EXCEPTION 'Paused' USING ERRCODE='P0007'; END IF;

  INSERT INTO economy.budgets(generation,uid) VALUES(p_generation,p_uid) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT b FROM economy.budgets WHERE generation=p_generation AND uid=p_uid FOR UPDATE;
  settled:=greatest(clock_timestamp(),b.credit_at,to_timestamp(w.clock_ms/1000.0));
  t:=floor(extract(epoch FROM settled)*1000);
  IF t<g.opened_ms THEN RAISE EXCEPTION 'Invalid opening'; END IF;
  SELECT created_at INTO created FROM public.players WHERE player_uid=p_uid;
  SELECT * INTO credit FROM economy.allowance(b,settled,g.opened_ms,created,p_auth);
  verified:=least(p_raw,floor(credit.manual+credit.drone)::integer);
  prior:=w.depth_ticks;
  IF verified>0 THEN
    DELETE FROM economy.members WHERE generation=p_generation AND positive_ms<=t-86400000;
    GET DIAGNOSTICS removed=ROW_COUNT;
    UPDATE economy.members SET positive_ms=t WHERE generation=p_generation AND uid=p_uid;
    IF NOT FOUND THEN
      INSERT INTO economy.members VALUES(p_generation,p_uid,t);
      w.active_count:=w.active_count+1;
    END IF;
    w.active_count:=w.active_count-removed;
    IF b.score=0 THEN w.unique_count:=w.unique_count+1; END IF;
    observed:=least(w.active_count,50000);
    quote:=economy.population(w.peak,t-w.anchor_ms,w.active_count);
    IF quote=observed*1e24 THEN w.peak:=observed; w.anchor_ms:=t; END IF;
    SELECT * INTO mined FROM economy.excavate(prior,verified,quote);
    applied_raw:=mined.applied;
    UPDATE economy.budgets SET
      score=score+mined.applied,lifetime_raw_power=lifetime_raw_power+verified,
      manual_credit=greatest(0,credit.manual-verified),
      drone_credit=greatest(0,credit.drone-greatest(0,verified-credit.manual)),
      credit_at=settled,revision=revision+1
      WHERE generation=p_generation AND uid=p_uid;
    PERFORM public.ensure_player(p_uid);
    UPDATE public.players SET verified_power=verified_power+verified,account_revision=account_revision+1,
      positive_sessions=positive_sessions+CASE WHEN last_positive_ms IS NULL OR t-last_positive_ms>=1800000 THEN 1 ELSE 0 END,
      last_positive_ms=t,updated_at=settled WHERE player_uid=p_uid;
    UPDATE public.world_state SET depth_ticks=mined.depth,total_depth_meters=mined.depth/536870912,
      peak=w.peak,anchor_ms=w.anchor_ms,active_count=w.active_count,unique_count=w.unique_count,
      clock_ms=t,world_revision=world_revision+1,updated_at=settled WHERE id='earth' RETURNING * INTO w;
  ELSE
    -- Advance only the private serialization clock. Do not refresh a membership.
    UPDATE public.world_state SET clock_ms=t WHERE id='earth';
  END IF;
  INSERT INTO economy.receipts(submission_id,generation,uid,requested,applied,surplus,deferred,
    claim_id,event_id,settled_ms,before_ticks,after_ticks,members,scale)
  VALUES(p_id,p_generation,p_uid,p_raw,applied_raw,
    verified-applied_raw,p_raw-verified,
    CASE WHEN verified<p_raw THEN gen_random_uuid() END,CASE WHEN verified>0 THEN gen_random_uuid() END,
    t,prior,w.depth_ticks,CASE WHEN verified>0 THEN w.active_count END,quote) RETURNING * INTO r;
  RETURN economy.snapshot(w,p_uid)||jsonb_build_object('alreadyApplied',false,'receipt',economy.disposition(r));
END $$;
REVOKE ALL ON FUNCTION public.settle_v1 FROM PUBLIC;

CREATE FUNCTION public.read_v1(p_view text,p_uid text DEFAULT NULL,p_id text DEFAULT NULL,
  p_generation integer DEFAULT NULL,p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.world_state; result jsonb; item jsonb;
BEGIN
  SELECT * INTO STRICT w FROM public.world_state WHERE id='earth';
  result:=jsonb_build_object('world',economy.world(w));
  IF p_view='world' THEN RETURN result; END IF;
  IF p_view='community' THEN
    RETURN result||jsonb_build_object('totalUniqueDiggers',w.unique_count::text,
      'leaderboard',(SELECT coalesce(jsonb_agg(row_to_json(l)),'[]') FROM (
        SELECT p.public_player_id AS "publicPlayerId",p.display_name AS "displayName",
          p.country_code AS "countryCode",b.score::text AS "expeditionDigPower",
          rank() OVER (ORDER BY b.score DESC)::text AS rank
        FROM economy.budgets b JOIN public.players p ON b.uid=p.player_uid
        WHERE b.generation=w.world_generation AND b.score>0
        ORDER BY b.score DESC,p.public_player_id LIMIT 20) l),
      'recentActivity',(SELECT coalesce(jsonb_agg(row_to_json(a)),'[]') FROM (
        SELECT p.public_player_id AS "publicPlayerId",p.display_name AS "displayName",
          p.country_code AS "countryCode",r.event_id AS "eventId",r.applied AS "appliedDigPower",
          r.settled_ms::text AS "settledMs"
        FROM economy.receipts r JOIN public.players p ON r.uid=p.player_uid
        WHERE r.generation=w.world_generation AND r.applied>0 ORDER BY r.revision DESC LIMIT 20) a));
  END IF;
  IF nullif(trim(p_uid),'') IS NULL THEN RAISE EXCEPTION 'Owner required'; END IF;
  result:=economy.snapshot(w,p_uid);
  IF p_view='profile' THEN RETURN result; END IF;
  IF p_view='receipts' THEN
    SELECT economy.disposition(r) INTO item FROM economy.receipts r
      WHERE r.uid=p_uid AND r.generation=p_generation AND r.submission_id=p_id;
    RETURN result||jsonb_build_object('receipt',item,'receiptPhase',
      CASE WHEN p_generation<>w.world_generation THEN 'archived'
           ELSE result->'world'->>'phase' END);
  END IF;
  IF p_view='history' THEN
    RETURN result||jsonb_build_object('receipts',(SELECT coalesce(jsonb_agg(h.item),'[]') FROM (
      SELECT economy.disposition(r) AS item FROM economy.receipts r
      WHERE r.uid=p_uid AND (p_before IS NULL OR r.revision<p_before)
      ORDER BY r.revision DESC LIMIT 50) h));
  END IF;
  RAISE EXCEPTION 'Unknown view';
END $$;
REVOKE ALL ON FUNCTION public.read_v1 FROM PUBLIC;

-- Keep the existing metadata implementation and cooldown in one place.
ALTER FUNCTION public.update_player_country(text,text) SET SCHEMA economy;
ALTER FUNCTION public.reroll_player_callsign(text) SET SCHEMA economy;

CREATE FUNCTION public.update_player_country(p_player_uid text,p_country_code text)
RETURNS TABLE(public_player_id uuid,display_name text,country_code text,total_meters bigint,reroll_cooldown_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (SELECT world_generation FROM public.world_state WHERE id='earth' FOR SHARE) IS DISTINCT FROM 1
    THEN RAISE EXCEPTION 'REFRESH_REQUIRED' USING ERRCODE='P0005'; END IF;
  RETURN QUERY SELECT * FROM economy.update_player_country(p_player_uid,p_country_code);
END $$;
REVOKE ALL ON FUNCTION public.update_player_country FROM PUBLIC;

CREATE FUNCTION public.reroll_player_callsign(p_player_uid text)
RETURNS TABLE(public_player_id uuid,display_name text,country_code text,total_meters bigint,reroll_cooldown_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (SELECT world_generation FROM public.world_state WHERE id='earth' FOR SHARE) IS DISTINCT FROM 1
    THEN RAISE EXCEPTION 'REFRESH_REQUIRED' USING ERRCODE='P0005'; END IF;
  RETURN QUERY SELECT * FROM economy.reroll_player_callsign(p_player_uid);
END $$;
REVOKE ALL ON FUNCTION public.reroll_player_callsign FROM PUBLIC;

CREATE FUNCTION public.edit_v1(p_uid text,p_generation integer,p_action text,p_country text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.world_state;
BEGIN
  SELECT * INTO STRICT w FROM public.world_state WHERE id='earth' FOR UPDATE;
  IF w.world_generation=1 OR w.world_generation IS DISTINCT FROM p_generation THEN
    RAISE EXCEPTION 'REFRESH_REQUIRED:%',w.world_generation USING ERRCODE='P0005';
  END IF;
  IF NOT EXISTS (SELECT FROM economy.expeditions WHERE generation=p_generation AND writable FOR SHARE)
    THEN RAISE EXCEPTION 'Paused' USING ERRCODE='P0007'; END IF;
  IF nullif(trim(p_uid),'') IS NULL THEN RAISE EXCEPTION 'Owner required'; END IF;
  IF p_action='reroll' THEN PERFORM economy.reroll_player_callsign(p_uid);
  ELSIF p_action='set_country' THEN PERFORM economy.update_player_country(p_uid,p_country);
  ELSE RAISE EXCEPTION 'Invalid action'; END IF;
  UPDATE public.players SET account_revision=account_revision+1 WHERE player_uid=p_uid;
  UPDATE public.world_state SET world_revision=world_revision+1 WHERE id='earth' RETURNING * INTO w;
  RETURN economy.snapshot(w,p_uid);
END $$;
REVOKE ALL ON FUNCTION public.edit_v1 FROM PUBLIC;

-- Refuse new legacy work even if the new generation is already closed.
-- Otherwise legacy callers might interpret "complete" as permission to clear an ID.
ALTER FUNCTION public.record_dig_raw(text,text,integer,bigint) SET SCHEMA economy;
CREATE FUNCTION public.record_dig_raw(
  p_submission_id text,p_player_uid text,p_raw_power integer,p_auth_time bigint DEFAULT NULL
) RETURNS TABLE(total_depth_meters bigint,updated_at timestamptz,accepted_raw_power integer,
    rejected_raw_power integer,accepted_delta_meters integer,already_applied boolean,event_id uuid,
    event_created_at timestamptz,public_player_id uuid,display_name text,country_code text,player_total_meters bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (SELECT world_generation FROM public.world_state WHERE id='earth' FOR UPDATE) IS DISTINCT FROM 1
     AND NOT EXISTS(SELECT FROM public.contributions WHERE submission_id=p_submission_id)
     AND NOT EXISTS(SELECT FROM public.dig_zero_receipts WHERE submission_id=p_submission_id)
  THEN RAISE EXCEPTION 'REFRESH_REQUIRED' USING ERRCODE='P0005'; END IF;
  RETURN QUERY SELECT * FROM economy.record_dig_raw(p_submission_id,p_player_uid,p_raw_power,p_auth_time);
END $$;
REVOKE ALL ON FUNCTION public.record_dig_raw FROM PUBLIC;

-- Preserve explicit legacy EXECUTE grants without exposing the private schema.
DO $$
DECLARE a record;
BEGIN
  FOR a IN SELECT DISTINCT p.proname,r.rolname
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    CROSS JOIN LATERAL aclexplode(p.proacl) x JOIN pg_roles r ON r.oid=x.grantee
    WHERE n.nspname='economy' AND x.grantee<>p.proowner AND x.privilege_type='EXECUTE'
      AND p.proname IN ('record_dig_raw','reroll_player_callsign','update_player_country')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I TO %I',a.proname,a.rolname);
  END LOOP;
END $$;
