import { DAY, simulate, type Player, type StudyHooks } from './engine';
import { configure, presets, type Kit } from './balance';

import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
const emit = (x: object) => appendFileSync(file, JSON.stringify(x) + '\n');
function observe(k: Kit, profile: string, seed: number, mode: string, strategy = 'native') {
  const { s, common } = configure(
    {
      size: 1,
      seed,
      event: 'launch',
      window: 0,
      profile,
      days: mode === 'timeline' ? 60 : mode === 'focus' ? 1 : 28,
    },
    k,
  );
  s.strategy = strategy;
  s.profiles = { ...s.profiles };
  if (mode === 'focus')
    s.profiles[profile] = { ...s.profiles[profile], minutes: [30, 30], sessions: [1, 1] };
  const buys: number[][] = [],
    afford = [-1, -1, -1],
    points: number[][] = [];
  let decision = -1,
    choice = -1,
    visits = 0,
    last = -1,
    gap = 0,
    prev = 0;
  const stages: number[] = [];
  const seeded = ['dig', 'collect'].includes(mode);
  function check(p: Player, t: number) {
    if (t >= DAY && mode !== 'timeline') return;
    const available = common.costs.map((x, i) => p.ore >= x[p.levels[i]]);
    if (available.filter(Boolean).length >= 2 && choice < 0) choice = t;
    for (let i = 0; i < 3; i++) if (afford[i] < 0 && (p.levels[i] || available[i])) afford[i] = t;
  }
  const hook: StudyHooks = {
    ...common,
    beforePurchase: check,
    init(p) {
      if (seeded) {
        p.levels[1] = 1;
        p.credit.life = p.prior = 200;
        p.credit.at = -43200;
      }
    },
    schedule: () => 1,
    tick() {},
    visit(p) {
      visits++;
      if (mode === 'collect') p.period = Infinity;
    },
    receipt() {},
    exit(p, t) {
      const day = Math.floor((t - 1) / DAY);
      if ([0, 6, 27].includes(day)) stages[[0, 6, 27].indexOf(day)] = p.manual + p.passive;
    },
    buy(p, t) {
      const i = p.levels.findIndex((l, i) => l > (buys.at(-1)?.[i + 2] ?? +(seeded && i === 1)));
      if (t < DAY || mode === 'timeline') buys.push([t, i, ...p.levels, p.active, p.ore]);
      gap = Math.max(gap, p.active - prev);
      prev = p.active;
      if (decision < 0 && p.levels.every((l) => l > 0)) decision = t;
    },
    pending(p, t) {
      check(p, t);
      // Keep event snapshots for joining to actual expedition cutoff times.
      if (
        (mode === 'timeline' || mode === 'focus') &&
        (t < 1800000 || t - last >= 60000 || t === p.end || t === p.start || buys.at(-1)?.[0] === t)
      ) {
        points.push([t, p.manual, p.passive - p.offline, p.offline, ...p.levels, p.active, p.ore]);
        last = t;
      }
    },
  };
  const p = simulate(s, false, hook).players[0];
  const raw = p.manual + p.passive;
  if (p.rejected > 0 && mode !== 'timeline' && k === 'final') throw Error('denied ' + p.rejected);
  emit({
    k,
    profile,
    seed,
    mode,
    strategy,
    stages,
    manual: p.manual,
    online: p.passive - p.offline,
    offline: p.offline,
    raw,
    levels: p.levels,
    visits,
    actions: p.actions,
    denied: p.rejected,
    afford,
    choice,
    decision,
    gap: Math.max(gap, p.active - prev),
    first: [0, 1, 2].map((i) => buys.find((x) => x[1] === i)?.[0] ?? -1),
    buys: mode === 'timeline' || mode === 'focus' ? buys : [],
    points,
  });
}
for (let seed = 4101; seed <= 4130; seed++) {
  for (const k of Object.keys(presets) as Kit[]) observe(k, 'regular', seed, 'timeline');
  for (const p of ['casual', 'passive', 'extreme', 'dedicated', 'regular']) {
    if (p !== 'regular')
      for (const k of ['final', 'starter'] as const) observe(k, p, seed, 'timeline');
    for (const m of ['focus', 'dig', 'collect']) observe('final', p, seed, m);
    for (const st of ['drill', 'rig', 'capacitor', 'balanced', 'roi', 'long'])
      observe('final', p, seed, 'strategy', st);
  }
}
