import { cfg } from './launch';
import { sessions, replay } from './service';
import { writeFileSync, appendFileSync } from 'node:fs';
import { external } from './external';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
function measure(profile: string, size: number, seed: number, window: number, delay: number) {
  const a = { size, seed, window, event: 'launch', profile };
  const visits = sessions({ ...a, profile: profile === 'mix' ? undefined : profile }, delay);
  for (const service of Object.keys(cfg.service))
    appendFileSync(file, JSON.stringify({ ...a, delay, ...replay(visits, seed, service) }) + '\n');
}
for (const delay of [5000, 30000]) {
  for (const p of ['casual', 'regular', 'dedicated', 'extreme', 'passive'])
    for (let i = 0; i < 3; i++)
      for (const window of [-1, 0]) measure(p, 300, cfg.firstSeed + i, window, delay);
  for (const n of [100, 1000, 5000, 50000])
    for (const w of n === 50000 ? [0] : cfg.windows)
      for (let i = 0; i < (n === 50000 ? 1 : 3); i++)
        measure('mix', n, cfg.firstSeed + i, w, delay);
}
