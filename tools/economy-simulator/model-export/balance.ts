import { simulate, type StudyHooks } from './engine';
import { scenario, attendance, windowMs, Active, H, applyTicks, type Case } from './launch';
import { geology, END, boundaries, base } from './rules';
import { MAX_SYNC_RAW_POWER } from '../../../src/game/config';
export const presets = {
  final: { cost: [75, 200, 250], growth: 1.16, drill: 0.65, drone: 1, offline: 0.065, step: 3600 },
  starter: { cost: [75, 75, 250], growth: 1.16, drill: 0.65, drone: 1, offline: 0.065, step: 3600 },
  live: { cost: [15, 50, 250], growth: 1.15, drill: 1, drone: 1, offline: 1, step: 7200 },
  original: { cost: [15, 50, 250], growth: 1.18, drill: 0.9, drone: 0.5, offline: 0.4, step: 3600 },
  active: { cost: [65, 180, 250], growth: 1.16, drill: 0.7, drone: 1, offline: 0.08, step: 3600 },
  short: { cost: [65, 180, 250], growth: 1.16, drill: 0.7, drone: 1, offline: 0.12, step: 1800 },
  lean: { cost: [65, 180, 250], growth: 1.18, drill: 1, drone: 0.8, offline: 0.1, step: 3600 },
};
export type Kit = keyof typeof presets;
export function configure(a: Case, k: Kit) {
  const s = scenario(a),
    p = presets[k];
  Object.assign(s.economy, p);
  const costs = p.cost.map((x, i) =>
    Array.from({ length: i === 2 ? 5 : 100 }, (_, l) => Math.floor(x * p.growth ** l)),
  );
  const geo = geology(base);
  geo.cost.fill(1);
  geo.batch = (p) => Math.min(MAX_SYNC_RAW_POWER, Math.floor(p));
  geo.dig = (d, p) => ({
    endingDepthMeters: d + p / 2 ** 20,
    acceptedRawPower: p,
    acceptedDeltaMeters: p / 2 ** 20,
    remainingRawPower: 0,
  });
  return {
    s,
    common: { geo, costs, step: p.step, firstDelay: 5000, fractional: true, openingOre: () => 0 },
  };
}
export function run(a: Case, k: Kit, factors: number[], mult = 1, costTable?: number[][]) {
  const { s, common } = configure(a, k);
  if (costTable) common.costs = costTable;
  const worlds = factors.map((factor) => ({
    factor,
    k,
    mult,
    ...a,
    depth: 0,
    crust: null as number | null,
    core: null as number | null,
    finish: null as number | null,
    raw: 0,
    tail: 0,
    rejected: 0,
  }));
  let scale = 1,
    prev = 0,
    w = 1;
  const active = new Active();
  const seen = new Map<number, number>();
  const sample = a.sample ?? a.size;
  const hooks: StudyHooks = {
    ...common,
    arrivalWindow: (d, id) => windowMs(a, d, id),
    init() {},
    visit() {},
    buy() {},
    exit() {},
    pending() {},
    tick() {},
    schedule(d) {
      if (worlds.every((x) => x.finish)) return 0;
      if (d === 1 && sample < a.size) {
        w = a.size / sample;
        active.queue = active.queue.slice(active.cursor).filter((x) => x[1] < sample);
        active.cursor = 0;
        for (const id of active.last.keys()) if (id >= sample) active.last.delete(id);
      }
      return Math.min(attendance(a, d), d ? sample : a.size);
    },
    receipt(p, t, raw) {
      const denied = p.rejected - (seen.get(p.id) ?? 0);
      seen.set(p.id, p.rejected);
      if (raw) {
        scale = Math.max(
          1,
          Math.min(50000, active.observe(p.id, t) * w),
          scale * 0.98 ** ((t - prev) / H),
        );
        prev = t;
      }
      for (const x of worlds) {
        if (x.finish) continue;
        x.rejected += denied * w;
        if (!raw) continue;
        const f =
          x.depth < 35000 ? 2 + (x.factor - 2) * (1 - x.depth / 35000) : x.depth < 2900000 ? 2 : 3;
        const r = applyTicks(
          x.depth,
          w * raw,
          Math.max(1, Math.round(f * scale * mult)),
          scale * mult,
        );
        x.depth = r.endingDepthMeters;
        x.raw += r.acceptedRawPower;
        x.tail += r.remainingRawPower;
        if (x.depth >= boundaries[0]) x.crust ??= t;
        if (x.depth >= boundaries[1]) x.core ??= t;
        if (x.depth === END) x.finish = t;
      }
    },
  };
  if (simulate(s, false, hooks).depth >= END) throw Error('transport exhausted');
  return worlds;
}
