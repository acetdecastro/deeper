-- Compute directly from the last winning observation, never a rounded sample.
CREATE FUNCTION economy.population(h int, age bigint, n bigint) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE q constant numeric:=1e24; r numeric:=q; b numeric:=999999994388136871991102;
BEGIN
  IF h NOT BETWEEN 1 AND 50000 OR age<0 OR n<1 THEN RAISE EXCEPTION 'Invalid population'; END IF;
  WHILE age>0 LOOP
    IF age%2=1 THEN r:=div(r*b+5e23,q); END IF;
    b:=div(b*b+5e23,q);
    age:=age/2;
  END LOOP;
  RETURN greatest(least(n,50000)*q,h*r);
END $$;

CREATE FUNCTION economy.excavate(z bigint, offered integer, s numeric,
  OUT first_price integer, OUT depth bigint, OUT applied integer, OUT surplus integer)
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE
  u constant bigint:=536870912;
  a constant bigint:=35000*u;
  b constant bigint:=2900000*u;
  e constant bigint:=6371000*u;
  edge bigint; num numeric; den numeric; price integer; rate bigint; take integer;
BEGIN
  IF z NOT BETWEEN 0 AND e OR offered NOT BETWEEN 0 AND 1000000
     OR s NOT BETWEEN 1e24 AND 5e28 OR trunc(s)<>s THEN RAISE EXCEPTION 'Invalid quote'; END IF;
  depth:=z; surplus:=offered; first_price:=0;
  WHILE depth<e LOOP
    IF depth<a THEN edge:=a; num:=7*a-5*depth; den:=a;
    ELSIF depth<b THEN edge:=b; num:=2; den:=1;
    ELSE edge:=e; num:=3; den:=1; END IF;
    price:=greatest(1,div(35*s*num+5e25*den,1e26*den));
    IF first_price=0 THEN first_price:=price; END IF;
    EXIT WHEN surplus=0;
    rate:=(u+price/2)/price;
    take:=least(surplus,1+(edge-depth-1)/rate);
    depth:=least(edge,depth+take*rate);
    surplus:=surplus-take;
  END LOOP;
  applied:=offered-surplus;
END $$;

-- Keep the inherited floating allowance envelope separate from exact depth.
CREATE FUNCTION economy.allowance(miner economy.budgets, settled_at timestamptz,
  opened_ms bigint, created_at timestamptz, auth_seconds bigint,
  OUT manual double precision, OUT drone double precision)
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
  first_seen timestamptz;
  elapsed DOUBLE PRECISION;
  window_seconds DOUBLE PRECISION;
  base_rate INTEGER;
  capacitor_cost INTEGER;
  retention INTEGER := 0;
  potential DOUBLE PRECISION;
  manual_rate INTEGER;
  drone_rate INTEGER;
BEGIN
  IF miner.credit_at IS NULL THEN
    first_seen:=greatest(to_timestamp(opened_ms/1000.0), least(settled_at,
      CASE WHEN created_at<=settled_at THEN created_at END,
      CASE WHEN auth_seconds BETWEEN 1 AND floor(extract(epoch FROM settled_at))
        THEN to_timestamp(auth_seconds) END));
    elapsed:=extract(epoch FROM settled_at-first_seen);
    manual:=4096;
    drone:=least(7200,greatest(0,elapsed-30));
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

END $$;
