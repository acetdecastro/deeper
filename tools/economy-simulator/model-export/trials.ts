import { external } from './external';
import { pathToFileURL } from 'node:url';
import { config, experiment, summarize, type Task } from './pacing';
import { strategies } from './engine';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
const primary = ['current', 'A', 'B', 'C'];
export function* design(): Generator<Task> {
  for (const [key, count] of Object.entries(config.panels).reverse()) {
    const size = +key;
    for (let i = 0; i < count; i++)
      for (const variant of primary)
        yield { name: 'stable', size, seed: config.firstSeed + i, variant };
  }
  for (const variant of primary) {
    for (const name of [
      'organic',
      'viral',
      'influx',
      'abandon',
      'dedicated',
      'casual',
      'passive',
      'halfway',
      'returning',
    ]) {
      for (let i = 0; i < config.seeds; i++)
        yield { name, size: 100, seed: config.firstSeed + i, variant };
    }
    for (const behavior of ['casual', 'regular', 'dedicated', 'extreme', 'passive']) {
      for (const start of [0, 35000, 2900000])
        for (let i = 0; i < config.newcomers; i++)
          yield {
            name: 'newcomer',
            size: 1,
            variant,
            seed: config.firstSeed + i,
            start,
            behavior,
            days: 3,
            prior: variant === 'B' || variant === 'C' ? 1000 : 1,
          };
    }
    for (const policy of ['all', 'fresh', 'bounded', 'mixed'])
      for (let i = 0; i < 10; i++)
        yield { name: 'chain', size: 50, variant, seed: config.firstSeed + i, policy };
  }
  for (const variant of ['B', 'C', 'gate', 'fast', 'inflated', 'slow'])
    for (const name of ['influx', 'abandon', 'stable'])
      for (let i = 0; i < 5; i++)
        yield { name: 'control-' + name, size: 100, variant, seed: config.firstSeed + i };
  for (const variant of ['current', 'A', 'light'])
    for (const behavior of ['casual', 'regular', 'dedicated', 'extreme', 'passive'])
      for (const strategy of strategies)
        for (let i = 0; i < 10; i++)
          yield {
            name: 'strategy',
            size: 1,
            variant,
            behavior,
            strategy,
            seed: config.firstSeed + i,
            days: 14,
          };
  for (const name of ['noExtreme', 'lightMix'])
    for (let i = 0; i < config.seeds; i++)
      yield { name, size: 1000, variant: 'current', seed: config.firstSeed + i };
  yield* pilot();
  for (const variant of ['C', 'gate'])
    for (let i = 0; i < 10; i++)
      yield {
        name: 'gate-test',
        size: 50,
        seed: config.firstSeed + i,
        behavior: 'extreme',
        variant,
      };
}
function* pilot(): Generator<Task> {
  for (const variant of [...primary, 'quick'])
    for (let i = 0; i < config.seeds; i++)
      yield { name: 'surge', size: 100, variant, seed: config.firstSeed + i };
  for (let i = 0; i < config.seeds; i++)
    yield { name: 'stable', size: 100, variant: 'quick', seed: config.firstSeed + i };
  for (const behavior of ['casual', 'regular', 'dedicated', 'extreme', 'passive']) {
    for (const start of [0, 35000, 2900000])
      for (let i = 0; i < config.newcomers; i++)
        yield {
          name: 'newcomer',
          size: 1,
          variant: 'quick',
          seed: config.firstSeed + i,
          start,
          behavior,
          days: 3,
          prior: 1000,
        };
  }
}
async function main() {
  const [out, index = '0', workers = '1', section = 'all'] = process.argv.slice(2);
  if (
    !Number.isInteger(+workers) ||
    +workers < 1 ||
    !Number.isInteger(+index) ||
    +index < 0 ||
    +index >= +workers ||
    !['all', 'stable', 'research', 'pilot', 'stress'].includes(section)
  )
    throw Error('Invalid shard');
  const w = createWriteStream(external(out), { flags: 'wx' });
  let id = 0;
  const loads = Array(+workers).fill(0);
  for (const task of design()) {
    const n = id++;
    const part =
      task.name === 'gate-test'
        ? 'stress'
        : task.variant === 'quick' || task.name === 'surge'
          ? 'pilot'
          : task.name === 'stable'
            ? 'stable'
            : 'research';
    if (section !== 'all' && section !== part) continue;
    const worker = loads.indexOf(Math.min(...loads));
    loads[worker] +=
      task.size *
      (task.policy ? 3 : 1) *
      (['current', 'A'].includes(task.variant) && task.size >= 1000 ? 0.08 : 1);
    if (worker !== +index) continue;
    let history: ReturnType<typeof experiment>['next'] = [];
    if (task.name === 'returning')
      history = Array.from({ length: task.size }, () => ({
        levels: [60, 60, 5],
        ore: 0,
        life: 50000000,
        meters: 0,
      }));
    for (let generation = 1; generation <= (task.policy ? 3 : 1); generation++) {
      const scenario =
        task.name === 'returning'
          ? { ...task, policy: 'all' }
          : task.policy
            ? { ...task, generation }
            : task;
      const trial = experiment(scenario, history);
      const row = summarize(scenario, trial);
      if (!w.write(JSON.stringify({ id: n, ...row }) + '\n')) await once(w, 'drain');
      if (!row.complete) break;
      history = trial.next;
    }
  }
  w.end();
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
