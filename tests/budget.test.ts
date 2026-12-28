import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

  it('uses lifetime power for progressive ceilings and caps manual time at ten minutes', () => {
    sql(`SELECT public.ensure_player('early');
         UPDATE world_state SET total_depth_meters=0;
         UPDATE players SET lifetime_raw_power=65, credit_at=now()-interval '24 hours'
         WHERE player_uid='early'`);
    // With 65 lifetime power the conservative window gives M=336 and P=46.
    expect(sql(dig('early-offline', 'early', 100))).toBe('100|0|100|f');
    expect(sql("SELECT manual_credit,drone_credit FROM players WHERE player_uid='early'"))
      .toBe('201500|1987200');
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
