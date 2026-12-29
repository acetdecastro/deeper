import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expand, run, csv, type Study } from './report';
import { marks, tiers } from './engine';
import { base } from './rules';
const [input, output, mode] = process.argv.slice(2);
if (!input || !output || (mode && mode !== '--exact'))
  throw Error('Usage: tsx cli.ts study.json OUTSIDE_REPO [--exact]');
const root = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const destination = resolve(output);
if (destination === root || destination.startsWith(root + '/'))
  throw Error('Use an external report directory');
const config: Study = JSON.parse(readFileSync(input, 'utf8'));
const cases = [...expand(config)];
if (!cases.length) throw Error('Empty study');
const runs = cases.map((s) => run(s, mode === '--exact'));
const data = JSON.stringify({
  config,
  base,
  marks,
  tiers,
  curveColumns: [
    'elapsedMs',
    'depthM',
    'meanDrill',
    'meanRig',
    'meanCapacitor',
    'online',
    'joined',
  ],
  runs,
});
mkdirSync(destination, { recursive: true });
if (realpathSync(destination).startsWith(root + '/') || realpathSync(destination) === root)
  throw Error('Output resolves inside checkout');
function emit(file: string, content: string) {
  writeFileSync(join(destination, file), content, { flag: 'wx' });
}
emit('results.json', data);
emit('runs.csv', csv(runs.map((r) => r.summary)));
emit(
  'profiles.csv',
  csv(
    runs.flatMap(({ summary: s, groups }, index) =>
      Object.entries(groups).map(([key, v]) => ({
        run: index,
        name: s.name,
        seed: s.seed,
        profile: key,
        ...v,
      })),
    ),
  ),
);
const template = new URL('dashboard.html', import.meta.url);
emit(
  'index.html',
  readFileSync(template, 'utf8').replace('/*RESULTS*/', () => data.replaceAll('<', '\\u003c')),
);
console.log(runs.length, 'seeded runs →', destination);
