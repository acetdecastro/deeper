import { external } from './external';
import { pressure } from './congestion';
import { sessions } from './service';
import { configure } from './balance';
import { costs } from './onboarding';
import { writeFileSync, appendFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
for (const size of [1000, 5000, 50000])
  for (const window of size === 1000 ? [-1, 0] : [0])
    for (let seed = 8101; seed <= (size === 50000 ? 8101 : 8103); seed++) {
      const a = { size, seed, window, event: 'launch' };
      const v = configure(a, 'final');
      v.common.costs = costs(15);
      const visits = sessions(a, 5000, v);
      for (const capacity of [25, 50, 100, 250, 500])
        for (const condition of ['plain', 'jitter', 'shaped', 'cold', 'outage', 'refresh']) {
          const cold = condition === 'cold' ? 12000 : 0;
          const policy = {
            outage: condition === 'outage' ? 45000 : 0,
            refresh: condition === 'refresh' ? 5000 : 0,
            shape: !['plain', 'jitter'].includes(condition),
          };
          const row = pressure(
            visits,
            seed,
            capacity,
            cold,
            condition === 'plain' ? 'plain' : 'jitter',
            policy,
          );
          appendFileSync(file, JSON.stringify({ condition, window, ...row }) + '\n');
        }
    }
