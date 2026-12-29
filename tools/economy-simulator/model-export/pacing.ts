import { readFileSync } from 'node:fs';
import { DAY, simulate, type Scenario, type Player, type StudyHooks } from './engine';
import { base, geology, boundaries, layer, END, type Economy } from './rules';
import { quant, type Study } from './report';
import { MAX_SYNC_RAW_POWER } from '../../../src/game/config';
const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const initial: Study = read('study.json');
type Model = Economy & {
  firstDelay?: number;
  step: number;
  window: number;
  alpha: number;
  slew: number;
  bias: number;
  interval: number;
  opening: number;
  gate: boolean;
  responsive: boolean;
  fractional: boolean;
};
export const config: {
  models: Record<string, Partial<Model> & { inherit?: string }>;
  panels: Record<string, number>;
  days: number;
  seeds: number;
  firstSeed: number;
  newcomers: number;
} = read('pace.json');
export function model(key: string): Model {
  const m = config.models[key];
  if (!m) throw Error(key);
  const defaults: Model = {
    ...base,
    step: 7200,
    window: 24,
    alpha: 0.5,
    slew: 2,
    bias: 1,
    interval: 1,
    opening: 1,
    gate: false,
    responsive: false,
    fractional: false,
  };
  const value = { ...(m.inherit ? model(m.inherit) : defaults), ...m };
  if (
    !(
      value.interval > 0 &&
      value.window >= value.interval &&
      value.step > 0 &&
      value.alpha > 0 &&
      value.alpha <= 1 &&
      value.slew >= 1 &&
      value.bias > 0 &&
      value.opening >= 1
    )
  )
    throw Error('Invalid pacing');
  return value;
}
const H = DAY / 24,
  unit = 2 ** 20;
// Rates are quoted in integer ticks per raw for fractional settlement.
// Finish the last sub-tick price at a layer with one rounded-up raw payment.
export function excavate(
  d: number,
  power: number,
  prices: number[],
  fractional: boolean,
  cap = END,
) {
  const start = d;
  let left = power;
  while (left > 0 && d < cap) {
    const i = layer(d),
      stop = Math.min(cap, boundaries[i]);
    const price = prices[i];
    if (fractional) {
      const ticks = Math.max(1, Math.round(unit / price));
      const take = Math.min(left, Math.ceil(((stop - d) * unit) / ticks));
      d = Math.min(stop, d + (take * ticks) / unit);
      left -= take;
    } else {
      const n = Math.min(stop - d, Math.floor(left / price));
      if (!n) break;
      d += n;
      left -= n * price;
    }
  }
  return {
    endingDepthMeters: d,
    acceptedDeltaMeters: d - start,
    acceptedRawPower: power - left,
    remainingRawPower: left,
  };
}
export class Control {
  // A UID contributes once to the trailing window. Expire in session order.
  last = new Map<number, number>();
  recent: number[][] = [];
  cursor = 0;
  next: number;
  scale: number;
  peak: number;
  changes = 0;
  reversals = 0;
  direction = 0;
  path: number[][] = [];
  constructor(
    public m: Model,
    prior = 1,
    public launchPeriod = 60000,
  ) {
    this.scale = this.peak = prior;
    this.next = m.fractional ? this.launchPeriod : m.interval * H;
  }
  visit(id: number, t: number) {
    this.last.set(id, t);
    this.recent.push([id, t]);
  }
  advance(t: number) {
    const m = this.m;
    while (t >= this.next) {
      while (
        this.cursor < this.recent.length &&
        this.recent[this.cursor][1] <= this.next - m.window * H
      ) {
        const [id, at] = this.recent[this.cursor++];
        if (this.last.get(id) === at) this.last.delete(id);
      }
      if (this.cursor > 10000) {
        this.recent = this.recent.slice(this.cursor);
        this.cursor = 0;
      }
      const estimate = this.last.size * m.bias * (m.fractional ? Math.max(1, DAY / this.next) : 1);
      const prev = this.scale;
      this.scale = Math.min(
        50000,
        prev * m.slew,
        Math.max(1, prev / m.slew, prev + m.alpha * (estimate - prev)),
      );
      const dir = Math.sign(Math.round(this.scale) - Math.round(prev));
      if (dir) {
        if (this.direction && dir !== this.direction) this.reversals++;
        this.direction = dir;
        this.changes++;
      }
      this.peak = Math.max(this.scale, this.peak);
      if (this.next <= DAY || this.next % (6 * H) === 0)
        this.path.push([this.next / H, this.last.size, Math.round(this.scale)]);
      this.next += m.fractional && this.next < H ? this.launchPeriod : m.interval * H;
    }
  }
}
export type Task = {
  name: string;
  size: number;
  seed: number;
  variant: string;
  behavior?: string;
  start?: number;
  days?: number;
  strategy?: string;
  policy?: string;
  generation?: number;
  prior?: number;
};
type Memory = { levels: number[]; ore: number; life: number; meters: number };
export const ladders = {
  fixed: [1, 5, 10, 25, 100],
  effort: [1, 100, 1000, 10000, 100000],
  hybrid: [1, 100, 1000, 10000, 100000],
  lifetime: [1, 5, 10, 25, 100],
};
type Ladder = keyof typeof ladders;
const keys = Object.keys(ladders) as Ladder[];
const levels = [0, 1, 2];
const ratio = (x: number, y: number) => (y ? x / y : null);
const vector = () => [0, 0, 0];
function record() {
  return {
    visits: 0,
    duration: 0,
    ore: 0,
    buys: 0,
    strict: false,
    first: false,
    firstHit: -1,
    exposure: vector(),
    manual: vector(),
    passive: vector(),
    lastManual: 0,
    lastPassive: 0,
    stage: 0,
    stageM: vector(),
    stageAuto: vector(),
    raw: 0,
    opening: 0,
    prior: 0,
    vet: false,
    previousBuy: -1,
    shopping: 0,
    gap: 0,
    blocked: -1,
    delay: 0,
    blockedRaw: 0,
    badges: [0, 0, 0, 0],
    firstBadges: [0, 0, 0, 0],
    unlock: keys.map(() => [0, 0, 0, 0, 0, 0]),
    last: keys.map(() => -1),
    spacing: keys.map(() => [] as number[]),
  };
}
type Rec = ReturnType<typeof record>;
export function experiment(
  task: Task,
  history: Memory[] = [],
  onCredit?: (player: Player, visit: number, t: number, accepted: number) => void,
) {
  const {
    name,
    size,
    seed,
    variant,
    behavior = 'mix',
    start = 0,
    days = config.days,
    strategy = 'native',
    policy = 'fresh',
    generation = 1,
    prior = 1,
  } = task;
  const m = model(variant);
  const pattern =
    (
      {
        surge: 'late',
        organic: 'organic',
        viral: 'viral',
        influx: 'spike',
        abandon: 'abandon',
      } as Record<string, string>
    )[name.replace('control-', '')] ?? 'stable';
  const mix =
    behavior !== 'mix'
      ? { [behavior]: 1 }
      : ['casual', 'passive', 'dedicated'].includes(name)
        ? { [name]: 0.8, regular: 0.2 }
        : name === 'noExtreme'
          ? { casual: 0.56, regular: 0.3, dedicated: 0.07, passive: 0.07 }
          : name === 'lightMix'
            ? { casual: 0.63, regular: 0.3, passive: 0.07 }
            : initial.mix;
  const s: Scenario = {
    name,
    size,
    seed,
    days,
    pattern,
    variant,
    start,
    strategy,
    behavior,
    reset: 'fresh',
    profiles: initial.profiles,
    mix,
    economy: m,
  };
  const records: Rec[] = [],
    control = new Control(m, prior);
  const geo = geology(m),
    quote = [...m.resistance];
  let cap = END,
    scheduled = 0,
    depth = start,
    half = false;
  const crossed = boundaries.map((d) => (start >= d ? 0 : Infinity));
  let nextTick = 0;
  function capture(p: Player, r: Rec) {
    r.manual[r.stage] += p.manual - r.lastManual;
    r.passive[r.stage] += p.passive - r.lastPassive;
    r.lastManual = p.manual;
    r.lastPassive = p.passive;
    const level = Math.max(...p.levels);
    r.stage = level < 10 ? 0 : level < 50 ? 1 : 2;
  }
  const locked = () => m.gate && depth >= cap;
  if (m.responsive) {
    geo.batch = (power, d) =>
      d >= cap || power < (m.fractional ? 1 : quote[layer(d)])
        ? 0
        : Math.min(MAX_SYNC_RAW_POWER, Math.floor(power));
    geo.dig = (d, power) => excavate(d, power, quote, m.fractional, cap);
  }
  const hook: StudyHooks = {
    step: m.step,
    geo,
    fractional: m.fractional,
    firstDelay: m.firstDelay,
    openingOre: (p) => records[p.id].opening,
    init(p) {
      const r = (records[p.id] = record()),
        prev = history[p.id];
      if (!prev || (policy === 'mixed' && p.id % 2 === 1)) return;
      r.prior = prev.meters;
      r.vet = true;
      p.prior = p.credit.life = prev.life;
      if (prev.life) p.credit.at = -43200;
      if (policy === 'all' || policy === 'mixed' || policy === 'bounded') {
        p.levels = prev.levels.map((x, i) =>
          policy === 'bounded' ? Math.min(x, [5, 5, 1][i]) : x,
        );
        if (policy !== 'bounded') p.ore = prev.ore;
        r.opening = p.ore;
        capture(p, r);
      }
    },
    schedule(day, n) {
      if (name === 'halfway' && !half) {
        if (depth >= END / 2) half = true;
        else n = Math.ceil(n / 2);
      }
      scheduled = Math.max(scheduled, n);
      return n;
    },
    tick(t) {
      if (!m.responsive) return;
      if (t >= nextTick) {
        if (name !== 'newcomer') control.advance(t);
        nextTick = name === 'newcomer' ? Infinity : control.next;
        cap = m.gate
          ? t < 12 * H
            ? 34999
            : t < 3 * DAY
              ? 2899999
              : t < 7 * DAY
                ? END - 1
                : END
          : END;
        for (const i of levels) {
          quote[i] = Math.max(
            1,
            Math.round(m.resistance[i] * control.scale * (i === 0 && t < 12 * H ? m.opening : 1)),
          );
          geo.cost[i] = m.fractional ? 1 : quote[i];
        }
      }
    },
    visit(p, t) {
      if (m.responsive) control.visit(p.id, t);
      const r = records[p.id];
      r.visits++;
      if (r.visits === 1) r.badges[3] = ladders.lifetime.filter((x) => x <= r.prior).length;
    },
    buy(p, t) {
      const r = records[p.id];
      capture(p, r);
      if (t !== r.previousBuy) {
        if (r.previousBuy >= 0) r.gap += t - r.previousBuy;
        r.previousBuy = t;
        r.shopping++;
      }
    },
    receipt(p, t, raw, meters, fraction) {
      const r = records[p.id];
      if (raw < 0 || meters < 0 || depth + meters > END || Boolean(raw) !== Boolean(meters))
        throw Error('Invalid settlement');
      depth += meters;
      r.raw += raw;
      if (depth >= 35000 && crossed[0] === Infinity) crossed[0] = t;
      if (depth >= 2900000 && crossed[1] === Infinity) crossed[1] = t;
      // pool has already settled. Use the original submission ratio supplied by the engine.
      r.stageM[r.stage] += meters * fraction;
      r.stageAuto[r.stage] += meters * (1 - fraction);
      if (meters > 0) {
        onCredit?.(p, r.visits, t, r.raw);
        if (r.visits === 1) {
          r.first = true;
          if (t < p.end) r.strict = true;
        }
        if (r.blocked >= 0) {
          r.delay += t - r.blocked;
          r.blocked = -1;
          r.blockedRaw = 0;
        }
      }
      for (let j = 0; j < keys.length; j++) {
        const k = keys[j],
          before = r.badges[j];
        const value =
          k === 'fixed'
            ? p.meters + meters
            : k === 'lifetime'
              ? r.prior + p.meters + meters
              : r.raw;
        while (
          r.badges[j] < 5 &&
          value >= ladders[k][r.badges[j]] &&
          (k !== 'hybrid' || r.visits >= [1, 2, 3, 5, 10][r.badges[j]]) &&
          meters > 0
        ) {
          if (r.last[j] >= 0) r.spacing[j].push(t - r.last[j]);
          r.last[j] = t;
          r.badges[j]++;
        }
        const count = r.badges[j] - before;
        if (r.firstHit < 0 && j === 0 && meters > 0) r.firstHit = count;
        r.unlock[j][count]++;
      }
    },
    pending(p, t) {
      if (
        locked() &&
        p.pending >= 1 &&
        (t === p.end || t === p.start || t === p.due || t === p.follow)
      ) {
        const r = records[p.id];
        if (r.blocked < 0) r.blocked = t;
        r.blockedRaw = p.pending;
      }
    },
    exit(p, t) {
      const r = records[p.id];
      capture(p, r);
      for (const i of levels)
        r.exposure[i] += Math.max(
          0,
          Math.min(t, crossed[i]) - Math.max(p.start, i ? crossed[i - 1] : 0),
        );
      if (r.visits === 1) {
        r.duration = t - p.start;
        r.ore = p.manual + p.passive;
        r.buys = p.buys;
        r.firstBadges = [...r.badges];
      }
    },
  };
  // Tag raw generated during each segment by equipment stage, and time by actual crossing.
  const result = simulate(s, false, hook);
  if (result.players.some((p) => records[p.id].exposure.reduce((a, b) => a + b, 0) !== p.active))
    throw Error('Exposure drift');
  if (depth !== result.depth) throw Error('Depth drift');
  const { players, t, hits } = result;
  const next: Memory[] = Array.from(
    { length: size },
    (_, i) => history[i] ?? { levels: [0, 0, 0], life: 0, meters: 0, ore: 0 },
  );
  for (const p of players) {
    const r = records[p.id];
    next[p.id] = { levels: p.levels, ore: p.ore, meters: r.prior + p.meters, life: p.credit.life };
  }
  return { s, result, records, next, control, scheduled, quote };
}

type Trial = ReturnType<typeof experiment>;
function cohort(players: Player[], records: Rec[], detail = false) {
  const n = players.length;
  const sum = (f: (p: Player, r: Rec) => number) =>
    players.reduce((x, p) => x + f(p, records[p.id]), 0);
  const med = (f: (p: Player, r: Rec) => number) =>
    quant(players.map((p) => f(p, records[p.id])).filter((x) => x >= 0));
  const first = sum((p, r) => +r.first),
    meters = sum((p) => p.meters),
    manual = sum((p) => p.manual),
    passive = sum((p) => p.passive);
  const purchases = sum((p, r) => Math.max(0, r.shopping - 1)),
    spent = sum((p) => p.spent);
  const badges = Object.fromEntries(
    keys.map((k, i) => [
      k,
      {
        reached: ladders[k].map((_, j) => sum((p, r) => +(r.badges[i] > j))),
        first: ladders[k].map((_, j) => sum((p, r) => +(r.firstBadges[i] > j))),
        unlock: Array.from({ length: 6 }, (_, j) => sum((p, r) => r.unlock[i][j])),
        gap: quant(players.flatMap((p) => records[p.id].spacing[i])),
      },
    ]),
  );
  const basic = {
    n,
    contributors: sum((p) => +(p.meters > 0)),
    first,
    strict: sum((p, r) => +r.strict),
    firstMeter: med((p) => p.firstMeter),
    firstBuy: med((p) => p.upgrade),
    firstOre: med((p, r) => r.ore),
    firstBuys: med((p, r) => r.buys),
    duration: med((p, r) => r.duration),
    five: sum((p, r) => +(r.firstHit === 5)),
    meters,
    manual,
    passive,
    accepted: sum((p, r) => r.raw),
    manualM: sum((p) => p.manualMeters),
    badges,
  };
  if (!detail) return basic;
  const pending = sum((p) => p.pending),
    rejected = sum((p) => p.rejected);
  const all = {
    ...basic,
    spent,
    ore: sum((p) => p.ore),
    active: sum((p) => p.active),
    pending,
    rejected,
    fraction: sum((p) => p.pending % 1),
    deferred: sum((p, r) => r.blockedRaw),
    held: sum((p, r) => +(r.blocked >= 0 || r.delay > 0)),
    delay: med((p, r) => (r.delay > 0 ? r.delay : -1)),
    roi: ratio(manual + passive - spent - sum((p) => p.actions), spent),
    buyGap: ratio(
      sum((p, r) => r.gap),
      purchases,
    ),
    maxed: sum((p) => +(p.maxAt >= 0)),
    maxAt: med((p) => p.maxAt),
    kit: levels.map((i) =>
      ratio(
        sum((p) => p.levels[i]),
        n,
      ),
    ),
    experienced: levels.map((i) => sum((p, r) => +(r.exposure[i] > 0))),
    activeByLayer: levels.map((i) => sum((p, r) => r.exposure[i])),
    stages: levels.map((i) => [
      sum((p, r) => r.manual[i]),
      sum((p, r) => r.passive[i]),
      sum((p, r) => r.stageM[i]),
      sum((p, r) => r.stageAuto[i]),
    ]),
  };
  if (
    Math.abs(manual + passive - pending - rejected - basic.accepted) > 0.001 * n + 0.00001 ||
    all.deferred > pending + 0.0001
  )
    throw Error('Power drift');
  return all;
}
export function summarize(task: Task, trial: Trial) {
  const { result: r, records, control, scheduled, s } = trial;
  const complete = r.depth === END,
    ps = r.players;
  const total = cohort(ps, records, true);
  const groups: Record<string, ReturnType<typeof cohort>> = {};
  if (task.size > 1) {
    for (const key of Object.keys(s.mix))
      groups[key] = cohort(
        ps.filter((p) => p.key === key),
        records,
      );
    for (const i of levels)
      groups[['Crust', 'Mantle', 'Core'][i]] = cohort(
        ps.filter((p) => p.entry === i),
        records,
      );
    if (task.policy)
      for (const vet of [true, false])
        groups[vet ? 'veteran' : 'new'] = cohort(
          ps.filter((p) => records[p.id].vet === vet),
          records,
        );
  }
  const planned =
    s.pattern === 'organic' ||
    s.pattern === 'viral' ||
    s.pattern === 'spike' ||
    task.name === 'halfway'
      ? s.size
      : scheduled;
  return {
    ...task,
    ...total,
    complete,
    scheduled,
    after: complete ? planned - ps.length : 0,
    peak: r.peak,
    dau: Math.max(...r.days),
    depth: r.depth,
    end: r.t,
    finish: complete ? r.t : null,
    mantle: r.hits[3] < 0 ? null : r.hits[3],
    core: r.hits[7] < 0 ? null : r.hits[7],
    changes: control.changes,
    reversals: control.reversals,
    peakScale: control.peak,
    lastScale: control.scale,
    series: task.size > 1 ? control.path : [],
    groups,
  };
}
