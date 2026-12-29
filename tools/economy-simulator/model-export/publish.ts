import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { external } from './external';
import { csv } from './report';
import { cfg, runPanel } from './launch';
import { journey, timing } from './journey';
import { replay, distribution } from './service';
import { END } from './rules';
type Panel = ReturnType<typeof runPanel>[number] & { id: number };
type History = Omit<ReturnType<typeof journey>, 'receipts' | 'saves'> & {
  timing?: ReturnType<typeof timing>;
};
type Service = ReturnType<typeof replay> & {
  window: number;
  delay: number;
  size: number;
  seed: number;
  profile: string;
};
const [dest, historyFile, fairFile, loadFile, sweepFile, ...shards] = process.argv.slice(2);
const read = <T>(path: string): T[] =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const emit = (name: string, data: string) =>
  writeFileSync(external(join(dest, name)), data, { flag: 'wx' });
const panels = shards
  .flatMap((f) => read<Panel>(f))
  .sort((a, b) => a.id - b.id || a.kind.localeCompare(b.kind));
const network = read<Service>(loadFile);
type Pressure = { label: string; hour: number; price: number; real: number; active: number };
const fair = read<History | Pressure>(fairFile);
const pressure = fair.filter((x) => 'label' in x);
const journeys = [...read<History>(historyFile), ...fair.filter((x) => 'summary' in x)];
const sweep = read<Panel & { factor: number }>(sweepFile);
const chains = journeys.map((x) => x.summary);
const people = journeys.flatMap((x) =>
  x.people.map((p) => ({
    event: x.summary.event,
    size: x.summary.size,
    policy: x.summary.policy,
    generation: x.summary.generation,
    roll: x.summary.roll,
    seed: x.summary.seed,
    ...p,
  })),
);
const strategy = journeys.flatMap((x) =>
  (x.timing ?? []).map((p) => ({
    event: x.summary.event,
    size: x.summary.size,
    seed: x.summary.seed,
    ...p,
  })),
);
const planned =
  Object.values(cfg.panels).reduce((a, b) => a + b) * cfg.windows.length +
  cfg.eventSeeds * cfg.events.length +
  12;
const ids = Map.groupBy(panels, (r) => r.id);
if (
  ids.size !== planned ||
  panels.length !== planned * 5 ||
  network.length !== 1128 ||
  chains.length !== 249 ||
  pressure.length !== 485 ||
  sweep.length !== 36
)
  throw Error('Incomplete study');
for (let i = 0; i < planned; i++) {
  const group = ids.get(i) ?? [];
  if (
    new Set(group.map((x) => x.kind)).size !== 5 ||
    group.some(
      (x) =>
        x.depth > END || x.depth < 0 || x.curve.some((v, i) => i > 0 && v[3] < x.curve[i - 1][3]),
    )
  )
    throw Error('Invalid panel ' + i);
}
const fixture: [string, number, number, number][] = JSON.parse(source('launch-reference.json'));
for (const [kind, window, seed, ms] of fixture) {
  if (
    panels.find((x) => x.size === 5000 && x.window === window && x.kind === kind && x.seed === seed)
      ?.crust !== ms
  )
    throw Error('Original crossing drift');
}
for (const x of network)
  if (
    Math.abs(x.generated - x.acceptedRaw - x.pending - x.rejected) > 0.01 ||
    x.visible > x.accepted ||
    x.accepted > x.n
  )
    throw Error('Service drift');
for (const x of chains)
  if (Math.abs(x.generated + x.carry - x.raw - x.pending - x.rejected) > 0.001)
    throw Error('Ledger drift');
if (panels.some((x) => x.rejected !== 0) || chains.some((x) => x.rejected !== 0))
  throw Error('Review non-service budget loss');
if (
  new Set(network.map((x) => [x.size, x.profile, x.window, x.service, x.seed, x.delay].join('|')))
    .size !== network.length
)
  throw Error('Duplicate service cell');
const bare = panels.map(({ curve, ...r }) => r);
const tables = { expeditions: bare, network, pressure, chains, people, strategy, sweep };
for (const [name, rows] of Object.entries(tables)) emit(name + '.csv', csv(rows));
emit(
  'results.json',
  JSON.stringify({
    cfg,
    original: JSON.parse(source('study.json')),
    models: JSON.parse(source('pace.json')),
    fixture,
    panels,
    network,
    pressure,
    journeys,
    sweep,
  }),
);
const share = (a: number, b: number) => (b ? a / b : null);
const paired = people.filter((x) => x.event === 'paired');
const recognition = [10, 100, 1000].flatMap((size) =>
  ['all', 'casual', 'regular', 'dedicated', 'extreme', 'passive', 'early', 'late'].map((group) => {
    const sub = paired.filter(
      (x) =>
        x.size === size &&
        (group === 'all' ||
          group === x.profile ||
          (group === 'early' && x.arrival < 21600000) ||
          (group === 'late' && x.arrival >= 21600000)),
    );
    const n = sub.length,
      sum = (f: (p: (typeof people)[number]) => number) => sub.reduce((s, p) => s + f(p), 0);
    return {
      size,
      group,
      n,
      yield: share(
        sum((x) => x.meters) * 1e6,
        sum((x) => x.raw),
      ),
      burst: share(
        sum((x) => +(x.firstFixed === 5)),
        n,
      ),
      offline: share(
        sum((x) => x.offline),
        sum((x) => x.manual + x.auto),
      ),
      badges: ['meter', 'effort', 'hybrid'].map((k) =>
        [1, 2, 3, 4, 5].map((j) =>
          share(
            sum((x) => +(x[k as 'meter' | 'effort' | 'hybrid'] >= j)),
            n,
          ),
        ),
      ),
    };
  }),
);
const summary = Array.from(
  Map.groupBy(panels, (x) => [x.event, x.size, x.window, x.kind].join('|')).values(),
  (g) => {
    const x = g[0],
      stats = (key: 'crust' | 'core' | 'finish') => distribution(g.map((r) => r[key]));
    return {
      event: x.event,
      size: x.size,
      window: x.window,
      kind: x.kind,
      n: g.length,
      sample: x.sample,
      finished: g.filter((x) => x.finish !== null).length,
      crust: stats('crust'),
      core: stats('core'),
      finish: stats('finish'),
      both: g.filter(
        (x) =>
          x.crust !== null &&
          x.crust >= 43200000 &&
          x.crust <= 86400000 &&
          x.finish !== null &&
          x.finish >= 14 * 86400000 &&
          x.finish <= 30 * 86400000,
      ).length,
    };
  },
);
emit('summary.csv', csv(summary));
emit(
  'recognition.csv',
  csv(
    recognition.map(({ badges, ...r }) => ({
      ...r,
      meter: badges[0],
      effort: badges[1],
      hybrid: badges[2],
    })),
  ),
);
const compact = {
  summary,
  recognition,
  network,
  strategy,
  chains,
  pressure,
  sweep,
  curves: panels.filter((x) => x.seed === cfg.firstSeed),
};
const shell = source('dashboard.html');
const fragment = (a: string, b: string) =>
  shell.slice(shell.indexOf(a), shell.indexOf(b, shell.indexOf(a)));
const page = fragment('<!doctype', '    <p>\n      All times')
  .replace('05A.0', '05A.2')
  .replaceAll('Expedition lab', 'Launch resilience')
  .replace('Runs CSV', 'Summary CSV')
  .replace('Full JSON', 'Study JSON')
  .replace("From first dig to Earth's center", 'Burst timing and fair participation');
const helpers =
  fragment('    const $ =', "    $('csv').onclick").replace(
    'rows = data.runs.map((r) => r.summary)',
    'rows = data.summary',
  ) + fragment("    $('csv').onclick", '    function graph(');
emit(
  'index.html',
  page +
    source('launch.html')
      .replace('/*HELPERS*/', () => helpers)
      .replace('/*RESULTS*/', () => JSON.stringify(compact).replaceAll('<', '\\u003c')),
);
console.log(
  planned,
  'paired cases',
  panels.length,
  'worlds',
  network.length,
  'service trials',
  people.length,
  'player observations',
);
