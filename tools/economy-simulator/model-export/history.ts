import { journey, timing, type Save } from './journey';
import { cfg, H } from './launch';
import { external } from './external';
import { appendFileSync, writeFileSync } from 'node:fs';
const file = external(process.argv[2]);
writeFileSync(file, '', { flag: 'wx' });
for (let i = 0; i < 10; i++) {
  const seed = cfg.firstSeed + i;
  for (const event of ['launch', 'influencer', 'decline', 'spikes', 'viral24', 'burst']) {
    const task = { seed, event, size: 100, window: event === 'burst' ? 0 : -1 };
    const { summary, receipts, people } = journey(task);
    appendFileSync(
      file,
      JSON.stringify({
        summary,
        people,
        timing: timing(receipts, summary.finish ?? cfg.days * 24 * H),
      }) + '\n',
    );
  }
  for (const roll of [false, true])
    for (const policy of ['fresh', 'bounded', 'all']) {
      let history: Save[] = [];
      for (let generation = 1; generation <= 3; generation++) {
        const { summary, people, saves } = journey(
          { size: 100, event: 'chain', window: -1, seed },
          policy,
          generation,
          history,
          roll,
        );
        if (
          roll &&
          Math.abs(history.reduce((x, s) => x + s.pending + s.idle, 0) - summary.carry) > 0.001
        )
          throw Error('handoff drift');
        appendFileSync(file, JSON.stringify({ summary, people, saves }) + '\n');
        if (!summary.finish) break;
        history = saves;
      }
    }
}
