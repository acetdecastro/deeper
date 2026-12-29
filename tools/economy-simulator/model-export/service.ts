import { rng, simulate, type StudyHooks } from './engine';
import { cfg, Quote, applyTicks, scenario, windowMs, U, type Case } from './launch';
import { geology, settle, base, type Credit } from './rules';
import { MAX_SYNC_RAW_POWER } from '../../../src/game/config';
export type Session = {
  id: number;
  profile: string;
  arrival: number;
  exit: number;
  buy: number | null;
  raw: number;
  packets: { due: number; amount: number }[];
};
export function sessions(
  a: Case,
  delay: number,
  variant?: { s: ReturnType<typeof scenario>; common: Pick<StudyHooks, 'costs' | 'step'> },
) {
  const geo = geology(base),
    visits: Session[] = [];
  geo.cost.fill(1);
  geo.batch = (p) => Math.min(MAX_SYNC_RAW_POWER, Math.floor(p));
  geo.dig = (d, p) => ({
    endingDepthMeters: d + p / 2 ** 20,
    acceptedRawPower: p,
    acceptedDeltaMeters: p / 2 ** 20,
    remainingRawPower: 0,
  });
  const hook: StudyHooks = {
    geo,
    step: 3600,
    fractional: true,
    firstDelay: delay,
    arrivalWindow: (d, id) => windowMs(a, d, id),
    init() {},
    tick() {},
    schedule: (d, n) => n,
    openingOre: () => 0,
    visit(p, t) {
      if (p.first === t)
        visits[p.id] = {
          id: p.id,
          profile: p.key,
          arrival: t,
          exit: p.end,
          buy: null,
          raw: 0,
          packets: [],
        };
    },
    buy(p, t) {
      if (p.start === p.first) visits[p.id].buy ??= t - p.first;
    },
    pending(p, t) {
      if (
        p.start === p.first &&
        p.pending >= 1 &&
        (t === p.end || t === p.follow || (t === p.due && !p.waiting))
      )
        visits[p.id].packets.push({ due: t, amount: geo.batch(p.pending, 0) });
    },
    exit(p) {
      if (p.start === p.first) visits[p.id].raw = p.manual + p.passive;
    },
    receipt() {},
  };
  if (variant) {
    hook.costs = variant.common.costs;
    hook.step = variant.common.step;
  }
  simulate({ ...(variant?.s ?? scenario(a)), days: 1 }, false, hook);
  return visits;
}
type Event = { i: number; t: number; step: number; retries: number };
export function peak(times: number[]) {
  let lo = 0,
    max = 0;
  times
    .sort((a, b) => a - b)
    .forEach((t, i) => {
      while (times[lo] <= t - 1000) lo++;
      max = Math.max(max, i + 1 - lo);
    });
  return max;
}
export function distribution(values: (number | null)[]) {
  const a = values.filter((x): x is number => x !== null).sort((x, y) => x - y);
  return [0, 0.1, 0.5, 0.9, 1].map((q) => {
    if (!a.length) return null;
    const i = (a.length - 1) * q,
      j = Math.floor(i);
    return a[j] + (i - j) * (a[Math.ceil(i)] - a[j]);
  });
}
// Replay the first visit with one serialized outstanding ID per account.
// No session extension while waiting for authentication, queueing or replies.
export function replay(visits: Session[], seed: number, service: string) {
  const [authLo, authHi, rttLo, rttHi, outage, capacity] = cfg.service[service];
  const outcomes = visits.map((v) => {
    const r = rng(seed ^ Math.imul(v.id + 1, 731));
    return {
      auth: v.arrival + Math.round(authLo + r() * (authHi - authLo)),
      rtt: Math.round(rttLo + r() * (rttHi - rttLo)),
      first: null as number | null,
      visible: null as number | null,
      accepted: 0,
      rejected: 0,
      seen: 0,
      effort: null as number | null,
    };
  });
  const credits: (Credit & { seq: number })[] = outcomes.map((o) => ({
    life: 0,
    at: null,
    born: Math.floor(o.auth / 1000),
    manual: 0,
    drone: 0,
    seq: 0,
  }));
  const geo = geology({ ...base, resistance: [1, 1, 1] });
  const quote = new Quote('C2');
  let depth = 0,
    crust: number | null = null;
  const sent: number[] = [],
    landed: number[] = [],
    wait: number[] = [];
  let available = 0;
  // Each wave is merged into the remaining service queue by actual ready time.
  const heap: Event[] = [];
  const before = (a: Event, b: Event) => a.t < b.t || (a.t === b.t && a.i < b.i);
  function push(e: Event) {
    if (e.t > visits[e.i].exit) return;
    let i = heap.length;
    while (i && before(e, heap[(i - 1) >> 1])) {
      heap[i] = heap[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    heap[i] = e;
  }
  visits.forEach((v, i) => {
    if (v.packets.length)
      push({ i, t: Math.max(outcomes[i].auth, v.packets[0].due), step: 0, retries: 0 });
  });
  // Uplink jitter is represented by a common one-way floor. Residual RTT is on response.
  while (heap.length) {
    const { i, t, step, retries } = heap[0],
      last = heap.pop()!;
    if (heap.length) {
      let k = 0;
      while (2 * k + 1 < heap.length) {
        let child = 2 * k + 1;
        if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++;
        if (!before(heap[child], last)) break;
        heap[k] = heap[child];
        k = child;
      }
      heap[k] = last;
    }
    sent.push(t);
    if (t < outage) {
      push({ i, step, t: t + 30000 * 2 ** retries, retries: retries + 1 });
      continue;
    }
    const v = visits[i],
      o = outcomes[i],
      c = credits[i];
    const ingress = t + rttLo / 2;
    const begin = Math.max(ingress, available);
    const finish = (available = begin + (capacity ? 1000 / capacity : 0));
    const ack = finish + o.rtt - rttLo / 2;
    landed.push(finish);
    wait.push(begin - ingress);
    // With positive tick prices, any permitted whole raw qualifies at every layer.
    // Identity conversion here measures eligibility only, never shared meters.
    const result = settle(c, c.seq + 1, finish / 1000, 0, v.packets[step].amount, geo);
    o.accepted += result.acceptedRawPower;
    o.rejected += result.rejected;
    if (result.acceptedRawPower) {
      const cost = quote.post(finish, v.id, depth);
      depth = applyTicks(depth, result.acceptedRawPower, cost, quote.scale).endingDepthMeters;
      if (depth >= 35000 && crust === null) crust = finish;
      if (finish < v.exit) o.first ??= finish - v.arrival;
      if (ack < v.exit) {
        o.visible ??= ack - v.arrival;
        o.seen = o.accepted;
        if (o.seen >= 500) o.effort ??= ack - v.arrival;
      }
    }
    if (step + 1 < v.packets.length)
      push({ i, step: step + 1, t: Math.max(ack, v.packets[step + 1].due), retries: 0 });
  }
  const pending = visits.reduce((n, v, i) => {
    const rest = v.raw - outcomes[i].accepted - outcomes[i].rejected;
    if (rest < -0.000001) throw Error('overdraw');
    return n + rest;
  }, 0);
  const visible = outcomes.filter((x) => x.visible !== null).length;
  const prices = [6000, 2000, 3000];
  // Same acknowledged work at three frozen prices, without changing send eligibility.
  const reaches = (ticks: number) =>
    prices.map((p) => outcomes.filter((o) => o.seen * Math.round(U / p) >= ticks).length);
  const fractional = reaches(1),
    whole = reaches(U);
  if (fractional.some((n) => n !== visible)) throw Error('unrepresentable first tick');
  return {
    service,
    fractional,
    whole,
    effort500: outcomes.filter((o) => o.effort !== null).length,
    effortMs: distribution(outcomes.map((o) => o.effort)),
    firstWaveDepth: depth,
    firstWaveCrust: crust,
    n: visits.length,
    requests: sent.length,
    processed: landed.length,
    peak: peak(sent),
    peakProcessed: peak(landed),
    queue: distribution(wait),
    accepted: outcomes.filter((x) => x.first !== null).length,
    visible,
    left: visits.length - visible,
    creditMs: distribution(outcomes.map((x) => x.first)),
    visibleMs: distribution(outcomes.map((x) => x.visible)),
    firstAwardMs: distribution(outcomes.map((x) => x.visible)),
    buyMs: distribution(visits.map((x) => x.buy)),
    bought: visits.filter((x) => x.buy !== null).length,
    generated: visits.reduce((n, x) => n + x.raw, 0),
    acceptedRaw: outcomes.reduce((n, x) => n + x.accepted, 0),
    pending,
    rejected: outcomes.reduce((n, x) => n + x.rejected, 0),
  };
}
