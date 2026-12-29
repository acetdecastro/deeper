import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Book, Participation, acknowledge } from './disposition';
import { vectors } from './vectors';
import { center, dig, ends, population, price, cost, production, half, Q, U } from './numerical';
import { costs, player } from './onboarding';
import { retryWait, pressure } from './congestion';
const x = { owner: 'a', id: 'id', generation: 2, amount: 5000 };
test('pinned decimal vectors', () =>
  assert.deepEqual(
    vectors(),
    JSON.parse(readFileSync(new URL('contract-fixtures.json', import.meta.url), 'utf8')),
  ));
test('only rig level zero differs, exact growth, no silent level overflow', () => {
  for (const f of [15, 75, 200]) {
    const p = costs(f);
    assert.deepEqual(p[1].slice(0, 3), [f, 232, 269]);
    assert.deepEqual(p[1].slice(1), costs(200)[1].slice(1));
    assert.deepEqual(p[0].slice(0, 2), [75, 87]);
  }
  assert.throws(() => cost(2, 5));
  assert.throws(() => cost(1, 100));
});
test('a first visit cannot earn idle Ore without buying a rig', () => {
  for (const f of [200, 75, 15])
    for (let seed = 4101; seed <= 4130; seed++) {
      const r = player(f, 'passive', seed);
      assert.equal(r.returnOre[0] > 0, r.automated);
      if (f !== 15) assert.equal(r.automated, false);
    }
});
test('fractional local credit and fixed world price ties', () => {
  assert.deepEqual(production(1n, 1n, 0n, 1n, 1n, 1n), [1650000n, 1000n, 65n]);
  assert.equal(half(5n, 2n), 3n);
  assert.equal(price(0n, 10n * Q), 25n);
  assert.equal(population(50n, 3600000n, 3n) / Q, 49n);
  assert.equal(population(20n, 1n, 99999n), 50000n * Q);
  assert.throws(() => dig(0n, 1000001n, Q));
  assert.throws(() => dig(center + 1n, 1n, Q));
});
test('every tick and raw across boundaries including exact completion', () => {
  let t = 0n;
  for (let i = 0; i < 8; i++) {
    const [z, gain, a, b] = dig(t, 1000000n, Q);
    assert.equal(z, t + gain);
    assert.equal(a + b, 1000000n);
    t = z;
  }
  assert.equal(t, center);
  for (const e of ends) assert.equal(dig(e - 1n, 1n, Q)[0], e);
  assert.deepEqual(dig(center - U, 1n, Q), [center, U, 1n, 0n]);
});
test('unknown ACK, in-flight earnings, receipt identity and zero case', () => {
  const b = new Book(),
    r = b.settle('a', x, 0);
  assert.equal(r.applied, 4096);
  assert.equal(r.deferred, 904);
  const z = b.settle('a', { ...x, id: 'zero' }, 0);
  assert.equal(z.deferred, x.amount);
  assert.equal(b.settle('a', { ...x, id: 'zero' }, 100000), z);
  assert.equal(b.settle('a', x, 100000), r);
  const y = acknowledge(5002123456n, x, r);
  assert.deepEqual(y, { pending: 2123456n, current: null, claim: 904 });
  assert.throws(() => acknowledge(y.pending, y.current, r));
  assert.throws(() => acknowledge(5000000000n, x, { ...r, deferred: 0 }));
  assert.throws(() => b.settle('b', x, 0));
  assert.throws(() => b.settle('b', { ...x, owner: 'b' }, 0));
  assert.throws(() => b.settle('a', { ...x, amount: 1 }, 0));
  assert.equal(b.miners.get('a')?.score, 4096);
});
test('terminal surplus debits once, no stale world writes', () => {
  const b = new Book();
  b.depth = center - 1n;
  const r = b.settle('a', x, 0);
  assert.deepEqual([r.applied, r.surplus, r.deferred], [1, 4095, 904]);
  assert.equal(b.miners.get('a')?.score, 1);
  assert.equal(b.miners.get('a')?.participation.lifetime, 4096);
  assert.throws(() => b.settle('a', { ...x, id: 'late' }, 5000), /closed/);
  b.generation++;
  assert.equal(b.settle('a', x, 10000), r);
  assert.throws(() => b.settle('a', { ...x, id: 'late' }, 10000), /archive/);
});
test('population expiration, shared UID and replay do not renew', () => {
  const b = new Book();
  const submit = (uid: string, t: number) =>
    b.settle(uid, { ...x, id: uid + t, owner: uid, amount: 10 }, t);
  submit('a', 0);
  submit('b', 1);
  submit('a', 1);
  assert.equal(b.peak, 2n);
  submit('a', 86400001);
  assert.equal(b.anchored, 1);
  assert.equal(b.miners.get('a')?.participation.visits, 2);
});
test('inactivity gap, offline return, positive work only and maximum one award', () => {
  const p = new Participation();
  assert.equal(p.positive(0, 25000000), 1);
  p.positive(1799999, 1);
  p.positive(1800000, 0);
  assert.equal(p.visits, 1);
  assert.equal(p.positive(3599999, 1), 2);
  assert.equal(p.positive(90000000, 1), 3);
  assert.equal(p.visits, 3);
  for (let i = 1; i <= 7; i++) p.positive(90000000 + i * 1800000, 1);
  assert.equal(p.tier, 5);
});
test('rate limiting, refresh, outage and retry preservation', () => {
  assert.ok(retryWait(0, 0.3, 90000) >= 90000);
  assert.throws(() => retryWait(4, 0));
  const v = {
    id: 0,
    profile: 'regular',
    arrival: 0,
    exit: 900000,
    buy: null,
    raw: 5000,
    packets: [{ due: 6000, amount: 5000 }],
  };
  const a = pressure([v], 1, 25, 0, 'jitter', { shape: true, outage: 45000, refresh: 5000 });
  assert.equal(a.replayed, 1);
  assert.equal(a.confirmed, 4096);
  assert.equal(a.pending, 904);
  const denied = pressure([v], 1, 25, 0, 'jitter', { shape: true, outage: 999999, refresh: 0 });
  assert.equal(denied.pending, 5000);
});
test('paired amount retains a first-visit remainder through next login', () => {
  const v = {
    id: 0,
    arrival: 0,
    exit: 70000,
    profile: 'regular',
    raw: 7265.375,
    buy: null,
    packets: [{ due: 6000, amount: 7265 }],
  };
  const r = pressure([v], 1, 100, 0, 'jitter', { shape: true, outage: 0, refresh: 0 });
  assert.equal(r.confirmed, 4096);
  assert.equal(r.deferred, 0);
  assert.equal(r.recovered, 3169);
  assert.equal(r.returnHeld, 0.375);
  assert.equal(r.confirmed + r.recovered! + r.returnHeld!, r.generated);
});
test('two devices serialize against one allowance even with different IDs', () => {
  const b = new Book();
  const r = b.settle('a', { ...x, amount: 3000 }, 0);
  const s = b.settle('a', { ...x, id: 'device2', amount: 3000 }, 0);
  assert.equal(r.applied + s.applied, 4096);
  assert.equal(s.deferred, 1904);
  assert.equal(b.miners.get('a')!.participation.visits, 1);
});
