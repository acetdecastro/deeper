import { simulate, type StudyHooks } from './engine';
import { attendance, windowMs, H, applyTicks, Active } from './launch';
import { timing, type Receipt } from './journey';
import { END } from './rules';
import { configure } from './balance';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
import { order, opening } from './orders';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
const emit = (x: object) => appendFileSync(file, JSON.stringify(x) + '\n');
for (const size of [10, 100, 5000])
  for (const pattern of ['ordered', 'random', 'latency', 'offset', 'stagger'])
    for (const policy of ['C2', 'floor', 'smooth', '500ms', '2s', 'rawRank'])
      for (let seed = 1001; seed <= (pattern === 'ordered' ? 1001 : 1020); seed++)
        emit(order(size, seed, pattern, policy));
for (const size of [100, 1000])
  for (const event of size === 100
    ? ['launch', 'decline', 'burst', 'viral24']
    : ['launch', 'burst'])
    for (let seed = 6101; seed <= (size === 100 ? 6110 : 6103); seed++) {
      const a = { size, seed, event, window: event === 'burst' ? 0 : -1 };
      const { s, common } = configure(a, 'final');
      const active = new Active(),
        tape: Receipt[] = [],
        off = Array(size).fill(0);
      let id = 0,
        t = 0,
        scale = 1,
        prev = 0,
        price = 1;
      common.geo.dig = (d, p) => {
        if (p) {
          scale = Math.max(1, active.observe(id, t), scale * 0.98 ** ((t - prev) / H));
          prev = t;
          const f = d < 35000 ? 7 - (5 * d) / 35000 : d < 2900000 ? 2 : 3;
          price = Math.max(1, Math.round(f * scale * 0.35));
        }
        return applyTicks(d, p, price, scale * 0.35);
      };
      const hooks: StudyHooks = {
        ...common,
        bits: 29,
        arrivalWindow: (d, id) => windowMs(a, d, id),
        schedule: (d) => attendance(a, d),
        init() {},
        visit() {},
        exit() {},
        buy() {},
        tick(ms) {
          t = ms;
        },
        pending(p) {
          id = p.id;
        },
        receipt(p, t, raw, meters) {
          if (raw) tape.push({ id, t, raw, meters, price, offline: p.offline - off[id] });
          off[id] = p.offline;
        },
      };
      const x = simulate(s, false, hooks);
      if (opening(tape, 0) !== x.hits[3]) throw Error('passage mismatch');
      emit({
        ...a,
        pool500: opening(tape, 500),
        pool2000: opening(tape, 2000),
        floor25: opening(tape, 0, 25),
        finish: x.depth === END ? x.t : null,
        crust: x.hits[3],
        core: x.hits[7],
        depth: x.depth,
        rejected: x.players.reduce((v, p) => v + p.rejected, 0),
        timing: timing(tape, x.t),
      });
    }
