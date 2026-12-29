import { runPanel, cfg, H } from './launch';
for (const size of [100, 5000])
  for (const window of [0, -1])
    for (const factor of [6, 10, 14, 18, 26]) {
      cfg.c2.opening = factor;
      const x = runPanel(
        { size, seed: 897, window, event: 'launch', sample: Math.min(250, size), days: 3 },
        5000,
      ).at(-1)!;
      console.log(size, window, factor, x.crust === null ? '-' : x.crust / H);
    }
