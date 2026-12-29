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
  b.rollover(10000);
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

const day = 86400000;
const initial = { ...x, amount: 12000 };
test('world age never funds a fresh UID, even on another device or replay', () => {
  const b = new Book();
  const r = b.settle('a', initial, day);
  assert.deepEqual([r.applied, r.deferred], [4096, 7904]);
  const second = { ...initial, id: 'second' };
  const z = b.settle('a', second, day + 1, { createdMs: 1 });
  assert.deepEqual([z.applied, z.deferred], [0, 12000]);
  assert.equal(b.settle('a', initial, day * 2), r);
  assert.equal(b.settle('a', second, day * 2), z);
  const a = b.miners.get('a')!;
  assert.deepEqual([a.credit.life, a.lastPositiveMs, a.credit.at], [4096, day, day / 1000]);
  assert.equal(a.participation.visits, 1);
  assert.equal(b.depth, r.delta);
});

test('earliest trusted observation funds only eligible seconds after the opening', () => {
  const now = day + 31000;
  const applied = (opened: number, createdMs?: number, verifiedAuthMs?: number) =>
    new Book(opened).settle('a', initial, now, { createdMs, verifiedAuthMs }).applied;
  assert.equal(applied(0, 1), 11296);
  assert.equal(applied(0, undefined, 1), 11296);
  assert.equal(applied(0, undefined, 0), 4096);
  assert.equal(applied(0, now - 30999), 4096);
  assert.equal(applied(day, 1, now), 4097);
  assert.equal(applied(day, now, 1), 4097);
  assert.equal(applied(day, undefined, undefined), 4096);
});

test('bad clocks and future history fail before any initial debit', () => {
  const b = new Book(day);
  for (const t of [day + 1, -1, NaN, Infinity, day - 0.5]) {
    assert.throws(() => b.settle('a', x, day, { createdMs: t }));
    assert.throws(() => b.settle('a', x, day, { verifiedAuthMs: t }));
  }
  for (const t of [day - 1, day + 0.5, NaN, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => b.settle('a', x, t));
  assert.deepEqual([b.miners.size, b.receipts.size, b.depth, b.lastQuote], [0, 0, 0n, null]);
});

test('terminal surplus, receipt lookup and lifetime survive isolated generation turnover', () => {
  const b = new Book();
  b.settle('b', { ...x, id: 'other', owner: 'b', amount: 1 }, day);
  b.depth = center - 1n;
  const r = b.settle('a', initial, day);
  assert.deepEqual([r.applied, r.surplus, r.deferred, b.peak], [1, 4095, 7904, 2n]);
  b.rollover(day + 1);
  assert.equal(b.settle('a', initial, day + 1000), r);
  assert.deepEqual([b.miners.size, b.depth, b.anchored, b.lastQuote], [0, 0n, day + 1, null]);
  const next = { ...initial, generation: 3, id: 'new' };
  const s = b.settle('a', next, day + 31001, { createdMs: 1 });
  assert.deepEqual([s.applied, s.deferred, b.peak, b.lastQuote], [4097, 7903, 1n, { members: 1, scale: Q }]);
  assert.equal(b.miners.get('a')!.participation.lifetime, 8193);
  assert.equal(b.miners.get('a')!.score, 4097);
});

test('integer membership window prices actual ticks on both sides of expiry', () => {
  for (const start of [2002, 2007, 8101, 8117]) {
    assert.notEqual(start / 1000 * 1000, start);
    for (const gap of [0, day - 1, day, day + 1]) {
      const b = new Book();
      const a = b.settle('a', { ...x, amount: 1 }, start);
      const r = b.settle('b', { ...x, owner: 'b', id: 'b', amount: 1 }, start + gap);
      const live = gap < day;
      const members = live ? 2 : 1;
      const scale = BigInt(members) * Q;
      assert.deepEqual(b.lastQuote, { members, scale });
      assert.deepEqual([b.peak, b.anchored], [BigInt(members), start + gap]);
      assert.equal(price(a.delta, scale), live ? 5n : 2n);
      assert.equal(r.delta, live ? 107374182n : 268435456n);
      assert.equal(b.depth, 268435456n + r.delta);
    }
  }
});

test('same UID renews once, replay leaves decaying peak and expired membership alone', () => {
  const b = new Book();
  const first = { ...x, amount: 1 };
  const r = b.settle('a', first, 2007);
  b.settle('a', { ...first, id: 'other-device' }, 2008);
  assert.deepEqual(b.lastQuote, { members: 1, scale: Q });
  b.settle('b', { ...first, owner: 'b', id: 'b' }, 2008);
  assert.equal(b.settle('a', first, day + 2007), r);
  const start = b.depth;
  const next = b.settle('b', { ...first, owner: 'b', id: 'next' }, day + 2008);
  const scale = population(2n, BigInt(day), 1n);
  assert.ok(scale > Q && scale < 2n * Q);
  assert.deepEqual(b.lastQuote, { members: 1, scale });
  assert.deepEqual([b.peak, b.anchored, b.miners.get('a')!.lastPositiveMs], [2n, 2008, 2008]);
  assert.equal(price(start, scale), 3n);
  assert.equal(next.delta, 178956971n);
});
