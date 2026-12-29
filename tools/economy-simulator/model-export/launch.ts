import { readFileSync } from 'node:fs';
import { DAY, simulate, type StudyHooks, type Scenario } from './engine';
import { geology, boundaries, layer, END } from './rules';
import { Control, model, excavate } from './pacing';
import { MAX_SYNC_RAW_POWER } from '../../../src/game/config';
import type { Study } from './report';
const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const original: Study = read('study.json');
export const cfg: {
  windows: number[];
  panels: Record<string, number>;
  firstSeed: number;
  days: number;
  sample: number;
  eventSeeds: number;
  events: string[];
  c2: { floor: number; cap: number; decay: number; opening: number; taper: number; bits: number };
  service: Record<string, number[]>;
} = read('launch.json');
export const H = DAY / 24,
  U = 2 ** cfg.c2.bits;
export type Kind = 'C' | 'quick' | 'fast' | 'bounded' | 'C2';
export type Case = {
  size: number;
  seed: number;
  window: number;
  event: string;
  sample?: number;
  days?: number;
  profile?: string;
};
export function scenario(a: Case): Scenario {
  return {
    size: a.size,
    seed: a.seed,
    days: a.days ?? cfg.days,
    name: a.event,
    pattern: 'stable',
    reset: 'fresh',
    start: 0,
    behavior: 'mix',
    variant: 'quick',
    strategy: 'native',
    economy: model('quick'),
    mix: a.profile ? { [a.profile]: 1 } : original.mix,
    profiles: original.profiles,
  };
}
export function attendance(a: Case, d: number) {
  const f =
    a.event === 'viral24'
      ? d === 0
        ? 0.05
        : Math.min(1, 0.2 * 3 ** (d - 1))
      : a.event === 'influencer'
        ? d < 3
          ? 0.1
          : 1
        : a.event === 'decline'
          ? Math.max(0.05, 0.5 ** (d / 2))
          : a.event === 'spikes'
            ? [1, 5, 10].includes(d)
              ? 1
              : 0.1
            : 1;
  return Math.max(1, Math.round(a.size * f));
}
export function windowMs(a: Case, d: number, id: number) {
  if (
    (a.event === 'influencer' && d === 3 && id >= attendance(a, 2)) ||
    (a.event === 'spikes' && [1, 5, 10].includes(d))
  )
    return 10000;
  return d === 0 && a.window >= 0 ? a.window * 1000 : Infinity;
}
// Distinct recently accepted UIDs. Membership is updated only for positive work.
// Expiry is exact, including when there is no traffic between two requests.
export class Active {
  last = new Map<number, number>();
  queue: number[][] = [];
  cursor = 0;
  observe(id: number, t: number) {
    while (this.cursor < this.queue.length && this.queue[this.cursor][0] <= t - DAY) {
      const [time, k] = this.queue[this.cursor++];
      if (this.last.get(k) === time) this.last.delete(k);
    }
    if (this.cursor > 8192) {
      this.queue = this.queue.slice(this.cursor);
      this.cursor = 0;
    }
    this.last.set(id, t);
    this.queue.push([t, id]);
    return this.last.size;
  }
}
export class Quote {
  active = new Active();
  scale = 1;
  previous = 0;
  price = 1;
  constructor(public kind: Kind) {}
  post(t: number, id: number, d: number, weight = 1) {
    const c = cfg.c2;
    const count = Math.min(c.cap, this.active.observe(id, t) * weight);
    // A continuous peak envelope can fall at most 2% per elapsed hour.
    this.scale =
      this.kind === 'bounded'
        ? count
        : Math.max(c.floor, count, this.scale * c.decay ** ((t - this.previous) / H));
    this.previous = t;
    const factor =
      this.kind === 'bounded'
        ? d < 35000 && t < 12 * H
          ? 12
          : [1, 2, 3][layer(d)]
        : d < 35000
          ? c.taper + (c.opening - c.taper) * (1 - d / 35000)
          : d < 2900000
            ? 2
            : 3;
    this.price = Math.max(1, Math.round(factor * this.scale));
    return this.price;
  }
}
// One quote for an atomic submission. Split on exact geology boundaries.
export function applyTicks(d: number, power: number, price: number, scale: number) {
  const start = d;
  let left = power;
  while (left && d < END) {
    const i = layer(d),
      rate = Math.max(1, Math.round(U / price));
    const take = Math.min(left, Math.ceil(((boundaries[i] - d) * U) / rate));
    d = Math.min(boundaries[i], d + (take * rate) / U);
    left -= take;
    price = Math.round((i + 2) * scale);
  }
  return {
    endingDepthMeters: d,
    acceptedDeltaMeters: d - start,
    acceptedRawPower: power - left,
    remainingRawPower: left,
  };
}
class World {
  old = new Control(model('C'));
  quote: Quote;
  depth = 0;
  times: (number | null)[] = [null, null, null];
  raw = 0;
  rejected = 0;
  residual = 0;
  requests = 0;
  curve: number[][] = [];
  last = -1;
  constructor(public kind: Kind) {
    this.quote = new Quote(kind);
  }
  receive(t: number, id: number, raw: number, rejected: number, weight: number) {
    if (this.depth >= END) return;
    this.requests += weight;
    this.rejected += weight * rejected;
    if (!raw) return;
    const adaptive = this.kind === 'C2' || this.kind === 'bounded';
    let price: number, scale: number;
    if (adaptive) {
      price = this.quote.post(t, id, this.depth, weight);
      scale = this.quote.scale;
    } else {
      scale = this.old.scale;
      price = Math.round(
        scale * (this.depth < 35000 && t < 12 * H ? 12 : [1, 2, 3][layer(this.depth)]),
      );
    }
    const x = adaptive
      ? applyTicks(this.depth, raw * weight, price, scale)
      : excavate(
          this.depth,
          raw * weight,
          [t < 12 * H ? 12 : 1, 2, 3].map((x) => Math.round(x * scale)),
          true,
        );
    if (
      x.endingDepthMeters < this.depth ||
      x.acceptedRawPower + x.remainingRawPower !== raw * weight
    )
      throw Error('nonmonotone');
    this.depth = x.endingDepthMeters;
    this.raw += x.acceptedRawPower;
    this.residual += x.remainingRawPower;
    let cross = false;
    boundaries.forEach((b, i) => {
      if (this.times[i] === null && this.depth >= b) {
        this.times[i] = t;
        cross = true;
      }
    });
    if (!this.curve.length || cross || t - this.last >= (t < H ? 60000 : t < DAY ? H : DAY)) {
      this.curve.push([t, Math.round(scale), price, this.depth]);
      this.last = t;
    }
  }
}
export function runPanel(a: Case, delay: number) {
  const worlds = (delay === 30000 ? ['C'] : ['quick', 'fast', 'bounded', 'C2']).map(
    (k) => new World(k as Kind),
  );
  const sample = a.sample ?? a.size;
  if (!Number.isInteger(a.size / sample) || sample <= 0 || sample > a.size)
    throw Error('panel must divide population');
  const geo = geology(model('quick'));
  geo.cost.fill(1);
  geo.batch = (p) => Math.min(MAX_SYNC_RAW_POWER, Math.floor(p));
  // Neutral transport counter. Each candidate sees identical upstream raw requests.
  geo.dig = (d, p) => ({
    endingDepthMeters: d + p / 2 ** 20,
    acceptedRawPower: p,
    acceptedDeltaMeters: p / 2 ** 20,
    remainingRawPower: 0,
  });
  let weight = 1;
  const legacy = worlds.filter((w) => !['C2', 'bounded'].includes(w.kind));
  const hook: StudyHooks = {
    step: 3600,
    fractional: true,
    firstDelay: delay,
    geo,
    arrivalWindow: (d, id) => windowMs(a, d, id),
    init(p) {
      if (a.event === 'return') {
        p.levels = [60, 60, 5];
        p.prior = p.credit.life = 50000000;
        p.credit.at = -43200;
      }
    },
    openingOre: () => 0,
    schedule(d, n) {
      if (worlds.every((w) => w.depth === END)) return 0;

      if (d === 1 && sample < a.size) {
        weight = a.size / sample;
        for (const w of worlds) {
          // Preserve the sampled identities' previous visits across the day boundary.
          const q = w.quote.active;
          q.queue = q.queue.slice(q.cursor).filter((x) => x[1] < sample);
          q.cursor = 0;
          for (const id of q.last.keys()) if (id >= sample) q.last.delete(id);
          const c = w.old;
          c.advance(DAY);
          c.recent = c.recent.slice(c.cursor).filter((x) => x[0] < sample);
          c.cursor = 0;
          for (const id of c.last.keys()) if (id >= sample) c.last.delete(id);
          c.m.bias = weight;
        }
      }
      return Math.min(attendance(a, d), d ? sample : a.size);
    },
    tick() {},
    visit(p, t) {
      for (const w of legacy)
        if (w.depth < END) {
          w.old.advance(t);
          w.old.visit(p.id, t);
        }
    },
    buy() {},
    exit() {},
    pending() {},
    receipt(p, t, raw) {
      for (const w of worlds) {
        if (w.depth >= END) continue;
        if (w.kind === 'fast') {
          // Same C extrapolation but per second for the first hour.
          w.old.advance(t);
        } else if (w.kind === 'C' || w.kind === 'quick') w.old.advance(t);
        w.receive(t, p.id, raw, p.rejected - (seen.get(p.id) ?? 0), weight);
      }
      seen.set(p.id, p.rejected);
    },
  };
  const seen = new Map<number, number>();
  for (const w of legacy)
    if (w.kind === 'fast') {
      w.old.next = w.old.launchPeriod = 1000;
    }
  const sim = simulate(scenario(a), false, hook);
  if (sim.depth >= END) throw Error('transport capacity');
  return worlds.map((w) => ({
    ...a,
    sample,
    kind: w.kind,
    crust: w.times[0],
    core: w.times[1],
    finish: w.times[2],
    depth: w.depth,
    raw: w.raw,
    rejected: w.rejected,
    residual: w.residual,
    requests: w.requests,
    curve: w.curve,
  }));
}
