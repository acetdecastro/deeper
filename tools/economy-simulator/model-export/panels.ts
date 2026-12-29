import { cfg, runPanel } from './launch';
import { appendFileSync, writeFileSync } from 'node:fs';
import { external } from './external';
export function* plans() {
  for (const window of cfg.windows)
    for (const [n, seeds] of Object.entries(cfg.panels))
      for (let i = 0; i < seeds; i++) {
        const size = +n;
        yield {
          size,
          seed: cfg.firstSeed + i,
          window,
          event: 'launch',
          sample: Math.min(size, cfg.sample),
        };
      }
  for (const event of cfg.events)
    for (let i = 0; i < cfg.eventSeeds; i++)
      yield { size: 250, seed: cfg.firstSeed + i, window: event === 'return' ? 0 : -1, event };
  for (const size of [500, 1000])
    for (const window of [0, -1])
      for (let i = 0; i < 3; i++) yield { size, seed: cfg.firstSeed + i, window, event: 'exact' };
}
const [file, index = '0', count = '1'] = process.argv.slice(2);
const out = external(file);
writeFileSync(out, '', { flag: 'wx' });
let k = 0;
for (const plan of plans()) {
  const id = k++;
  if (id % Number(count) !== Number(index)) continue;
  for (const delay of [30000, 5000]) {
    for (const row of runPanel(plan, delay))
      appendFileSync(out, JSON.stringify({ id, ...row }) + '\n');
  }
}
