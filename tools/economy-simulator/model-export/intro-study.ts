import { player, costs } from './onboarding';
import { run } from './balance';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
function emit(x: object) {
  appendFileSync(file, JSON.stringify(x) + '\n');
}
for (const first of [200, 75, 15]) {
  const rows = [];
  for (const profile of ['casual', 'regular', 'passive', 'dedicated', 'extreme'])
    for (let seed = 4101; seed <= 4130; seed++) {
      const x = player(first, profile, seed);
      rows.push(x);
      emit(x);
    }
  console.log(first, rows.filter((x) => x.profile === 'passive' && x.automated).length);
}
for (const size of [100, 500])
  for (const window of [0, -1])
    for (const seed of [6101, 6102, 6103])
      for (const first of [200, 75, 15]) {
        const [row] = run(
          { size, window, seed, event: 'launch' },
          'final',
          [7],
          0.35,
          costs(first),
        );
        emit({ first, ...row });
      }
