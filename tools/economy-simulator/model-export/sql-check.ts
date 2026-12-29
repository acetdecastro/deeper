// Test only. Run the exact budget arithmetic inside a read-only transaction
// on a networkless, throwaway PostgreSQL process. No table or migrated DB.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { allowance } from './rules';
const source = readFileSync('sql/migrations/20261228140306_offline_allowance.sql', 'utf8');
const block = source.slice(
  source.indexOf('    IF miner.credit_at IS NULL'),
  source.indexOf('    permitted :='),
);
assert(block.includes('manual_rate := GREATEST'));
const rows = [];
for (const life of [0, 13, 14, 15, 48, 49, 50, 65, 250, 536, 1247, 1684, 10000, 100000, 500000000])
  for (const t of [0, 0.35, 30, 299.9, 300, 601, 7200, 43200, 86400])
    for (const at of [null, 0]) {
      const { manual, drone } = allowance(
        { life, at, manual: 32.25, drone: 71.125, born: 1 },
        t + 1,
      );
      rows.push(`(${life},${at === null ? 'null' : '0'},${t + 1},${manual},${drone})`);
    }
for (const b of [14, 49])
  for (let k = 1; k <= 100; k++) {
    const threshold = Math.floor(((1.15 ** k - 1) * b) / 0.15);
    for (const life of [threshold, threshold + 1]) {
      const { manual, drone } = allowance(
        { life, at: 0, manual: 32.25, drone: 71.125, born: 1 },
        86400,
      );
      rows.push(`(${life},0,86400,${manual},${drone})`);
    }
  }
const sql = `BEGIN READ ONLY;
DO $test$
DECLARE miner record; sample record; settled_at timestamptz; p_auth_time bigint := 1;
${source.slice(source.indexOf('  elapsed DOUBLE'), source.indexOf('  permitted INTEGER'))}
BEGIN
FOR sample IN SELECT * FROM (VALUES ${rows.join(',')}) v(l,at0,t,m,d) LOOP
retention:=0;
SELECT sample.l::bigint lifetime_raw_power,to_timestamp(sample.at0) credit_at,
to_timestamp(1) created_at,32.25::float8 manual_credit,71.125::float8 drone_credit INTO miner;
settled_at:=to_timestamp(sample.t);
${block}
IF manual IS NULL OR drone IS NULL OR abs(manual-sample.m)>1e-6 OR abs(drone-sample.d)>1e-6 THEN RAISE EXCEPTION 'credit mismatch % % %',sample,manual,drone; END IF;
END LOOP;
END $test$; ROLLBACK;`;
const docker = (args: string[], input = '') =>
  execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    input,
    encoding: 'utf8',
  }).trim();
const id = docker([
  'run',
  '--pull=never',
  '--network',
  'none',
  '--rm',
  '-d',
  '-e',
  'POSTGRES_PASSWORD=' + randomUUID(),
  'postgres:16-alpine',
]);
try {
  docker(['exec', id, 'sh', '-c', 'until pg_isready -h 127.0.0.1 -U postgres; do sleep .5; done']);
  docker(['exec', '-i', id, 'psql', '-Xq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], sql);
  console.log(rows.length, 'PostgreSQL credit comparisons passed');
} finally {
  docker(['rm', '-f', id]);
}
