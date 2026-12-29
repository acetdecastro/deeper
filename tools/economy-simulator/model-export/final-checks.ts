import test from 'node:test';
import assert from 'node:assert/strict';
import { order, opening } from './orders';
import { pressure } from './congestion';
import { configure, run } from './balance';
import { runPanel, U } from './launch';
import { settle, geology, base } from './rules';
import { sessions } from './service';
const a = { size: 50, event: 'launch', window: 0, seed: 1001, days: 3 };
test('simultaneous serial reference and closed server windows', () => {
  const original = order(5000, 1, 'ordered', 'C2');
  assert.ok(Math.abs(original.ratio - 4998.519) < 0.001);
  assert.ok(Math.abs(original.firstShare - 0.49468) < 0.00001);
  assert.equal(order(5000, 12, 'random', '2s').ratio, 1);
  assert.equal(order(5000, 12, 'offset', 'rawRank').personalRatio, 1);
  assert.ok(order(5000, 12, 'offset', '2s').ratio > 1);
  assert.equal(opening([{ id: 0, t: 1000, raw: 500000 }], 2000), 2000);
});
test('original economy, rates and depth trajectory remain independent of candidate order', () => {
  const ref = runPanel(a, 5000).at(-1)!;
  const [other, original] = run(a, 'original', [8.5, 6]);
  assert.equal(original.depth, ref.depth);
  assert.equal(original.raw, ref.raw);
  assert.ok(other.depth < original.depth);
  assert.equal(run(a, 'original', [6])[0].depth, original.depth);
});
test('cost, caps and one whole unit remains visible in each layer', () => {
  const { costs } = configure(a, 'final').common;
  assert.deepEqual(
    costs.map((c) => c.length),
    [100, 100, 5],
  );
  assert.deepEqual(
    costs.map((c) => c[0]),
    [75, 200, 250],
  );
  for (const f of [7, 2, 3]) assert.ok(Math.round(U / Math.round(f * 50000 * 0.35)) > 0);
});
test('lost first ACK, replay and denial do not mint or silently remove raw', () => {
  const visit = {
    id: 0,
    arrival: 0,
    exit: 90000,
    profile: 'regular',
    raw: 10000.25,
    buy: null,
    packets: [{ due: 6000, amount: 10000 }],
  };
  const x = pressure([visit], 1, 100, 0, 'jitter');
  assert.equal(x.replayed, 1);
  assert.equal(x.lost, 1);
  assert.equal(x.confirmed, 4096);
  assert.equal(x.deferred, 5904);
  assert.equal(x.pending, 0.25);
  const y = pressure([{ ...visit, exit: 12000 }], 1, 100, 0, 'jitter');
  assert.equal(y.unacknowledged, y.confirmed);
  assert.equal(y.visible, 0);
});
test('full backpressure preserves all unsent work, invalid IDs cannot spend', () => {
  const visits = sessions(a, 5000, configure(a, 'final'));
  const x = pressure(visits, 1, 25, 86400000, 'pressure');
  assert.equal(x.confirmed, 0);
  assert.equal(x.pending, x.generated);
  const c = { life: 0, manual: 0, drone: 0, born: 0, at: null, seq: 0 };
  for (const [id, p] of [
    [0, 1],
    [1, -1],
    [1, 1.5],
    [1, 1000001],
  ])
    assert.throws(() => settle(c, id, 1, 0, p, geology(base)));
  assert.equal(c.life, 0);
});
import { AccountHistory } from './archive';
test('generation closure, pending historical claims, account isolation and immutable replays', () => {
  const a = new AccountHistory('a', 1),
    b = new AccountHistory('b', 2);
  const w = { uid: 'a', world: 1, id: 'first', raw: 10 };
  const old = a.record('a', w, 10);
  a.enterNext();
  assert.equal(a.record('a', w, 10), old);
  const tail = { ...w, id: 'late', raw: 75 };
  assert.throws(() => a.record('b', tail, 75));
  assert.throws(() => b.record('b', tail, 75));
  assert.throws(() => a.record('a', { ...tail, world: 3 }, 75));
  const late = a.record('a', tail, 60);
  assert.equal(late.deferred, 15);
  assert.equal(a.record('a', tail, 75), late);
  assert.throws(() => a.record('a', { ...tail, raw: 80 }, 75));
  assert.deepEqual([a.historical, a.lifetime, a.ranked, b.lifetime], [60, 70, 0, 0]);
  a.record('a', { ...w, world: 2 }, 10);
  assert.equal(a.ranked, 10);
});
