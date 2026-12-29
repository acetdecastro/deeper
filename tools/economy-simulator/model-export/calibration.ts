import { run, type Kit } from './balance';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const [file, mode, part = '0', parts = '1'] = process.argv.slice(2);
const path = external(file);
writeFileSync(path, '', { flag: 'wx' });
let id = 0;
const pilot = mode === 'pilot';
for (const size of pilot ? [100] : [10, 100, 500, 5000, 250]) {
  for (const window of size === 250 ? [-1] : [0, -1]) {
    for (const seed of pilot ? [901, 902] : [1001, 1002, 1003, 3101, 3102, 3103]) {
      if (id++ % +parts !== +part) continue;
      const a = {
        size,
        seed,
        window,
        sample: size === 5000 ? 250 : size,
        event: size === 250 ? 'viral24' : 'launch',
      };
      for (const k of (pilot
        ? ['original', 'active', 'short', 'lean']
        : [mode === 'tuned' ? 'final' : mode]) as Kit[]) {
        for (const row of run(
          a,
          k,
          [6, 7, 8, 8.5, 9, 10],
          mode === 'tuned' ? 0.35 : k === 'final' ? 0.4 : 1,
        ))
          appendFileSync(path, JSON.stringify(row) + '\n');
      }
    }
  }
}
