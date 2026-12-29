export const U = 1n << 29n,
  Q = 10n ** 24n,
  ends = [35000n * U, 2900000n * U, 6371000n * U],
  center = ends[2];
export function half(n: bigint, d: bigint) {
  return (2n * n + d) / (2n * d);
}
function between(x: bigint, lo: bigint, hi: bigint) {
  if (x < lo || x > hi) throw RangeError('contract bound');
}
export function cost(item: number, level: number, first = 15) {
  if (
    !Number.isInteger(item) ||
    item < 0 ||
    item > 2 ||
    !Number.isInteger(level) ||
    level < 0 ||
    level >= (item === 2 ? 5 : 100)
  )
    throw RangeError('kit');
  return item === 1 && level === 0
    ? BigInt(first)
    : (BigInt([75, 200, 250][item]) * 29n ** BigInt(level)) / 25n ** BigInt(level);
}
// Fixed-point exponentiation from the integer peak, independent of receipt sampling.
export function population(peak: bigint, age: bigint, count: bigint) {
  between(peak, 1n, 50000n);
  between(age, 0n, 9223372036854775807n);
  between(count, 1n, 9223372036854775807n);
  let b = 999999994388136871991102n,
    r = Q;
  while (age > 0n) {
    if (age % 2n) r = half(r * b, Q);
    b = half(b * b, Q);
    age /= 2n;
  }
  const observed = (count > 50000n ? 50000n : count) * Q;
  return observed >= peak * r ? observed : peak * r;
}
export function price(t: bigint, s: bigint) {
  const n = t < ends[0] ? 7n * ends[0] - 5n * t : t < ends[1] ? 2n : 3n;
  const p = half(35n * n * s, 100n * Q * (t < ends[0] ? ends[0] : 1n));
  return p || 1n;
}
export function dig(t: bigint, raw: bigint, s: bigint) {
  between(t, 0n, center);
  between(raw, 0n, 1000000n);
  between(s, Q, 50000n * Q);
  const start = t,
    offered = raw;
  for (const end of ends) {
    if (t >= end || !raw) continue;
    const rate = half(U, price(t, s));
    const need = (end - t + rate - 1n) / rate;
    if (raw >= need) {
      raw -= need;
      t = end;
    } else {
      t += raw * rate;
      raw = 0n;
    }
  }
  return [t, t - start, offered - raw, raw];
}
export function production(
  drill: bigint,
  rig: bigint,
  cap: bigint,
  taps: bigint,
  online: bigint,
  away: bigint,
) {
  between(drill, 0n, 100n);
  between(rig, 0n, 100n);
  between(cap, 0n, 5n);
  between(online, 0n, 86400000n);
  between(taps, 0n, 518400n);
  between(away, 0n, 9223372036854775807n);
  const max = (1n + cap) * 3600000n;
  return [
    taps * (1000000n + 650000n * drill),
    rig * online * 1000n,
    rig * (away > max ? max : away) * 65n,
  ];
}
