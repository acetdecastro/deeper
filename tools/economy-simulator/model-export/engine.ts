import {
  AUTO_SYNC_INTERVAL_MS,
  FIRST_SYNC_DELAY_MS,
  MAX_SEQUENTIAL_SYNC_BATCHES,
  SEQUENTIAL_BATCH_DELAY_MS,
  MANUAL_SYNC_COOLDOWN_MS,
  MANUAL_DIGS_PER_SECOND,
  roundFixed,
  addFixed,
  subtractFixedNonNegative,
} from '../../../src/game/config';
import { getDerivedStats } from '../../../src/game/economy/upgrades';
import { calculateOfflineEarnings } from '../../../src/game/engine/simulation';
import { createDigLimiter } from '../../../src/game/manualDig';
import { checked, END, layer, geology, prices, settle, type Economy, type Credit } from './rules';

export const DAY = 86400000;
export const marks = [100, 1000, 10000, 35000, 100000, 500000, 1000000, 2900000, 5000000, END];
export const tiers = [
  1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 1000000,
];
export const strategies = [
  'none',
  'drill',
  'rig',
  'capacitor',
  'balanced',
  'roi',
  'long',
  'inefficient',
];
export const patterns = [
  'stable',
  'organic',
  'decline',
  'viral',
  'spike',
  'abandon',
  'late',
  'rotation',
];
export const resets = ['fresh', 'retained', 'recognition', 'mixed'];
export type Profile = {
  visit: number;
  minutes: number[];
  sessions: number[];
  rate: number[];
  review: number;
  buy: number;
  strategy: string;
  sync: number;
};
export type Scenario = {
  name: string;
  size: number;
  seed: number;
  days: number;
  pattern: string;
  variant: string;
  start: number;
  reset: string;
  strategy: string;
  behavior: string;
  mix: Record<string, number>;
  profiles: Record<string, Profile>;
  economy: Economy;
};
export function rng(seed: number) {
  let x = seed | 0;
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function validate(s: Scenario) {
  const range = (x: number, a: number, b: number) => Number.isFinite(x) && x >= a && x <= b;
  const int = (x: number, a: number, b: number) => Number.isSafeInteger(x) && range(x, a, b);
  const e = s.economy;
  if (
    !int(s.size, 1, 100000) ||
    !int(s.seed, 0, 4294967295) ||
    !int(s.days, 1, 730) ||
    !int(s.start, 0, END - 1) ||
    !patterns.includes(s.pattern) ||
    !resets.includes(s.reset) ||
    !(s.strategy === 'native' || strategies.includes(s.strategy))
  )
    throw Error('Invalid scenario');
  if (
    !range(e.growth, 1, 1.21) ||
    ![e.drill, e.drone, e.offline, e.conversion].every((x) => range(x, 0.01, 3)) ||
    e.resistance.length !== 3 ||
    !e.resistance.every((x) => int(x, 1, 10000))
  )
    throw Error('Invalid economy');
  let sum = 0;
  for (const [key, weight] of Object.entries(s.mix)) {
    const p = s.profiles[key];
    if (
      !p ||
      !range(p.visit, 0, 1) ||
      !range(weight, 0, 1) ||
      !strategies.includes(p.strategy) ||
      !int(p.sync, MANUAL_SYNC_COOLDOWN_MS / 1000, AUTO_SYNC_INTERVAL_MS / 1000) ||
      !int(p.review, 1, 3600) ||
      !range(p.buy, 0, 1)
    )
      throw Error('Invalid behavior ' + key);
    for (const r of [p.rate, p.minutes, p.sessions])
      if (r.length !== 2 || !range(r[0], 0.01, r[1])) throw Error('Invalid range');
    if (
      !Number.isFinite(p.minutes[1]) ||
      !Number.isFinite(p.rate[1]) ||
      p.minutes[1] > 720 ||
      !int(p.sessions[0], 1, 24) ||
      !int(p.sessions[1], 1, 24) ||
      p.rate[1] > 6 ||
      p.minutes[0] * 60 < p.sessions[1]
    )
      throw Error('Invalid session');
    sum += weight;
  }
  if (Math.abs(sum - 1) > 1e-9) throw Error('Weights must sum to one');
}
// Fraction of the panel attending each day. Stable, nested membership.
export function attendance(pattern: string, d: number) {
  switch (pattern) {
    case 'organic':
      return Math.min(1, 0.01 + 0.025 * d);
    case 'decline':
      return 0.05 + 0.95 * 2 ** (-d / 2);
    case 'viral':
      return Math.min(1, 0.001 * 3 ** d);
    case 'spike':
      return d === 2 ? 1 : 0.001;
    case 'abandon':
      return 2 ** (-d / 7);
    case 'late':
      return d < 2 ? 0.1 : 1;
    default:
      return 1;
  }
}
function player(id: number, s: Scenario) {
  const rand = rng(s.seed ^ Math.imul(id + 1, 2654435761));
  let u = rand(),
    key = '';
  for (const [k, w] of Object.entries(s.mix)) {
    key = k;
    u -= w;
    if (u < 0) break;
  }
  const p = s.profiles[key],
    returning = s.reset === 'retained' || (s.reset === 'mixed' && rand() < 0.5);
  const credit: Credit & { seq: number } = {
    life: returning ? 50000000 : 0,
    at: returning ? -43200 : null,
    born: 0,
    manual: 0,
    drone: 0,
    seq: 0,
  };
  return {
    id,
    p,
    key,
    credit,
    prior: credit.life,
    waiting: true,
    policy: s.strategy === 'native' ? p.strategy : s.strategy,
    actions: 0,
    levels: returning ? [60, 60, 5] : [0, 0, 0],
    ore: 0,
    pending: 0,
    manual: 0,
    passive: 0,
    offline: 0,
    manualPool: 0,
    manualMeters: 0,
    meters: 0,
    spent: 0,
    rejected: 0,
    first: -1,
    entry: -1,
    firstMeter: -1,
    upgrade: -1,
    lastBuy: -1,
    buys: 0,
    dominance: -1,
    maxAt: -1,
    highAt: -1,
    highMeters: 0,
    active: 0,
    short: 0,
    firstShort: 0,
    tiers: tiers.map(() => -1),
    requests: [] as number[],
    rateLimited: 0,
    at: 0,
    end: 0,
    last: 0,
    online: false,
    slot: 0,
    count: 0,
    span: 0,
    duration: 0,
    day: 0,
    offset: 0,
    start: 0,
    period: 0,
    review: 0,
    due: 0,
    follow: Infinity,
    batch: 0,
    r: rand,
    limiter: createDigLimiter(),
  };
}
type P = ReturnType<typeof player>;
class Queue {
  a: P[] = [];
  before(x: P, y: P) {
    return x.at < y.at || (x.at === y.at && x.id < y.id);
  }
  push(p: P) {
    let i = this.a.length;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (!this.before(p, this.a[j])) break;
      this.a[i] = this.a[j];
      i = j;
    }
    this.a[i] = p;
  }
  pop() {
    const p = this.a[0],
      q = this.a.pop()!;
    if (this.a.length) {
      let i = 0;
      while (2 * i + 1 < this.a.length) {
        let j = 2 * i + 1;
        if (j + 1 < this.a.length && this.before(this.a[j + 1], this.a[j])) j++;
        if (!this.before(this.a[j], q)) break;
        this.a[i] = this.a[j];
        i = j;
      }
      this.a[i] = q;
    }
    return p;
  }
}
function plan(p: P, d: number, n: number, seed: number, windowMs = Infinity) {
  const r = rng(seed ^ Math.imul(p.id + 1, 1234567) ^ Math.imul(d + 1, 0x9e3779b1));
  p.r = rng(seed ^ Math.imul(p.id + 1, 16807) ^ Math.imul(d + 1, 127));
  const { minutes, sessions } = p.p;
  p.count = sessions[0] + Math.floor(r() * (1 + sessions[1] - sessions[0]));
  p.span = Math.floor(DAY / p.count);
  p.duration = Math.floor((60000 * (minutes[0] + r() * (minutes[1] - minutes[0]))) / p.count);
  p.offset = n === 1 ? 0 : Math.floor(r() * Math.min(windowMs, p.span - p.duration));
  p.day = d * DAY;
  p.slot = 0;
  p.at = p.day + p.offset;
}
function choose(p: P, table: number[][], e: Economy, step = 7200) {
  const price = p.levels.map((l, i) => table[i][l] ?? Infinity);
  const rate = 1000 / p.period,
    gap = 86400 / p.count - p.duration / 1000;
  const ret = step * (1 + p.levels[2]);
  const immediate = [rate * e.drill, e.drone, 0];
  const daily = [
    (rate * e.drill * p.duration) / 1000,
    e.drone * (p.duration / 1000 + Math.min(ret, gap) * e.offline),
    p.levels[1] * e.drone * e.offline * Math.max(0, Math.min(step, gap - ret)),
  ];
  let scores: number[];
  switch (p.policy) {
    case 'none':
      return -1;
    case 'drill':
      scores = [3, 2, 1];
      break;
    case 'rig':
      scores = [1, 3, 2];
      break;
    case 'capacitor':
      scores = [1, 2, 3];
      break;
    case 'balanced':
      scores = [1, 1, p.levels[1] > 0 ? 1 : 0].map((x, i) => x / price[i]);
      break;
    case 'roi':
      scores = immediate.map((x, i) => x / price[i]);
      break;
    case 'long':
      scores = daily.map((x, i) => x / price[i]);
      break;
    default:
      scores = daily.map((x, i) => price[i] / (1 + x));
  }
  let best = -1;
  for (let i = 0; i < 3; i++)
    if (price[i] !== Infinity && scores[i] > 0 && (best < 0 || scores[i] > scores[best])) best = i;
  return best;
}
const stats = (p: P) =>
  getDerivedStats({
    drillLevel: p.levels[0],
    droneLevel: p.levels[1],
    capacitorLevel: p.levels[2],
  });
function earn(p: P, m: number, a: number, t: number) {
  p.manual = addFixed(p.manual, m);
  p.passive = addFixed(p.passive, a);
  p.ore = checked(addFixed(p.ore, m + a));
  p.pending = checked(addFixed(p.pending, m + a));
  p.manualPool += m;
  if (p.dominance < 0 && p.passive > p.manual) p.dominance = t - p.first;
}
function accrue(p: P, t: number, cost: number, e: Economy, exact: boolean) {
  const count = (ms: number) => Math.ceil((ms - p.start) / p.period);
  const from = count(p.last),
    to = count(t);
  const hit = roundFixed(1 + p.levels[0] * e.drill),
    ps = p.levels[1] * e.drone;
  let taps = to - from;
  if (exact) {
    taps = 0;
    for (let i = from; i < to; i++) if (p.limiter(p.start + i * p.period)) taps++;
  }
  p.actions += taps;
  const dt = t - p.last;
  if (p.pending < cost && dt > 0) {
    let lo = 0,
      hi = dt;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (p.pending + (count(p.last + mid) - from) * hit + (ps * mid) / 1000 >= cost) hi = mid;
      else lo = mid + 1;
    }
    p.short += lo;
    if (p.firstMeter < 0) p.firstShort += lo;
  }
  earn(p, roundFixed(taps * hit), roundFixed((ps * dt) / 1000), t);
  p.active += dt;
  p.last = t;
}
// Optional research observer. With no observer, use the frozen 5A.0 scheduler and rules.
export interface StudyHooks {
  costs?: number[][];
  beforePurchase?(p: P, t: number): void;
  step: number;
  fractional: boolean;
  bits?: number;
  openingPending?(p: P): number;
  firstDelay?: number;
  arrivalWindow?(day: number, id: number): number;
  geo: ReturnType<typeof geology>;
  init(p: P): void;
  openingOre(p: P): number;
  schedule(day: number, count: number): number;
  tick(t: number): void;
  visit(p: P, t: number): void;
  buy(p: P, t: number): void;
  receipt(p: P, t: number, raw: number, meters: number, fraction: number): void;
  pending(p: P, t: number): void;
  exit(p: P, t: number): void;
}
export function simulate(s: Scenario, exact = false, study?: StudyHooks) {
  validate(s);
  const e = s.economy,
    g = study?.geo ?? geology(e),
    table = study?.costs ?? prices(e),
    q = new Queue();
  const players = Array.from({ length: s.size }, (_, i) => player(i, s));
  if (study) players.forEach((p) => study.init(p));
  let depth = s.start,
    online = 0,
    peak = 0,
    joined = 0,
    t = 0,
    requests = 0;
  const hits: number[] = marks.map((x) => (x <= depth ? 0 : -1)),
    days: number[] = [],
    curve: number[][] = [];
  const sums = [0, 0, 0];
  let sample = 0;
  function record(at: number) {
    curve.push([at, depth, ...sums.map((x) => (joined ? x / joined : 0)), online, joined]);
  }
  function flush(until: number) {
    while (sample < until) {
      record(sample);
      sample +=
        sample < 3600000 ? 60000 : sample < DAY ? 1800000 : sample < 7 * DAY ? 10800000 : DAY;
    }
  }
  for (let day = 0; day < s.days && depth < END; day++) {
    const planned = Math.round(s.size * attendance(s.pattern, day));
    const n = study?.schedule(day, planned) ?? planned;
    days.push(0);
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (
        s.pattern === 'rotation' &&
        rng(s.seed ^ Math.imul(i + 1, 104729) ^ Math.imul(day + 1, 99991))() >= p.p.visit
      )
        continue;
      plan(p, day, s.size, s.seed, study?.arrivalWindow?.(day, i));
      q.push(p);
    }
    while (q.a.length && depth < END) {
      const p = q.pop();
      t = p.at;
      study?.tick(t);
      flush(t);
      const entering = !p.online;
      if (entering) {
        if (!p.slot) days[day]++;
        if (p.first < 0) {
          if (p.prior) p.highAt = 0;
          joined++;
          p.first = t;
          p.entry = layer(depth);
          p.credit.born = Math.floor(t / 1000);
          p.levels.forEach((l, i) => (sums[i] += l));
        } else {
          const st = stats(p);
          const amount = roundFixed(
            calculateOfflineEarnings(
              p.last,
              t,
              st.orePerSecond,
              st.digPowerPerSecond,
              study ? study.step * (1 + p.levels[2]) : st.maxOfflineSeconds,
            ).rawPowerEarned *
              e.drone *
              e.offline,
          );
          p.offline = addFixed(p.offline, amount);
          earn(p, 0, amount, t);
        }
        p.online = true;
        peak = Math.max(peak, ++online);
        p.start = p.last = t;
        p.end = t + p.duration;
        const [a, b] = p.p.rate;
        p.period = Math.max(
          Math.ceil(1000 / MANUAL_DIGS_PER_SECOND),
          Math.ceil(
            1000 /
              (a +
                rng(
                  s.seed ^
                    Math.imul(p.id + 1, 65537) ^
                    Math.imul(day + 1, 8191) ^
                    Math.imul(p.slot + 1, 31),
                )() *
                  (b - a)),
          ),
        );
        study?.visit(p, t);
        p.review = t;
        p.waiting = true;
        p.due = t + 1000;
        p.follow = Infinity;
        p.batch = 0;
      } else accrue(p, t, g.cost[layer(depth)], e, exact);
      const leaving = t === p.end;
      if (t === p.review && !leaving) {
        study?.beforePurchase?.(p, t);
        p.review += p.p.review * 1000;
        if (p.policy !== 'none' && p.maxAt < 0 && p.r() < p.p.buy) {
          while (true) {
            const i = choose(p, table, e, study?.step);
            if (i < 0) break;
            const cost = table[i][p.levels[i]];
            if (p.ore < cost) break;
            p.ore = subtractFixedNonNegative(p.ore, cost);
            p.spent += cost;
            p.levels[i]++;
            sums[i]++;
            if (!p.buys++) p.upgrade = t - p.first;
            study?.buy(p, t);
            p.lastBuy = t - p.first;
            if (p.highAt < 0 && Math.max(...p.levels) >= 60) {
              p.highAt = t - p.first;
              p.highMeters = p.meters;
            }
            if (p.levels[0] + p.levels[1] + p.levels[2] === 205) p.maxAt = t - p.first;
          }
        }
      }
      study?.pending(p, t);
      const due = t === p.due;
      const request = g.batch(p.pending, depth);
      if (due && p.waiting && !leaving) {
        if (request) p.waiting = false;
        p.due = request ? t + (study?.firstDelay ?? FIRST_SYNC_DELAY_MS) : t + 1000;
      } else if (entering || leaving || due || t === p.follow) {
        const follow = t === p.follow;
        p.follow = Infinity;
        if (!follow) p.batch = 0;
        if (request) {
          while (p.requests.length && p.requests[0] <= t - 60000) p.requests.shift();
          if (p.requests.length >= 20) {
            p.rateLimited++;
            p.due = p.requests[0] + 60000;
          } else {
            p.waiting = false;
            p.requests.push(t);
            p.batch++;
            requests++;
            const amount = p.manualPool / p.pending;
            const r = settle(
              p.credit,
              p.credit.seq + 1,
              t / 1000,
              depth,
              request,
              g,
              study?.fractional,
              study?.bits,
            );
            const retired = r.rejected + r.acceptedRawPower;
            p.manualPool = Math.max(0, p.manualPool - retired * amount);
            p.pending = subtractFixedNonNegative(p.pending, retired);
            p.rejected += r.rejected;
            p.manualMeters += amount * r.acceptedDeltaMeters;
            study?.receipt(p, t, r.acceptedRawPower, r.acceptedDeltaMeters, amount);
            if (r.acceptedDeltaMeters > 0) {
              if (p.firstMeter < 0) p.firstMeter = t - p.first;
              p.meters += r.acceptedDeltaMeters;
              depth = r.endingDepthMeters;
              for (let i = 0; i < marks.length; i++)
                if (hits[i] < 0 && marks[i] <= depth) hits[i] = t;
              for (let i = 0; i < tiers.length; i++)
                if (p.tiers[i] < 0 && tiers[i] <= p.meters) p.tiers[i] = t - p.first;
            }
            p.due = t + p.p.sync * 1000;
            if (
              !leaving &&
              !r.rejected &&
              r.acceptedDeltaMeters &&
              p.batch < MAX_SEQUENTIAL_SYNC_BATCHES &&
              g.batch(p.pending, depth)
            )
              p.follow = t + SEQUENTIAL_BATCH_DELAY_MS;
          }
        } else if (due) p.due = t + 1000;
      }
      if (leaving) {
        study?.exit(p, t);
        p.online = false;
        online--;
        if (++p.slot === p.count) continue;
        p.at = p.day + p.offset + p.slot * p.span;
      } else p.at = Math.min(p.end, p.review, p.due, p.follow);
      q.push(p);
    }
  }
  if (depth !== END) t = s.days * DAY;
  for (const p of players)
    if (p.online) {
      accrue(p, t, g.cost[layer(END)], e, exact);
      study?.exit(p, t);
    }
  flush(t);
  record(t);
  const seen = players.filter((p) => p.first >= 0);
  if (
    seen.reduce((a, p) => a + p.meters, s.start) !== depth ||
    seen.some(
      (p) =>
        Math.abs((study?.openingOre(p) ?? 0) + p.manual + p.passive - p.spent - p.ore) > 0.0001 ||
        Math.abs((study?.openingPending?.(p) ?? 0) + p.manual + p.passive - p.pending - p.credit.life + p.prior - p.rejected) > 0.001,
    )
  )
    throw Error('Conservation failure');
  return { depth, t, days, requests, peak, hits, curve, players: seen };
}
export type Player = ReturnType<typeof player>;
