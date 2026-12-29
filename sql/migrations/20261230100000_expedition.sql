-- Run in a single transaction as migration owner. Only generation 1 exists
-- after installation. Never expose the economy schema to PostgREST.
-- Historical amounts retain their original units. No recognition backfill.
DO $$
BEGIN
  LOCK TABLE public.world_state, public.players, public.contributions, public.dig_zero_receipts
  IN ACCESS EXCLUSIVE MODE;

  IF EXISTS (SELECT FROM public.contributions JOIN public.dig_zero_receipts USING(submission_id))
    OR EXISTS (
      SELECT FROM (SELECT player_uid, sum(delta_meters) AS meters FROM public.contributions GROUP BY 1) c
      FULL JOIN public.players p USING(player_uid)
      WHERE coalesce(c.meters,0) IS DISTINCT FROM p.total_meters)
    OR (SELECT total_depth_meters FROM public.world_state WHERE id='earth')
       IS DISTINCT FROM (SELECT coalesce(sum(delta_meters),0) FROM public.contributions)
    OR EXISTS (SELECT FROM public.contributions WHERE
      (requested_raw_power IS NULL) <> (accepted_raw_power IS NULL)
      OR accepted_raw_power < 0 OR rejected_raw_power < 0
      OR accepted_raw_power::bigint + rejected_raw_power > requested_raw_power)
    OR EXISTS (SELECT FROM public.dig_zero_receipts WHERE requested_raw_power < 1
      OR rejected_raw_power NOT BETWEEN 0 AND requested_raw_power)
  THEN RAISE EXCEPTION 'Legacy receipt reconciliation failed'; END IF;
END $$;

CREATE SCHEMA economy;
REVOKE ALL ON SCHEMA economy FROM PUBLIC;
CREATE TABLE economy.legacy_audit AS
 SELECT count(*) AS receipts, sum(delta_meters) AS meters, sum(accepted_raw_power) AS recorded_raw,
   (SELECT count(*) FROM public.dig_zero_receipts) AS zero_receipts,
   (SELECT count(*) FROM public.players) AS players FROM public.contributions;

CREATE TABLE economy.expeditions (
  generation integer PRIMARY KEY CHECK(generation > 0),
  contract integer NOT NULL CHECK(contract = CASE WHEN generation=1 THEN 0 ELSE 1 END),
  opened_ms bigint NOT NULL CHECK(opened_ms>=0),
  archived_ticks bigint CHECK(archived_ticks BETWEEN 0 AND 3420404580352000),
  writable boolean NOT NULL DEFAULT false,
  CHECK(archived_ticks IS NULL OR NOT writable)
);
INSERT INTO economy.expeditions VALUES (1,0,0,NULL,false);
ALTER TABLE public.world_state
  ADD COLUMN world_generation integer NOT NULL DEFAULT 1 REFERENCES economy.expeditions,
  ADD COLUMN depth_ticks bigint NOT NULL DEFAULT 0 CHECK(depth_ticks BETWEEN 0 AND 3420404580352000),
  ADD COLUMN world_revision bigint NOT NULL DEFAULT 0 CHECK(world_revision>=0),
  ADD COLUMN clock_ms bigint NOT NULL DEFAULT 0,
  ADD COLUMN peak integer NOT NULL DEFAULT 1 CHECK(peak BETWEEN 1 AND 50000),
  ADD COLUMN anchor_ms bigint NOT NULL DEFAULT 0 CHECK(anchor_ms BETWEEN 0 AND clock_ms),
  ADD COLUMN active_count bigint NOT NULL DEFAULT 0 CHECK(active_count>=0),
  ADD COLUMN unique_count bigint NOT NULL DEFAULT 0 CHECK(unique_count>=active_count);
UPDATE public.world_state SET depth_ticks=total_depth_meters*536870912;
ALTER TABLE public.world_state ADD CHECK(total_depth_meters=depth_ticks/536870912);
ALTER TABLE public.players
  ADD COLUMN verified_power bigint NOT NULL DEFAULT 0 CHECK(verified_power>=0),
  ADD COLUMN account_revision bigint NOT NULL DEFAULT 0 CHECK(account_revision>=0),
  ADD COLUMN positive_sessions bigint NOT NULL DEFAULT 0 CHECK(positive_sessions>=0),
  ADD COLUMN last_positive_ms bigint;

CREATE FUNCTION economy.guard_world() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.world_generation < OLD.world_generation OR
    (NEW.world_generation>1 AND NEW.world_generation=OLD.world_generation AND
      (NEW.depth_ticks<OLD.depth_ticks OR NEW.total_depth_meters<OLD.total_depth_meters
       OR NEW.clock_ms<OLD.clock_ms OR NEW.world_revision<OLD.world_revision)) THEN
    RAISE EXCEPTION 'World regression';
  END IF;
  IF NEW.world_generation=1 THEN
    NEW.depth_ticks:=NEW.total_depth_meters*536870912;
    NEW.world_revision:=OLD.world_revision+1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_world BEFORE UPDATE ON public.world_state
 FOR EACH ROW EXECUTE FUNCTION economy.guard_world();

-- Legacy writers already lock Earth. Replays perform no INSERT. Both
-- positive and zero writes must be fenced, including from older servers.
CREATE FUNCTION economy.guard_legacy() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (SELECT world_generation FROM public.world_state WHERE id='earth' FOR UPDATE) IS DISTINCT FROM 1
  THEN RAISE EXCEPTION 'REFRESH_REQUIRED' USING ERRCODE='P0005'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER legacy_positive BEFORE INSERT ON public.contributions
 FOR EACH ROW EXECUTE FUNCTION economy.guard_legacy();
CREATE TRIGGER legacy_zero BEFORE INSERT ON public.dig_zero_receipts
 FOR EACH ROW EXECUTE FUNCTION economy.guard_legacy();

CREATE TABLE economy.budgets (
  generation integer REFERENCES economy.expeditions,
  uid text, PRIMARY KEY(generation,uid),
  score bigint NOT NULL DEFAULT 0 CHECK(score>=0),
  lifetime_raw_power bigint NOT NULL DEFAULT 0 CHECK(lifetime_raw_power>=score),
  manual_credit double precision NOT NULL DEFAULT 0 CHECK(manual_credit>=0),
  drone_credit double precision NOT NULL DEFAULT 0 CHECK(drone_credit>=0),
  credit_at timestamptz,
  revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0)
);
CREATE INDEX ranking ON economy.budgets(generation,score DESC,uid) WHERE score>0;
CREATE TABLE economy.members (
  generation integer, uid text, positive_ms bigint NOT NULL,
  PRIMARY KEY(generation,uid),
  FOREIGN KEY(generation,uid) REFERENCES economy.budgets
);
CREATE INDEX expiry ON economy.members(generation,positive_ms);

-- One immutable row is the contribution, disposition and (if needed) claim.
CREATE TABLE economy.receipts (
  submission_id text PRIMARY KEY CHECK(length(submission_id) BETWEEN 1 AND 128),
  generation integer NOT NULL CHECK(generation>1),
  uid text NOT NULL, FOREIGN KEY(generation,uid) REFERENCES economy.budgets,
  contract integer NOT NULL DEFAULT 1 CHECK(contract=1),
  kind text NOT NULL DEFAULT 'raw' CHECK(kind='raw'),
  revision bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  requested integer NOT NULL CHECK(requested BETWEEN 1 AND 1000000),
  applied integer NOT NULL CHECK(applied>=0),
  surplus integer NOT NULL CHECK(surplus>=0),
  deferred integer NOT NULL CHECK(deferred>=0),
  claim_id uuid UNIQUE, event_id uuid UNIQUE,
  settled_ms bigint NOT NULL, before_ticks bigint NOT NULL, after_ticks bigint NOT NULL,
  members bigint, scale numeric(29,0),
  CHECK(requested=applied+surplus+deferred),
  CHECK((claim_id IS NOT NULL)=(deferred>0)),
  CHECK((event_id IS NOT NULL)=(applied>0)),
  CHECK(before_ticks>=0 AND after_ticks BETWEEN before_ticks AND 3420404580352000),
  CHECK((after_ticks>before_ticks)=(applied>0)),
  CHECK(surplus=0 OR after_ticks=3420404580352000)
);
CREATE INDEX history ON economy.receipts(uid,revision DESC);
CREATE INDEX activity ON economy.receipts(generation,revision DESC) WHERE applied>0;
CREATE UNIQUE INDEX terminal ON economy.receipts(generation) WHERE after_ticks=3420404580352000;
CREATE FUNCTION economy.immutable_receipt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Immutable receipt'; END $$;
CREATE TRIGGER immutable_receipt BEFORE UPDATE OR DELETE ON economy.receipts
 FOR EACH ROW EXECUTE FUNCTION economy.immutable_receipt();
