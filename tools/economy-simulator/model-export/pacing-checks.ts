import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Control, model, experiment, summarize, excavate, type Task } from './pacing';
import { simulate, DAY } from './engine';
import { END, geology, base } from './rules';
const plan: Task = { name: 'stable', variant: 'current', size: 10, seed: 1002, days: 4 };
test('observation is transparent on the original schedule and crossing times', () => {
  const { result, s } = experiment(plan);
  const ref = simulate(s);
  for (const k of ['days', 'hits', 'requests', 'curve', 'depth', 'peak'] as const)
    assert.deepEqual(result[k], ref[k]);
});
test('fractional pricing is monotone and conserved across boundaries, ties and cap', () => {
  for (const fractional of [true, false]) {
    for (const d of [0, 34999, 2899999, END - 1]) {
      const a = excavate(d, 300, [1, 10, 100], fractional);
      assert.ok(a.endingDepthMeters >= d && a.endingDepthMeters <= END);
      assert.equal(a.remainingRawPower + a.acceptedRawPower, 300);
      if (!fractional) assert.deepEqual(a, geology(base).dig(d, 300));
    }
  }
  let d = 34999;
  for (let i = 0; i < 100; i++) {
    const x = excavate(d, 1, [2, 4, 8], true);
    d = x.endingDepthMeters;
  }
  assert.equal(d, 35024.5);
  assert.equal(excavate(34999, 10, [1, 1, 1], true, 34999).remainingRawPower, 10);
  assert.equal(excavate(0, 1, [600000, 100000, 150000], true).acceptedDeltaMeters, 2 / 2 ** 20);
});
test('distinct activity, delayed adoption, bounded slew and expiration', () => {
  const c = new Control(model('B'));
  for (let i = 0; i < 500; i++) c.visit(i, 0);
  c.visit(1, 100);
  c.advance(3599999);
  assert.equal(c.scale, 1);
  c.advance(3600000);
  assert.equal(c.scale, 2);
  c.advance(2 * DAY);
  assert.equal(c.last.size, 0);
  assert.ok(c.reversals > 0 && c.scale >= 1 && c.scale < 2);
  const z = new Control(model('C'), 50000);
  z.visit(0, 0);
  z.advance(60000);
  assert.equal(z.scale, 25720);
});
test('paired identity and first-session accounting, including zero receipts', () => {
  const s = { ...plan, size: 1, name: 'newcomer', start: 2900000, behavior: 'passive', days: 1 };
  const a = experiment(s);
  assert.equal(a.records[0].first, false);
  const b = experiment({ ...s, variant: 'C', prior: 1000 });
  assert.equal(b.records[0].first, true);
  assert.equal(a.records[0].duration, b.records[0].duration);
  const c = { ...s, variant: 'B', prior: 50000 };
  const row = summarize(c, experiment(c));
  assert.equal(row.contributors, 0);
  assert.equal(row.firstMeter, null);
  assert.equal(row.manualM, 0);
});
test('layer exposure, monotone world, meter and raw attribution, badge histograms', () => {
  for (const variant of ['current', 'A', 'B', 'C', 'gate']) {
    const task = { ...plan, variant, size: 20 };
    const t = experiment(task),
      r = t.result;
    const row = summarize(task, t);
    assert.ok(r.curve.every((v, i) => !i || v[1] >= r.curve[i - 1][1]));
    for (const p of r.players) {
      const rec = t.records[p.id];
      const sum = (a: number[]) => a.reduce((a, b) => a + b, 0);
      assert.equal(sum(rec.exposure), p.active);
      assert.ok(
        Math.abs(sum(rec.manual) + sum(rec.passive) - p.pending - p.rejected - rec.raw) < 1e-4,
      );
      assert.ok(Math.abs(sum(rec.stageM) + sum(rec.stageAuto) - p.meters) < 1e-6);
      assert.ok(rec.firstBadges[2] <= 1);
      assert.ok(rec.badges[2] !== 5 || rec.visits >= 10);
      assert.equal(sum(rec.unlock[0]), p.credit.seq);
    }
    assert.equal(row.meters, r.depth);
  }
});
test('generation settlement archives pending and never replays it, equipment policy is explicit', () => {
  const t = { ...plan, size: 1, behavior: 'regular', days: 60 };
  const a = experiment(t);
  assert.equal(a.result.depth, END);
  for (const policy of ['fresh', 'bounded', 'mixed', 'all']) {
    const b = experiment({ ...t, policy, days: 1 }, a.next);
    assert.equal(b.result.players[0].prior, a.next[0].life);
    assert.equal(b.next[0].meters, a.next[0].meters + b.result.depth);
    assert.equal(b.records[0].opening, ['all', 'mixed'].includes(policy) ? a.next[0].ore : 0);
    assert.equal(b.records[0].badges[3], 5);
    assert.equal(
      b.records[0].unlock[3].slice(1).reduce((a, b) => a + b, 0),
      0,
    );
  }
});
test('hard gate leaves a measured pending balance and does not advance depth during the lock', () => {
  const s = {
    ...plan,
    name: 'stable',
    variant: 'gate',
    size: 1,
    start: 34999,
    behavior: 'regular',
    days: 1,
  };
  const t = experiment(s);
  assert.ok(t.result.curve.filter((x) => x[0] < DAY / 2).every((x) => x[1] === 34999));
  assert.ok(t.records[0].delay > 0 || t.records[0].blockedRaw > 0);
});
test('the accelerated first receipt gives the short returning window a distinct outcome', () => {
  const a = {
    ...plan,
    name: 'newcomer',
    size: 1,
    behavior: 'passive',
    start: 2900000,
    prior: 1000,
    days: 1,
  };
  const short = experiment({ ...a, variant: 'quick' });
  assert.equal(short.result.players[0].firstMeter, 6000);
  assert.ok(short.records[0].strict);
  assert.equal(
    short.result.players[0].manual,
    experiment({ ...a, variant: 'C' }).result.players[0].manual,
  );
});
