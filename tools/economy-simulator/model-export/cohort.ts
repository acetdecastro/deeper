import { Participation } from './disposition';
import { writeFileSync } from 'node:fs';
import { external } from './external';
import { configure } from './balance';
import { costs } from './onboarding';
import { simulate, type StudyHooks } from './engine';
const data = [];
for (const profile of ['regular', 'casual', 'passive', 'dedicated', 'extreme']) {
  for (let seed = 4101; seed <= 4130; seed++) {
    const { s, common } = configure(
      { seed, profile, size: 1, event: 'launch', window: 0, days: 28 },
      'final',
    );
    common.costs = costs(15);
    const p = new Participation();
    let visits = 0;
    const milestones: number[] = [];
    const h: StudyHooks = {
      ...common,
      init() {},
      schedule: () => 1,
      tick() {},
      exit() {},
      pending() {},
      buy() {},
      visit() {
        visits++;
      },
      receipt(_, t, n) {
        if (p.positive(t, n)) milestones.push(t);
      },
    };
    simulate(s, false, h);
    data.push({
      seed,
      profile,
      visits,
      positive: p.visits,
      power: p.lifetime,
      tier: p.tier,
      milestones,
    });
  }
}
writeFileSync(external(process.argv[2]), JSON.stringify(data), { flag: 'wx' });
