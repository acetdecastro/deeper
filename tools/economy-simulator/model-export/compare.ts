// Join shards in canonical order, reject duplicates and incomplete chains.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, ladders, type Task } from './pacing';
import { design } from './trials';
import { csv } from './report';
import { external } from './external';
type Badge = { first: number[]; reached: number[]; unlock: number[]; gap: number | null };
type Group = {
  n: number;
  first: number;
  strict: number;
  contributors: number;
  meters: number;
  accepted: number;
  five: number;
  badges: Record<string, Badge>;
};
type Row = Task &
  Group & {
    id: number;
    complete: boolean;
    groups: Record<string, Group>;
    activeByLayer: number[];
    experienced: number[];
    stages: number[][];
    manual: number;
    passive: number;
    manualM: number;
    finish: number | null;
    scheduled: number;
    after: number;
    rejected: number;
    pending: number;
    deferred: number;
    held: number;
    reversals: number;
    changes: number;
    peak: number;
    dau: number;
    mantle: number | null;
    core: number | null;
    firstBuy: number | null;
    duration: number | null;
    firstMeter: number | null;
    firstBuys: number | null;
    firstOre: number | null;
    series: number[][];
  };
const [folder, ...files] = process.argv.slice(2);
const emit = (file: string, data: string) =>
  writeFileSync(external(join(folder, file)), data, { flag: 'wx' });
const rows: Row[] = files.flatMap((f) =>
  readFileSync(f, 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x)),
);
rows.sort((a, b) => a.id - b.id || (a.generation ?? 1) - (b.generation ?? 1));
let i = 0,
  id = 0;
for (const plan of design()) {
  for (let j = 1; j <= (plan.policy ? 3 : 1); j++) {
    const row = rows[i++];
    if (
      !row ||
      row.id !== id ||
      (row.generation ?? 1) !== j ||
      Object.entries(plan).some(([k, v]) => row[k as keyof Task] !== v)
    )
      throw Error('Missing or inconsistent trial ' + id + ' generation ' + j);
    if (!row.complete) break;
  }
  id++;
}
if (rows.length !== i) throw Error('Unexpected rows');
const header = (r: Row) => ({
  name: r.name,
  size: r.size,
  variant: r.variant,
  behavior: r.behavior ?? 'mix',
  start: r.start ?? 0,
  strategy: r.strategy ?? 'native',
  policy: r.policy ?? 'fresh',
  generation: r.generation ?? 1,
});
const ratio = (a: number, b: number) => (b ? a / b : null);
function stats(array: (number | null)[]) {
  const a = array.filter((x) => x != null).sort((a, b) => a - b);
  return [0, 0.1, 0.5, 0.9, 1].map((q) => {
    if (!a.length) return null;
    const h = q * (a.length - 1),
      i = Math.floor(h);
    return a[i] + (h - i) * (a[Math.ceil(h)] - a[i]);
  });
}
function population(group: Group[]) {
  const sum = (f: (x: Group) => number) => group.reduce((a, v) => a + f(v), 0);
  const n = sum((x) => x.n),
    count = sum((x) => x.contributors);
  return {
    n,
    count,
    first: ratio(
      sum((x) => x.first),
      n,
    ),
    strict: ratio(
      sum((x) => x.strict),
      n,
    ),
    miss: ratio(n - count, n),
    burst: ratio(
      sum((x) => x.five),
      count,
    ),
    meters: sum((x) => x.meters),
    accepted: sum((x) => x.accepted),
    badges: Object.fromEntries(
      Object.keys(ladders).map((k) => {
        const unlock = Array.from({ length: 6 }, (_, j) => sum((x) => x.badges[k].unlock[j]));
        const all = unlock.reduce((a, b) => a + b, 0);
        return [
          k,
          {
            reached: [0, 1, 2, 3, 4].map((i) =>
              ratio(
                sum((x) => x.badges[k].reached[i]),
                n,
              ),
            ),
            first: [0, 1, 2, 3, 4].map((i) =>
              ratio(
                sum((x) => x.badges[k].first[i]),
                n,
              ),
            ),
            unlock,
            burst: ratio(all - unlock[0] - unlock[1], all),
            gap: stats(group.map((x) => x.badges[k].gap))[2],
          },
        ];
      }),
    ),
  };
}
function aggregate(g: Row[]) {
  const sum = (f: (r: Row) => number) => g.reduce((a, r) => a + f(r), 0);

  const total = population(g);
  const groups = Object.fromEntries(
    [...new Set(g.flatMap((x) => Object.keys(x.groups)))].map((key) => [
      key,
      population(g.map((r) => r.groups[key]).filter(Boolean)),
    ]),
  );
  const spread = Object.fromEntries(
    (
      [
        'finish',
        'mantle',
        'core',
        'duration',
        'firstMeter',
        'firstBuy',
        'firstOre',
        'firstBuys',
        'n',
        'contributors',
        'scheduled',
        'peak',
        'dau',
        'rejected',
        'pending',
        'deferred',
        'held',
        'reversals',
        'changes',
      ] as const
    ).map((k) => [k, stats(g.map((x) => x[k]))]),
  );
  return {
    ...header(g[0]),
    runs: g.length,
    finished: sum((r) => +r.complete),
    spread,
    total,
    groups,
    after: ratio(
      sum((r) => r.after),
      sum((r) => (r.complete ? r.size : 0)),
    ),
    rawShare: ratio(
      sum((r) => r.manual),
      sum((r) => r.manual + r.passive),
    ),
    meterShare: ratio(
      sum((r) => r.manualM),
      total.meters,
    ),
    exposure: [0, 1, 2].map((i) =>
      ratio(
        sum((r) => r.experienced[i]),
        total.n,
      ),
    ),
    timeShare: [0, 1, 2].map((i) =>
      ratio(
        sum((r) => r.activeByLayer[i]),
        sum((r) => r.activeByLayer.reduce((a, b) => a + b, 0)),
      ),
    ),
    staged: [0, 1, 2].map((i) =>
      [0, 2].map((j) =>
        ratio(
          sum((r) => r.stages[i][j]),
          sum((r) => r.stages[i][j] + r.stages[i][j + 1]),
        ),
      ),
    ),
    clipped: sum((r) => +(r.rejected > 0)),
  };
}
const comparison = [...Map.groupBy(rows, (r) => JSON.stringify(header(r))).values()].map(aggregate);
emit('results.json', JSON.stringify({ config, ladders, rows }));
emit(
  'runs.csv',
  csv(
    rows.map((r) => {
      const { groups, series, badges, stages, ...rest } = r;
      return {
        ...header(r),
        ...rest,
        stages: JSON.stringify(stages),
        badges: JSON.stringify(badges),
      };
    }),
  ),
);
emit(
  'cohorts.csv',
  csv(
    rows.flatMap((r) =>
      Object.entries(r.groups).map(([key, g]) => ({
        id: r.id,
        generation: r.generation ?? 1,
        key,
        ...g,
        badges: JSON.stringify(g.badges),
      })),
    ),
  ),
);
const source = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const original = source('dashboard.html');
// Reuse the original visual shell, embedded dataset, download controls and table helpers.
const fragment = (start: string, end: string) => {
  const a = original.indexOf(start),
    b = original.indexOf(end, a);
  if (a < 0 || b < a) throw Error('Dashboard shell changed');
  return original.slice(a, b);
};
const shell = fragment('<!doctype', '    <p>\n      All times')
  .replace('05A.0', '05A.1')
  .replace('Expedition lab', 'Expedition pacing')
  .replace('Runs CSV', 'Summary CSV')
  .replace('Full JSON', 'Summary JSON');
const template = source('comparison.html').replace(
  '/*HELPERS*/',
  () =>
    fragment('    const $ =', "    $('csv').onclick").replace(
      'rows = data.runs.map((r) => r.summary)',
      'rows = data',
    ) + fragment('    const esc =', '    function graph('),
);
emit(
  'index.html',
  shell +
    template.replace('/*RESULTS*/', () => JSON.stringify(comparison).replaceAll('<', '\\u003c')),
);
console.log(rows.length, 'runs in', comparison.length, 'groups');
