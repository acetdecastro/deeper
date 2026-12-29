import { external } from './external';
// Re-score the same paired panel without changing the economic simulation.
import { experiment, config } from './pacing';
import { csv } from './report';
import { writeFileSync } from 'node:fs';
const records = [];
for (const variant of ['current', 'A', 'B', 'C']) {
  for (let seed = config.firstSeed; seed < config.firstSeed + config.seeds; seed++) {
    const panel = Array.from({ length: 100 }, () => ({
      visit: 0,
      count: 0,
      at: [] as number[],
      raw: 0,
    }));
    const { result } = experiment(
      { name: 'stable', variant, seed, size: 100 },
      [],
      (p, visit, t, raw) => {
        const x = panel[p.id];
        if (x.visit !== visit) {
          x.count++;
          x.visit = visit;
        }
        x.raw = raw;
        // At most one award per receipt. Each tier needs another positive session.
        const level = x.at.length;
        if (raw >= [1, 500, 10000, 250000, 25000000][level] && x.count >= [1, 2, 3, 5, 10][level])
          x.at.push(t - p.first);
      },
    );
    for (const p of result.players) {
      const x = panel[p.id];
      records.push({
        variant,
        seed,
        id: p.id,
        profile: p.key,
        raw: x.raw,
        positiveSessions: x.count,
        tiers: x.at.length,
        unlockMs: x.at,
        meters: p.meters,
        worldEnd: result.t,
      });
    }
  }
}
writeFileSync(external(process.argv[2]), csv(records), { flag: 'wx' });
