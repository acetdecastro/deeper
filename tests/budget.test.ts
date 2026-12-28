import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getDerivedStats, getUpgradeCost } from '../src/game/economy/upgrades';

// Evaluate affordable builds with actual game prices, independently of the SQL inverse.
function bestOffline(lifetime: number, hours: number) {
  let best = 0;
  for (let capacitorLevel = 0; capacitorLevel <= 5; capacitorLevel++) {
    let remaining = lifetime;
    let droneLevel = 0;
    while (droneLevel < 100 && remaining >= getUpgradeCost('drone', droneLevel)!) {
      remaining -= getUpgradeCost('drone', droneLevel++)!;
    }
    const stats = getDerivedStats({ drillLevel: 0, droneLevel, capacitorLevel });
    best = Math.max(best, stats.orePerSecond * Math.min(hours * 3600, stats.maxOfflineSeconds));
    lifetime -= getUpgradeCost('capacitor', capacitorLevel) ?? 0;
    if (lifetime < 0) break;
  }
  return best;
}

// Exercise the actual migration in an isolated database without published ports.
const socket = '--host=unix:///var/run/docker.sock';
const docker = (...args: string[]) => execFileSync('docker', [socket, ...args], { encoding: 'utf8' }).trim();
const available = spawnSync('docker', [socket, 'info'], { stdio: 'ignore' }).status === 0;
describe.skipIf(!available)('PostgreSQL settlement', () => {
  let container: string;
  const psql = () => ['exec', container, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-c'];
  const sql = (query: string) => docker(...psql(), query);
  const dig = (id: string, uid: string, amount: number) =>
    `SELECT accepted_raw_power,rejected_raw_power,accepted_delta_meters,already_applied
     FROM public.record_dig_raw('${id}', '${uid}', ${amount})`;

  beforeAll(() => {
    container = docker('run', '--rm', '--network', 'none', '-d',
      '-e', 'POSTGRES_PASSWORD=' + randomUUID(), 'postgres:16-alpine');
    docker('exec', container, 'sh', '-c',
      'for i in $(seq 1 60); do pg_isready -h 127.0.0.1 -U postgres && exit 0; sleep .5; done; exit 1');
    for (const file of readdirSync('sql/migrations').filter(f => f.endsWith('.sql')).sort()) {
      if (file.endsWith('_fair_play.sql')) sql("SELECT * FROM public.record_dig_raw('before','existing',250)");
      sql(readFileSync('sql/migrations/' + file, 'utf8'));
    }
  }, 90000);
  afterAll(() => { if (container) docker('rm', '-f', container); }, 30000);

  it('backfills history, reconciles old saves and allows in-window upgrades', () => {
    sql("UPDATE world_state SET total_depth_meters=250");
    expect(sql(dig('before', 'existing', 250))).toBe('250|0|250|t');
    expect(sql("SELECT lifetime_raw_power FROM players WHERE player_uid='existing'")).toBe('250');
    expect(sql(dig('pending', 'existing', 60000))).toBe('60000|0|37275|f');
  });

  it('limits first sync and replays the exact partial result', () => {
    sql("UPDATE world_state SET total_depth_meters=0");
    expect(sql(dig('first', 'fresh', 1000000))).toBe('4096|995904|4096|f');
    expect(sql(dig('first', 'fresh', 1000000))).toBe('4096|995904|4096|t');
    expect(sql("SELECT lifetime_raw_power,total_meters FROM players WHERE player_uid='fresh'")).toBe('4096|4096');
  });

  it.each([[65, 2], [65, 12], [65, 24], [1000, 24], [100000, 24], [500000000, 24]])(
    'bounds offline production at %i lifetime power after %i hours', (lifetime, hours) => {
      const uid = `offline-${lifetime}-${hours}`;
      sql(`SELECT public.ensure_player('${uid}');
           UPDATE world_state SET total_depth_meters=0;
           UPDATE players SET lifetime_raw_power=${lifetime}, credit_at=now()-interval '${hours} hours'
           WHERE player_uid='${uid}'`);
      // One manual unit settles the window without spending any passive power.
      sql(dig(uid, uid, 1));
      const [manual, drone] = sql(`SELECT manual_credit+1, drone_credit FROM players
                                  WHERE player_uid='${uid}'`).split('|').map(Number);
      const feasible = bestOffline(lifetime, hours);
      expect(drone).toBeGreaterThanOrEqual(feasible);
      expect(drone).toBeLessThanOrEqual(feasible * 1.05);
      if (lifetime === 65) {
        expect(drone).toBe(7200);
        expect(manual).toBeLessThan(100000);
      }
      if (lifetime === 500000000) expect(manual).toBe(6 * 101 * 600);
    },
  );

  it('covers a failed first batch and two hours of one drone without double credit', () => {
    sql("UPDATE world_state SET total_depth_meters=0");
    const first = `SELECT accepted_raw_power FROM record_dig_raw('retry65','delayed',65,
      floor(extract(epoch FROM now()))::bigint - 7200)`;
    expect(sql(first)).toBe('65');
    expect(sql(first)).toBe('65');
    expect(sql(dig('remainder', 'delayed', 7200))).toBe('7200|0|7200|f');
    expect(sql("SELECT lifetime_raw_power FROM players WHERE player_uid='delayed'")).toBe('7265');
  });

  it('uses an existing creation time once and caps initial credit even after days', () => {
    sql(`SELECT public.ensure_player('known');
         UPDATE players SET created_at=now()-interval '2 days' WHERE player_uid='known';
         UPDATE world_state SET total_depth_meters=0`);
    const accepted = Number(sql(dig('return', 'known', 1000000)).split('|')[0]);
    expect(accepted).toBeGreaterThanOrEqual(7265);
    expect(accepted).toBeLessThanOrEqual(4096 + 7200);
    expect(sql(dig('return', 'known', 1000000))).toBe(`${accepted}|${1000000-accepted}|${accepted}|t`);
  });

  it('supports immediate drill upgrades throughout a normal five-minute window', () => {
    let ore = 65, power = 0, level = 0;
    for (let tap = 0; tap < 300 * 6; tap++) {
      const cost = getUpgradeCost('drill', level);
      if (cost !== null && ore >= cost) { ore -= cost; level++; }
      ore += 1 + level;
      power += 1 + level;
    }
    sql(`SELECT public.ensure_player('active');
         UPDATE players SET lifetime_raw_power=65, credit_at=now()-interval '5 minutes'
         WHERE player_uid='active'`);
    expect(power).toBeGreaterThan(60000);
    expect(sql(dig('active', 'active', power)).split('|')[1]).toBe('0');
  });

  it('preserves geological change and remembers zero credit after refill', () => {
    sql(`SELECT public.ensure_player('partial');
         UPDATE world_state SET total_depth_meters=35000;
         UPDATE players SET manual_credit=25, credit_at=now()+interval '1 minute' WHERE player_uid='partial'`);
    expect(sql(dig('partial', 'partial', 40))).toBe('20|15|2|f');
    expect(sql(dig('zero', 'partial', 30))).toBe('0|25|0|f');
    sql("UPDATE players SET credit_at=now()-interval '1 hour' WHERE player_uid='partial'");
    expect(sql(dig('zero', 'partial', 30))).toBe('0|25|0|t');
    expect(sql("SELECT count(*) FROM contributions WHERE submission_id='zero'")).toBe('0');
  });

  it('bounds stored manual and passive credits independently after 24 hours', () => {
    sql(`SELECT public.ensure_player('offline'); UPDATE world_state SET total_depth_meters=35000;
         UPDATE players SET lifetime_raw_power=500000000, credit_at=now()-interval '24 hours'
         WHERE player_uid='offline'`);
    expect(sql(dig('offline', 'offline', 1000000))).toBe('1000000|0|100000|f');
    expect(sql("SELECT manual_credit,drone_credit FROM players WHERE player_uid='offline'")).toBe('0|3683600');
  });

  it('serializes simultaneous requests against one balance', async () => {
    sql(`SELECT public.ensure_player('concurrent'); UPDATE world_state SET total_depth_meters=35000;
         UPDATE players SET manual_credit=100, drone_credit=0, credit_at=now()+interval '1 minute'
         WHERE player_uid='concurrent'`);
    const results = await Promise.all(['a', 'b'].map(async id =>
      (await promisify(execFile)('docker', [socket, ...psql(), dig(id, 'concurrent', 100)])).stdout.trim()));
    expect(results.sort()).toEqual(['0|100|0|f', '100|0|10|f']);
  });
});
