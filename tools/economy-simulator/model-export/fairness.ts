import { cfg, H, Quote, U } from './launch';
import { journey, timing } from './journey';
import { external } from './external';
import { writeFileSync, appendFileSync } from 'node:fs';
const out = external(process.argv[2]);
writeFileSync(out, '', { flag: 'wx' });
const emit = (x: unknown) => appendFileSync(out, JSON.stringify(x) + '\n');
for (const size of [10, 100, 1000])
  for (let i = 0; i < 3; i++) {
    const { summary, people, receipts } = journey({
      size,
      seed: cfg.firstSeed + i,
      window: -1,
      event: 'paired',
    });
    emit({ summary, people, timing: timing(receipts, summary.finish ?? cfg.days * 24 * H) });
  }
// Keep depth fixed inside Core to isolate price changes. No unverified login
// or idle connection is passed to C2. Short visits require accepted effort.
for (const label of ['honest', 'idle', 'repeat', 'short', 'drop']) {
  const q = new Quote('C2');
  for (let hour = 0; hour <= 96; hour++) {
    const t = hour * H;
    const real = label === 'drop' && hour >= 6 && hour < 72 ? 10 : 100;
    for (let id = 0; id < real; id++) q.post(t, id, 2900000);
    if (label === 'repeat') for (let i = 0; i < 900; i++) q.post(t, i % real, 2900000);
    if (label === 'short' && hour % 12 === 0)
      for (let id = 100; id < 1000; id++) q.post(t, id, 2900000);
    emit({
      label,
      hour,
      real,
      extraRaw: label === 'repeat' || (label === 'short' && hour % 12 === 0) ? 900 : 0,
      active: q.active.last.size,
      scale: q.scale,
      price: q.price,
      yieldPerMillion: (Math.round(U / q.price) * 1e6) / U,
    });
  }
}
