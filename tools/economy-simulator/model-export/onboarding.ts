import { cost } from './numerical';
import { configure } from './balance';
import { simulate, DAY, type StudyHooks, type Player } from './engine';
export function costs(first: number) {
  return [100, 100, 5].map((limit, i) =>
    Array.from({ length: limit }, (_, l) => Number(cost(i, l, first))),
  );
}
export function player(first: number, profile: string, seed: number) {
  const { s, common } = configure(
    { size: 1, seed, profile, event: 'launch', window: 0, days: 7 },
    'final',
  );
  common.costs = costs(first);
  let drill = -1,
    rig = -1,
    choice = -1,
    full = -1,
    exit = -1,
    dayRig = false,
    returnOre: number[] = [];
  const observe = (p: Player, t: number) => {
    if (choice < 0 && p.levels.filter((l, i) => common.costs[i][l] <= p.ore).length >= 2)
      choice = t;
  };
  const hook: StudyHooks = {
    ...common,
    init() {},
    schedule: () => 1,
    tick() {},
    visit() {},
    receipt() {},
    pending: observe,
    beforePurchase: observe,
    buy(p, t) {
      if (drill < 0 && p.levels[0]) drill = t;
      if (rig < 0 && p.levels[1]) rig = t;
      if (full < 0 && p.levels.every((x) => x > 0)) full = t;
    },
    exit(p, t) {
      if (exit === -1) {
        exit = t;
        returnOre = [1, 8, 24].map((h) => Math.min(h, p.levels[2] + 1) * 234 * p.levels[1]);
      }
      if (t <= DAY) dayRig = p.levels[1] > 0;
    },
  };
  const p = simulate(s, false, hook).players[0];
  return {
    first,
    profile,
    seed,
    drill,
    rig,
    exit,
    automated: rig >= 0 && rig < exit,
    dayRig,
    returnOre,
    choice,
    full,
    manual: p.manual,
    online: p.passive - p.offline,
    offline: p.offline,
    levels: p.levels,
    ore: p.ore,
    rejected: p.rejected,
  };
}
