import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cfg, runPanel, Quote, U, H, applyTicks, Active, windowMs } from './launch';
import { END } from './rules';
import { DAY } from './engine';
import { journey, timing } from './journey';
import { sessions, replay, distribution } from './service';
import { experiment } from './pacing';
const task = { size: 20, seed: 1001, window: 0, event: 'launch', days: 2 };
test('compress only initial offsets, preserving day two and later activations', () => {
  assert.equal(windowMs(task, 0, 0), 0);
  assert.equal(windowMs(task, 1, 0), Infinity);
  assert.equal(windowMs({ ...task, event: 'influencer' }, 3, 5), 10000);
});
test('independent ten-second probe against reviewed C and shorter wait', () => {
  for (const [ms, cross] of [
    [30000, 37119],
    [5000, 178564],
  ]) {
    const rows = runPanel({ ...task, size: 5000, window: 10, days: 1 }, ms);
    assert.equal(rows[0].crust, cross);
    assert.ok(rows.every((x) => x.depth <= END && x.rejected === 0));
  }
});
test('unchanged normal attendance reproduces 5A.1 C and quick crossings', () => {
  for (const [variant, delay] of [
    ['C', 30000],
    ['quick', 5000],
  ] as const) {
    const a = { ...task, window: -1, days: 4 };
    const ref = experiment({ ...a, name: 'stable', variant });
    const row = runPanel(a, delay)[0];
    assert.equal(row.depth, ref.result.depth);
    assert.equal(row.crust, ref.result.hits[3] < 0 ? null : ref.result.hits[3]);
  }
});
test('rolling participants, repeated taps, decay limit and recovery', () => {
  const counter = new Active();
  for (let i = 0; i < 100; i++) assert.equal(counter.observe(0, i), 1);
  assert.equal(counter.observe(1, DAY), 2);
  assert.equal(counter.observe(1, DAY + 100), 1);
  const q = new Quote('C2');
  for (let i = 0; i < 100; i++) q.post(0, i, 0);
  assert.equal(q.scale, 100);
  q.post(DAY, 0, 0);
  assert.ok(Math.abs(q.scale - 100 * 0.98 ** 24) < 1e-9);
  for (let i = 0; i < 100; i++) q.post(DAY, i, 0);
  assert.equal(q.scale, 100);
});
test('dyadic conversion conserves paid raw, ordered boundaries and final surplus', () => {
  for (const d of [0, 35000 - 1 / U, 2900000 - 1 / U, END - 1 / U, END]) {
    const x = applyTicks(d, 1000000, 300000, 50000);
    assert.ok(x.endingDepthMeters >= d && x.endingDepthMeters <= END);
    assert.equal(x.acceptedRawPower + x.remainingRawPower, 1e6);
    assert.ok(Number.isSafeInteger(x.endingDepthMeters * U));
  }
  assert.equal(applyTicks(END - 1 / U, 1000, 300000, 50000).remainingRawPower, 999);
});
test('independent C2 replay matches direct metering without sampling', () => {
  const a = { ...task, days: 5 };
  const m = runPanel(a, 5000).at(-1)!;
  const r = journey(a);
  assert.equal(r.summary.depth, m.depth);
  assert.equal(m.raw, r.summary.raw);
  assert.equal(m.crust, r.summary.crust);
  const x = timing(r.receipts, r.summary.finish ?? 5 * DAY);
  assert.ok(x.every((v) => v.peakRatio === null || v.peakRatio <= 1));
});
test('clock, load, background visibility, outage retry and empty denominator', () => {
  const a = sessions({ ...task, days: 1 }, 5000);
  const x = replay(a, task.seed, 'local');
  assert.equal(x.peak, 20);
  assert.equal(x.visibleMs[2], 6000);
  for (const key of Object.keys(cfg.service)) {
    const y = replay(a, task.seed, key);
    assert.ok(y.visible <= y.accepted && y.accepted <= y.n);
    assert.ok(Math.abs(y.generated - y.pending - y.rejected - y.acceptedRaw) < 1e-6);
  }
  const mini = [{ ...a[0], exit: 6001, packets: [{ due: 6000, amount: 1 }], raw: 1 }];
  assert.equal(replay(mini, 1, 'latency').visible, 0);
  assert.deepEqual(distribution([]), [null, null, null, null, null]);
});
test('rollover is explicit and archive-only histories cannot mint duplicate credit', () => {
  const a = { ...task, days: 60, size: 50, window: -1 };
  const first = journey(a);
  assert.equal(first.summary.depth, END);
  const archive = journey(a, 'fresh', 2, first.saves);
  assert.equal(archive.summary.carry, 0);
  const roll = journey(a, 'fresh', 2, first.saves, true);
  assert.ok(Math.abs(roll.summary.carry - first.summary.pending - first.summary.idle) < 0.001);
  roll.saves.forEach((x, i) => {
    assert.equal(x.life, first.saves[i].life + roll.people[i].raw);
    assert.ok(x.awards >= first.saves[i].awards);
  });
});
test('identical receipts remain visible across prices without granting whole meters', () => {
  const one = {
    id: 0,
    profile: 'test',
    arrival: 0,
    exit: 7000,
    buy: null,
    raw: 2500,
    packets: [{ due: 6000, amount: 2500 }],
  };
  const x = replay([one], 1, 'local');
  assert.deepEqual(x.fractional, [1, 1, 1]);
  assert.deepEqual(x.whole, [0, 1, 0]);
  assert.equal(x.effort500, 1);
  assert.equal(x.effortMs[2], 6000);
});
