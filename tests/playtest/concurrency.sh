# Sourced by verify.sh pg. All helpers and results live in the disposable PG.
# Separate nontransactional sequence per wave. Even client 0 must wait for
# all n distinct connections before any may call the admission function.
sql <<'SQL'
CREATE TABLE attempts (client integer PRIMARY KEY, connection integer UNIQUE,
  outcome text NOT NULL, elapsed_ms numeric NOT NULL);
CREATE SEQUENCE ready;
CREATE FUNCTION gate(n integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz := clock_timestamp() + interval '30 seconds';
BEGIN
  PERFORM nextval('ready');
  WHILE (SELECT last_value FROM ready) < n LOOP
    IF clock_timestamp() > deadline THEN RAISE EXCEPTION 'concurrency barrier timeout'; END IF;
    PERFORM pg_sleep(0.01);
  END LOOP;
END $$;
CREATE FUNCTION attempt(i int, u text, cmd text, key text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE started timestamptz := clock_timestamp(); result text;
BEGIN
  result := public.playtest_lease(u,cmd,md5(key)::uuid,NULL,100);
  INSERT INTO attempts VALUES (i,pg_backend_pid(),result,1000*extract(epoch FROM clock_timestamp()-started));
END $$;
DO $$
BEGIN
  IF has_schema_privilege('service_role','playtest','usage') OR
    has_table_privilege('service_role','playtest.leases','select') THEN
    RAISE EXCEPTION 'private lease table exposed';
  END IF;
  IF EXISTS (SELECT FROM pg_proc WHERE proname LIKE 'playtest_%'
    AND has_function_privilege('public',oid,'execute')) THEN
    RAISE EXCEPTION 'PUBLIC can execute playtest RPC';
  END IF;
END $$;
SQL
wave() {
  local n=$1 label=$2 expected=$3 expected_rows=$4 params=$5 actual rows
  sql <<<"TRUNCATE attempts; ALTER SEQUENCE ready RESTART;"
  db sh -c 'cat >/tmp/burst.sql' <<SQL
SELECT gate($n);
SELECT attempt(:client_id, $params);
SQL
  db pgbench -n -c "$n" -j 8 -t 1 -f /tmp/burst.sql -U postgres postgres </dev/null >/dev/null
  actual=$(sql <<<"SELECT string_agg(outcome||'='||n,', ' ORDER BY outcome) FROM
    (SELECT outcome,count(*) n FROM attempts GROUP BY outcome) a")
  rows=$(sql <<<"SELECT count(*) FROM playtest.leases WHERE expires_at>clock_timestamp()")
  echo "$label ($n connections) $actual, active=$rows"
  sql <<<"SELECT 'DB RPC ms p50,p95,p99,max '||percentile_disc(array[.5,.95,.99,1])
    WITHIN GROUP (ORDER BY round(elapsed_ms,2))::text FROM attempts"
  [[ $actual == "$expected" && $rows == "$expected_rows" ]]
}
lease() {
  local result
  result=$(sql <<<"SELECT public.playtest_lease('$1','$2',md5('$3')::uuid,NULL,100)")
  [[ $result == "$4" ]] || { echo "$1 $2 expected $4, got $result" >&2; exit 1; }
}
release_all() {
  sql <<<"SELECT public.playtest_lease(uid,'release',session_id,NULL,100) FROM playtest.leases" >/dev/null
  [[ $(sql <<<"SELECT count(*) FROM playtest.leases") == 0 ]]
}

wave 100 'first 100' 'OK=100' 100 "'miner'||:client_id, 'acquire', 'key'||:client_id"
lease extra acquire extra MINE_FULL
lease miner0 acquire key0 OK
lease miner0 renew key0 OK
lease miner0 acquire other SESSION_ACTIVE
wave 100 'renewals at capacity' 'OK=100' 100 "'miner'||:client_id, 'renew', 'key'||:client_id"
lease miner0 release key0 OK
lease miner0 release key0 OK
lease extra acquire extra OK
sql <<'SQL'
DO $$
DECLARE start_time timestamptz := clock_timestamp(); expiration timestamptz;
BEGIN
  PERFORM public.playtest_lease('extra','renew',md5('extra')::uuid,NULL,100);
  SELECT expires_at INTO STRICT expiration FROM playtest.leases WHERE uid='extra';
  IF expiration NOT BETWEEN start_time + interval '90 seconds' AND clock_timestamp() + interval '90 seconds'
    THEN RAISE EXCEPTION 'invalid lease duration'; END IF;
  UPDATE playtest.leases SET expires_at=clock_timestamp()-interval '1 ms' WHERE uid='extra';
  BEGIN
    PERFORM public.playtest_record_dig_raw('expired','extra',1,NULL,md5('extra')::uuid);
    RAISE EXCEPTION 'expired session wrote gameplay';
  EXCEPTION WHEN SQLSTATE 'PT403' THEN
    IF SQLERRM <> 'LEASE_REQUIRED' THEN RAISE; END IF;
  END;
END $$;
SQL
lease extra renew extra LEASE_LOST
lease next acquire next OK
lease extra release extra OK
lease next renew next OK
lease extra acquire extra MINE_FULL
echo 'Player 101 refused. Idempotency, renewal at capacity, release, stale release, expiration and reuse passed.'
release_all
wave 200 'oversubscribed' 'MINE_FULL=100, OK=100' 100 "'miner'||:client_id, 'acquire', 'key'||:client_id"
release_all
wave 32 'one UID racing different sessions' 'OK=1, SESSION_ACTIVE=31' 1 "'same', 'acquire', 'key'||:client_id"
release_all
wave 32 'same session, repeated acquisition' 'OK=32' 1 "'same', 'acquire', 'key'"
wave 32 'overlapping renewals and reacquisitions' 'OK=32' 1 "'same', CASE WHEN :client_id%2=0 THEN 'acquire' ELSE 'renew' END, 'key'"
release_all

# Verify installation on either side of the existing foundation boundary.
# No expedition writer is activated. Use the new random test database only.
sql <<'SQL'
DO $$
BEGIN
  IF public.playtest_lease('old','acquire',md5('old')::uuid,NULL,100,1)<>'OK' THEN RAISE EXCEPTION 'old lease'; END IF;
  UPDATE public.world_state SET legacy_round=2;
  IF public.playtest_lease('old','renew',md5('old')::uuid,NULL,100,1)<>'WORLD_GENERATION_MISMATCH'
    OR public.playtest_lease('other','acquire',md5('old')::uuid,NULL,100)<>'WORLD_GENERATION_MISMATCH'
    THEN RAISE EXCEPTION 'stale lease'; END IF;
  BEGIN
    PERFORM public.record_dig_raw('untagged','old',2,NULL);
    RAISE EXCEPTION 'unfenced legacy contribution';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    UPDATE public.world_state SET legacy_round=1;
    RAISE EXCEPTION 'round regression';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'Invalid legacy round transition' THEN RAISE; END IF;
  END;
END $$;
SQL
cat sql/migrations/20261230*.sql | sql
[[ $(sql <<<"SELECT public.playtest_generation()") == 2 ]]
[[ $(sql <<<"SELECT public.playtest_lease('test','acquire',md5('test')::uuid,NULL,100,2)") == OK ]]
sql <<<"SELECT public.playtest_record_dig_raw('test','test',2,NULL,md5('test')::uuid,2)" >/dev/null
[[ $(sql <<<"SELECT total_depth_meters,world_generation FROM public.world_state") == '2|1' ]]
echo 'Round advancement, obsolete server fence, rollback rejection and later installation of unchanged settlement migrations passed'
