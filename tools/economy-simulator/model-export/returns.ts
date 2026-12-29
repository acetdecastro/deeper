import { simulate, type StudyHooks } from './engine';
import { configure } from './balance';
import { calculateOfflineEarnings } from '../../../src/game/engine/simulation';
import { H, U } from './launch';
import { external } from './external';
import { writeFileSync } from 'node:fs';
const rows = [];
for (let seed = 4101; seed <= 4130; seed++)
  for (const label of ['8h', '24h', 'Mantle', 'Core']) {
    const { s, common } = configure(
      { seed, event: 'launch', window: 0, profile: 'regular', size: 1, days: 1 },
      'final',
    );
    const hours = label === '8h' ? 8 : label === '24h' ? 24 : 0;
    const idle = calculateOfflineEarnings(0, hours * H, 5, 5, 10800).rawPowerEarned * 0.065;
    const buys: number[][] = [];
    let first = -1,
      delta = 0;
    const price = label === 'Core' ? 1050 : 700;
    const hook: StudyHooks = {
      ...common,
      openingOre: () => idle,
      openingPending: () => idle,
      init(p) {
        if (hours) {
          p.credit.life = p.prior = 10000;
          p.credit.at = -hours * 3600;
          p.levels = [10, 5, 2];
          p.pending = p.ore = idle;
        }
      },
      schedule: () => 1,
      tick() {},
      visit() {},
      exit() {},
      pending() {},
      buy(p, t) {
        if (p.start === 0) buys.push([t, ...p.levels, p.ore]);
      },
      receipt(p, t, raw) {
        if (raw && first < 0) {
          first = t;
          delta = (raw * Math.round(U / price)) / U;
        }
      },
    };
    const p = simulate(s, false, hook).players[0];
    rows.push({ seed, label, idle, price, first, delta, buys, rejected: p.rejected });
  }
writeFileSync(external(process.argv[2]), rows.map((x) => JSON.stringify(x)).join('\n') + '\n', {
  flag: 'wx',
});
