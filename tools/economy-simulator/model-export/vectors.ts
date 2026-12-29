import { center, cost, dig, ends, population, price, production, Q, U } from './numerical';
import { Book } from './disposition';
export function vectors() {
  const rows: { op: string; args: string[]; expected: string[] }[] = [];
  function add(op: string, args: bigint[], expected: bigint[]) {
    rows.push({ op, args: args.map(String), expected: expected.map(String) });
  }
  for (const first of [15, 75, 200])
    for (const i of [0, 1, 2])
      for (let l = 0; l < (i === 2 ? 5 : 100); l++)
        add('cost', [BigInt(i), BigInt(l), BigInt(first)], [cost(i, l, first)]);
  for (const [d, r, c, t, o, a] of [
    [0n, 0n, 0n, 0n, 0n, 0n],
    [1n, 1n, 0n, 1n, 1n, 1n],
    [100n, 100n, 5n, 518400n, 86400000n, 9223372036854775807n],
    [5n, 2n, 1n, 6n, 500n, 7200001n],
  ]) {
    add('production', [d, r, c, t, o, a], production(d, r, c, t, o, a));
  }
  for (const age of [0n, 1n, 12345n, 3600000n, 86400000n, 2159999999n, 9223372036854775807n])
    for (const n of [1n, 49n, 49999n, 50000n, 50001n])
      add('decay', [50000n, age, n], [population(50000n, age, n)]);
  for (const t of [
    0n,
    1n,
    17500n * U,
    ends[0] - 1n,
    ends[0],
    ends[1] - 1n,
    ends[1],
    center - U,
    center - 1n,
    center,
  ]) {
    for (const s of [Q, 2n * Q, 10n * Q, 50000n * Q, population(50n, 3600000n, 1n)])
      for (const raw of [0n, 1n, 2n, 1000000n])
        add('dig', [t, raw, s], [t === center ? 0n : price(t, s), ...dig(t, raw, s)]);
  }
  // An expedition spans more than one wire batch even at minimum price.
  let depth = 0n;
  for (let i = 0; i < 8; i++) {
    const result = dig(depth, 1000000n, Q);
    add('dig', [depth, 1000000n, Q], [depth === center ? 0n : price(depth, Q), ...result]);
    depth = result[0];
  }
  let z = 0n;
  for (let i = 1n; i <= 5000n; i++) z = dig(z, 10n, i * Q)[0];
  add('burst', [5000n, 10n], [z]);
  // Same-clock first budget, followed by duplicate and zero-credit receipts.
  const book = new Book();
  for (const [key, amount] of [
    [1, 1000],
    [1, 1000],
    [2, 5000],
    [2, 5000],
    [3, 8],
    [3, 8],
  ]) {
    const v = book.settle('a', { owner: 'a', generation: 2, id: String(key), amount }, 0);
    add(
      'replay',
      [BigInt(key), BigInt(amount)],
      [BigInt(v.applied), BigInt(v.deferred), BigInt(book.miners.get('a')!.score), book.depth],
    );
  }
  const day = 86400000;
  const request = { owner: 'a', generation: 2, id: 'a', amount: 12000 };
  // -1 encodes absent trusted evidence in parity inputs only.
  for (const [opened, now, created, auth] of [
    [0, day, -1, -1], [0, day, -1, 0], [0, day, 2007, -1],
    [0, day, day - 30000, day - 31000], [0, day, day - 31000, day - 30000],
    [day, day + 30500, 1, 2], [day, day + 31000, -1, 1],
    [2007, 33007, 2007, -1], [0, day, -1, day - 30999],
  ]) {
    const b = new Book(opened);
    const r = b.settle('a', request, now, {
      createdMs: created < 0 ? undefined : created,
      verifiedAuthMs: auth < 0 ? undefined : auth,
    });
    add('initial', [opened, now, created, auth, request.amount].map(BigInt),
      [BigInt(r.applied), BigInt(r.deferred), r.delta]);
  }
  for (const start of [2002, 2007, 8101, 8117])
    for (const gap of [0, day - 1, day, day + 1]) {
      const b = new Book();
      b.settle('a', { ...request, amount: 1 }, start);
      const r = b.settle('b', { ...request, id: 'b', owner: 'b', amount: 1 }, start + gap);
      add('expiry', [BigInt(start), BigInt(start + gap)], [
        BigInt(b.lastQuote!.members), b.lastQuote!.scale, b.peak, BigInt(b.anchored), r.delta, b.depth,
      ]);
    }
  return rows;
}
