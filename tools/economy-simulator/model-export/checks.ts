import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getUpgradeCost, getDerivedStats } from '../../../src/game/economy/upgrades';
import {
  applyPassiveTick,
  applyManualDig,
  createInitialPlayerState,
  calculateOfflineEarnings,
  applyRawPowerSyncConfirmation,
} from '../../../src/game/engine/simulation';
import { createDigLimiter } from '../../../src/game/manualDig';
import { base, END, checked, allowance, geology, ids, prices, settle } from './rules';
import { simulate } from './engine';
import { expand, run } from './report';
const cfg = JSON.parse(readFileSync(new URL('study.json', import.meta.url), 'utf8'));
const first = [...expand(cfg)][0],
  g = geology(base);
test('initial state and no hidden endowment', () => {
  const p = createInitialPlayerState(0);
  assert.deepEqual(
    [
      p.ore,
      p.pendingRawPower,
      p.drillLevel,
      p.droneLevel,
      p.capacitorLevel,
      p.totalContributedMeters,
    ],
    [0, 0, 0, 0, 0, 0],
  );
  assert.equal(applyManualDig(p).oreEarned, 1);
  const r = run({ ...first, strategy: 'none', days: 1 });
  assert.equal(r.summary.spent, 0);
  assert.equal(r.summary.earned, r.summary.manual);
});
test('all production prices and caps', () => {
  const table = prices(base);
  ids.forEach((id, i) => {
    table[i].forEach((v, l) => {
      assert.equal(v, getUpgradeCost(id, l));
      assert.equal(v, Math.floor([15, 50, 250][i] * 1.15 ** l));
    });
    assert.equal(getUpgradeCost(id, table[i].length), null);
  });
  assert.equal(
    table[2].reduce((a, b) => a + b),
    1684,
  );
});
test('burst, sustained hold and reference rate', () => {
  const gate = createDigLimiter();
  assert.deepEqual([0, 0, 0, 0, 166, 167].map(gate), [true, true, true, false, false, true]);
  for (let i = 2; i <= 600; i++) assert.ok(gate(167 * i));
});
test('fractional balances survive retirement and retention is capped', () => {
  const p = { ...createInitialPlayerState(0), droneLevel: 2 };
  const x = applyPassiveTick(p, 1.375).nextState;
  assert.equal(applyRawPowerSyncConfirmation(x, 2, 2, 2).pendingRawPower, 0.75);
  for (const cap of [0, 1, 5]) {
    const h = getDerivedStats({ ...p, capacitorLevel: cap });
    assert.equal(
      calculateOfflineEarnings(0, 86400000, 2, 2, h.maxOfflineSeconds).oreEarned,
      14400 * (1 + cap),
    );
  }
});
test('both boundaries, spanning, remainders and endpoint', () => {
  assert.deepEqual(g.dig(34999, 20), {
    endingDepthMeters: 35001,
    acceptedDeltaMeters: 2,
    acceptedRawPower: 11,
    remainingRawPower: 9,
  });
  assert.equal(g.dig(2899999, 109).endingDepthMeters, 2900000);
  assert.equal(g.dig(0, 375785000).endingDepthMeters, END);
  assert.equal(g.dig(END - 1, 200).remainingRawPower, 100);
  assert.equal(g.batch(99.999, 2900000), 0);
  assert.equal(g.batch(9999999, 0), 1e6);
  assert.equal(g.batch(100, END), 0);
  assert.equal(geology({ ...base, resistance: [2, 3, 5] }).dig(34999, 8).endingDepthMeters, 35002);
});
const fresh = () => ({ at: null, born: 0, life: 0, drone: 0, manual: 0, seq: 0 });
test('SQL fixtures from tests/budget.test.ts including first credit, zero and replay', () => {
  const c = fresh();
  assert.equal(allowance(c, 7230).drone, 7200);
  assert.equal(settle(c, 1, 0, 0, 1e6, g).rejected, 995904);
  const before = { ...c };
  assert.throws(() => settle(c, 1, 0, 0, 1e6, g));
  assert.deepEqual(c, before);
  const partial = { ...fresh(), at: 0, manual: 25 };
  assert.equal(settle(partial, 1, 0, 35000, 40, g).acceptedRawPower, 20);
  assert.equal(settle(partial, 2, 0, 35002, 30, g).rejected, 25);
  assert.equal(partial.manual, 5);
  assert.equal(allowance({ ...fresh(), life: 65, at: 0 }, 86400).drone, 7200);
  assert.equal(allowance({ ...fresh(), life: 49, at: 0 }, 7200).drone, 0);
  assert.equal(allowance({ ...fresh(), life: 50, at: 0 }, 7200).drone, 7200);
  const max = { ...fresh(), at: 0, life: 500000000 };
  settle(max, 1, 86400, 35000, 1000000, g);
  assert.equal(max.drone, 3683600);
  assert.throws(() => settle(c, 2, 0, 0, 1000001, g));
});
test('no negatives, conservation and exactly-once settlement', () => {
  const r = simulate({ ...first, size: 30 });
  assert.equal(
    r.players.reduce((a, p) => a + p.meters, 0),
    r.depth,
  );
  for (const p of r.players) {
    assert.ok(Math.min(p.ore, p.pending, p.credit.manual, p.credit.drone) >= 0);
    assert.ok(Math.abs(p.manual + p.passive - p.rejected - p.pending - p.credit.life) < 1e-5);
    assert.ok(Math.abs(p.manual + p.passive - p.spent - p.ore) < 1e-5);
  }
});
test('invalid or unsafe input fails closed', () => {
  for (const x of [Infinity, -1, NaN, Number.MAX_SAFE_INTEGER]) assert.throws(() => checked(x));
  for (const size of [-1, Infinity, 1e12, 1.5]) assert.throws(() => run({ ...first, size }));
  assert.throws(() => run({ ...first, economy: { ...base, growth: 1e50 } }));
});
test('same seed reproduces, changed seed varies', () => {
  const s = { ...first, size: 10, days: 2 };
  assert.deepEqual(run(s), run(s));
  assert.notDeepEqual(run(s), run({ ...s, seed: s.seed + 1 }));
});
test('per-tap limiter and analytical events agree on every reported metric', () => {
  for (const seed of cfg.seeds)
    for (const start of [0, 35000, 2900000]) {
      const s = { ...first, size: 10, days: 3, start, seed };
      assert.deepEqual(run(s, true), run(s));
    }
});
test('first eligible tick, auto interval, exit and sequential return batches', () => {
  const profiles = {
    fixed: { ...cfg.profiles.regular, minutes: [6, 6], sessions: [1, 1], rate: [1, 1] },
  };
  const s = { ...first, profiles, mix: { fixed: 1 }, strategy: 'none', days: 1 };
  const r = simulate(s);
  assert.equal(r.players[0].firstMeter, 31000);
  assert.equal(r.requests, 3); // 31s, 331s and background at 360s
  assert.equal(r.depth, 360);
  const next = simulate({ ...s, days: 2, reset: 'retained' });
  // Two full million-power batches and a third remainder after 12h capped offline.
  assert.equal(next.players[0].offline, 2592000);
  assert.equal(next.requests, 8);
  assert.ok(next.players[0].pending < 10);
  assert.equal(next.players[0].rejected, 0);
});
