import { pressure } from './congestion';
import { sessions } from './service';
import { configure } from './balance';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
for (const size of [300, 1000, 5000, 50000])
  for (const profile of size === 300
    ? ['regular', 'casual', 'passive', 'dedicated', 'extreme']
    : ['mix'])
    for (const window of size >= 5000 ? [0] : [0, -1])
      for (let seed = 8101; seed <= (size === 50000 ? 8101 : 8103); seed++) {
        const a = {
          size,
          seed,
          window,
          event: 'launch',
          profile: profile === 'mix' ? undefined : profile,
        };
        const visits = sessions(a, 5000, configure(a, 'final'));
        for (const mode of ['plain', 'jitter', 'pressure'])
          for (const [cap, cold] of [
            [25, 0],
            [100, 0],
            [100, 12000],
            [500, 0],
          ])
            appendFileSync(
              file,
              JSON.stringify({ profile, window, ...pressure(visits, seed, cap, cold, mode) }) +
                '\n',
            );
      }
