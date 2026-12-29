import { rng } from './engine';
import { applyTicks, Quote } from './launch';
import { distribution } from './service';
export function order(size: number, seed: number, pattern: string, policy: string) {
  const r = rng(seed);
  const entries = Array.from({ length: size }, (_, id) => {
    const delay = r(),
      tie = r();
    const t =
      pattern === 'latency'
        ? 75 + Math.floor(delay * 1425)
        : pattern === 'stagger'
          ? Math.floor(delay * 60000)
          : pattern === 'offset'
            ? 1700 + Math.floor(delay * 1425)
            : 0;
    return { id, t, tie: pattern === 'ordered' ? id : tie };
  }).sort((a, b) => a.t - b.t || a.tie - b.tie);
  const ms = policy === '2s' ? 2000 : policy === '500ms' ? 500 : 0;
  const yields: number[] = [],
    wait: number[] = [];
  const book = new Quote('C2');
  let depth = 0;
  for (let i = 0; i < size; ) {
    const e = entries[i],
      close = ms ? ms * (1 + Math.floor(e.t / ms)) : e.t;
    let j = i + 1;
    while (j < size && entries[j].t < close) j++;
    for (let k = i; k < j; k++) book.post(close, entries[k].id, depth);
    const n = policy === 'floor' ? Math.max(25, j) : policy === 'smooth' ? Math.hypot(25, j) : j;
    const f = policy === 'rawRank' ? 0.35 * (7 - (5 * depth) / 35000) : 6 - (4 * depth) / 35000;
    const price = policy === 'C2' ? book.price : Math.max(1, Math.round(f * n));
    const x = applyTicks(depth, 10 * (j - i), price, n);
    depth = x.endingDepthMeters;
    for (let k = i; k < j; k++) {
      yields.push(x.acceptedDeltaMeters / (j - i));
      wait.push(close - entries[k].t);
    }
    i = j;
  }
  const sum = yields.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - depth) > 1e-8) throw Error('Group credit mismatch');
  return {
    size,
    seed,
    pattern,
    policy,
    depth,
    first: yields[0],
    last: yields.at(-1)!,
    ratio: yields[0] / yields.at(-1)!,
    firstShare: yields.slice(0, Math.ceil(size * 0.01)).reduce((a, b) => a + b, 0) / sum,
    personalRatio: policy === 'rawRank' ? 1 : yields[0] / yields.at(-1)!,
    id0: yields[entries.findIndex((x) => x.id === 0)],
    meters: distribution(yields),
    wait: distribution(wait),
  };
}
// Reprice an unchanged accepted tape only up to first passage of 35 km.
export function opening(tape: { id: number; t: number; raw: number }[], ms: number, floor = 1) {
  const q = new Quote('C2');
  let d = 0,
    prev = 0,
    scale = 1;
  for (let i = 0; i < tape.length; ) {
    const t = ms ? ms * (1 + Math.floor(tape[i].t / ms)) : tape[i].t;
    let j = i + 1,
      raw = tape[i].raw;
    while (j < tape.length && tape[j].t < t) {
      raw += tape[j].raw;
      j++;
    }
    for (let k = i; k < j; k++) q.active.observe(tape[k].id, t);
    scale = Math.max(1, q.active.last.size, scale * 0.98 ** ((t - prev) / 3600000));
    prev = t;
    const n = Math.max(floor, scale) * 0.35;
    d = applyTicks(d, raw, Math.max(1, Math.round(n * (7 - (5 * d) / 35000))), n).endingDepthMeters;
    if (d >= 35000) return t;
    i = j;
  }
  return null;
}
