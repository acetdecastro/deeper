// Exploratory check using the same cohorts. This is not a holdout.
import { cfg, runPanel } from './launch';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
for (const factor of [8, 10])
  for (const size of [100, 1000, 5000])
    for (const window of [0, -1])
      for (let i = 0; i < 3; i++) {
        cfg.c2.opening = factor;
        const { curve, ...row } = runPanel(
          {
            event: 'launch',
            window,
            size,
            sample: Math.min(size, cfg.sample),
            seed: cfg.firstSeed + i,
          },
          5000,
        ).at(-1)!;
        appendFileSync(file, JSON.stringify({ ...row, factor }) + '\n');
      }
