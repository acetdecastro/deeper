import {
  simulate,
  DAY,
  tiers,
  marks,
  validate,
  type Scenario,
  type Profile,
  type Player,
} from './engine';
import { END, base, type Economy } from './rules';

type Case = {
  name: string;
  size?: number;
  sizes?: number[];
  behavior?: string;
  behaviors?: 'all' | string[];
  strategy?: string;
  strategies?: string[];
  resets?: string[];
  pattern?: string;
  variants?: 'all' | string[];
  starts?: number[];
  days?: number;
  mix?: Record<string, number>;
};
export type Study = {
  profiles: Record<string, Profile>;
  mix: Record<string, number>;
  days: number;
  seeds: number[];
  variants: Record<string, Partial<Economy>>;
  cases: Case[];
};
export function* expand(cfg: Study) {
  if (!cfg.cases.length || !cfg.seeds.length || new Set(cfg.seeds).size !== cfg.seeds.length)
    throw Error('Supply cases and distinct seeds');
  for (const c of cfg.cases)
    for (const size of c.sizes ?? [c.size ?? 1])
      for (const behavior of c.behaviors === 'all'
        ? Object.keys(cfg.profiles)
        : (c.behaviors ?? [c.behavior ?? 'mix']))
        for (const variant of c.variants === 'all'
          ? Object.keys(cfg.variants)
          : (c.variants ?? ['current']))
          for (const start of c.starts ?? [0])
            for (const reset of c.resets ?? ['fresh'])
              for (const strategy of c.strategies ?? [c.strategy ?? 'native'])
                for (const seed of cfg.seeds) {
                  if (
                    !Object.hasOwn(cfg.variants, variant) ||
                    Object.keys(cfg.variants[variant]).some((k) => !Object.hasOwn(base, k))
                  )
                    throw Error('Unknown economy ' + variant);
                  const s = {
                    name: c.name,
                    size,
                    behavior,
                    variant,
                    start,
                    reset,
                    strategy,
                    seed,
                    days: c.days ?? cfg.days,
                    pattern: c.pattern ?? 'stable',
                    profiles: cfg.profiles,
                    mix: behavior === 'mix' ? (c.mix ?? cfg.mix) : { [behavior]: 1 },
                    economy: { ...base, ...cfg.variants[variant] },
                  };
                  validate(s);
                  yield s;
                }
}
export function quant(a: number[], q = 0.5) {
  return a.length ? a.sort((x, y) => x - y)[Math.ceil((a.length - 1) * q)] : null;
}
const ratio = (x: number, y: number) => (y ? x / y : null);
function metrics(players: Player[]) {
  const n = players.length;
  const sum = (f: (p: Player) => number) => players.reduce((a, p) => a + f(p), 0);
  const med = (f: (p: Player) => number) => quant(players.map(f).filter((v) => v >= 0));
  const manual = sum((p) => p.manual),
    passive = sum((p) => p.passive),
    earned = manual + passive,
    spent = sum((p) => p.spent),
    meters = sum((p) => p.meters),
    active = sum((p) => p.active);
  const scores = players.map((p) => p.meters).sort((a, b) => a - b);
  const buys = sum((p) => p.buys),
    gaps = sum((p) => (p.buys ? 1 : 0));
  return {
    n,
    contributors: scores.filter((x) => x > 0).length,
    manual,
    passive,
    offline: sum((p) => p.offline),
    earned,
    spent,
    ore: sum((p) => p.ore),
    pending: sum((p) => p.pending),
    accepted: sum((p) => p.credit.life - p.prior),
    rejected: sum((p) => p.rejected),
    limited: sum((p) => p.rateLimited),
    meters,
    manualMeters: sum((p) => p.manualMeters),
    active,
    rawPerMin: ratio(earned, active / 60000),
    metersPerMin: ratio(meters, active / 60000),
    roi: ratio(earned - sum((p) => p.actions) - spent, spent),
    buys,
    firstBuy: med((p) => p.upgrade),
    buyGap: ratio(
      sum((p) => p.lastBuy - p.upgrade),
      buys - gaps,
    ),
    firstMeter: med((p) => p.firstMeter),
    short: sum((p) => p.short),
    firstShort: med((p) => p.firstShort),
    dominance: med((p) => p.dominance),
    high: sum((p) => +(p.highAt >= 0)),
    afterHigh: sum((p) => (p.highAt >= 0 ? p.meters - p.highMeters : 0)),
    maxed: sum((p) => +(p.maxAt >= 0)),
    maxAt: med((p) => p.maxAt),
    drill: ratio(
      sum((p) => p.levels[0]),
      n,
    ),
    rig: ratio(
      sum((p) => p.levels[1]),
      n,
    ),
    capacitor: ratio(
      sum((p) => p.levels[2]),
      n,
    ),
    topShare: ratio(
      scores.slice(-Math.ceil(n / 10)).reduce((a, b) => a + b, 0),
      meters,
    ),
    distribution: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1].map(
      (q) => scores[Math.ceil((n - 1) * q)] ?? null,
    ),
    ...Object.fromEntries(
      tiers.flatMap((tier, i) => [
        ['hit' + tier, sum((p) => +(p.tiers[i] >= 0))],
        ['ms' + tier, med((p) => p.tiers[i])],
      ]),
    ),
  };
}
export function run(s: Scenario, exact = false) {
  const { depth, t, days, requests, peak, hits, curve, players } = simulate(s, exact);
  const { profiles, economy, mix, ...labels } = s;
  const duration = (lo: number, hi: number) => Math.max(0, hi - lo) / t;
  const m = hits[3] < 0 ? t : hits[3],
    core = hits[7] < 0 ? t : hits[7];
  const groups: Record<string, ReturnType<typeof metrics>> = {};
  for (const key of Object.keys(mix)) {
    const group = players.filter((p) => p.key === key);
    if (group.length) groups[key] = metrics(group);
  }
  return {
    summary: {
      ...labels,
      registered: s.size,
      depth,
      elapsed: t,
      complete: depth === END,
      requests,
      peak,
      firstDAU: days[0],
      maxDAU: Math.max(...days),
      meanDAU: days.reduce((a, b) => a + b, 0) / days.length,
      crust: duration(0, m),
      mantle: duration(m, core),
      core: duration(core, t),
      ...Object.fromEntries(marks.map((v, i) => ['world' + v, hits[i] < 0 ? null : hits[i]])),
      ...Object.fromEntries(
        ['Crust', 'Mantle', 'Core'].map((k, i) => [
          'joined' + k,
          players.filter((p) => p.entry === i).length,
        ]),
      ),
      ...metrics(players),
    },
    curve,
    days,
    groups,
  };
}
export function csv(rows: Record<string, unknown>[]) {
  const keys = Object.keys(rows[0]);
  function quote(v: unknown) {
    const value = Array.isArray(v) ? v.join('|') : String(v ?? '');
    return (
      '"' +
      (typeof v === 'string' && /^[=+@-]/.test(value) ? "'" : '') +
      value.replaceAll('"', '""') +
      '"'
    );
  }
  return (
    [keys.join(','), ...rows.map((row) => keys.map((k) => quote(row[k])).join(','))].join('\n') +
    '\n'
  );
}
