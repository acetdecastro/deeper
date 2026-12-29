import { it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { layout, pose, sample, exchange } from '../src/launch/layout';
import cameras from '../src/launch/cameras.json';
import { returning } from '../src/startup';
import hashes from './launch-checksums.json';

const history = vi.hoisted(() => vi.fn());
vi.mock('../src/services/commitLedger', async (actual) => ({
  ...(await actual<object>()),
  hasCommitHistory: history,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  history.mockReset();
});
it('never creates saves and rejects unknown histories before acquisition', async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null });
  history.mockResolvedValue(false);
  data.set('firebase:authUser', 'existing');
  expect(await returning()).toBe(false);
  for (const key of ['deeper:save:v2', 'deeper:save:v1', 'deeper:active_tab', 'deeper:commit']) {
    data.set(key, '');
    expect(await returning()).toBe(true);
    data.delete(key);
  }
  history.mockResolvedValue(true);
  expect(await returning()).toBe(true);
  history.mockRejectedValue(Error('blocked'));
  await expect(returning()).rejects.toThrow();
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw Error('denied');
    },
  });
  await expect(returning()).rejects.toThrow();
});
it('retains all approved PNG bytes', () => {
  expect(Object.keys(hashes)).toHaveLength(47);
  for (const [path, hash] of Object.entries(hashes)) {
    expect(
      createHash('sha256')
        .update(readFileSync('public/assets/deeper/launch/' + path))
        .digest('hex'),
    ).toBe(hash);
  }
});
it('fits all eleven registered projections without moving the drill independently', () => {
  for (const v of Object.values(cameras)) {
    const l = layout(v.viewport[0], v.viewport[1]);
    expect(
      [l.cx - Math.round(l.u * 256), l.deck - Math.round(l.u * 393)],
      v.viewport.join('x'),
    ).toEqual(v.tileTopLeft);
    expect([l.pw, l.ph]).toEqual(v.plate.plateExtent);
    expect(l.box).toEqual(v.plate.boxFilter);
  }
});
it.each([30, 60, 90, 120, 0])(
  'forces a covered crossing at %i fps including skipped frames',
  (fps) => {
    let covered = false;
    const ticks = fps
      ? Array.from({ length: fps }, (_, i) => (i * 1000) / fps)
      : [0, 70, 391, 501, 546, 625, 650];
    const output = ticks.map((t) => {
      const ms = sample(t, covered);
      if (ms === exchange) covered = true;
      return ms;
    });
    expect(output.filter((x) => x === 550)).toHaveLength(1);
    expect(output.at(-1)).toBe(600);
  },
);
it('keeps the launch preload, auger sequence and rigid travel independent of gameplay', () => {
  const at = (t: number) => pose(t, 844, 404, 216);
  expect(at(425)).toMatchObject({ pan: 316, drop: 46, rails: 1, controls: 0 });
  expect([99, 100, 189, 190].map((t) => at(t).dy)).toEqual([0, 2, 2, 0]);
  expect([...new Set(Array.from({ length: 550 }, (_, i) => at(i).bit))]).toEqual(
    Array.from({ length: 12 }, (_, i) => i),
  );
});
it('ships static social cards and metadata without requiring JavaScript', () => {
  const html = readFileSync('index.html', 'utf8');
  for (const [tag, name, height] of [
    ['og', 'og', 630],
    ['twitter', 'x', 600],
  ] as const) {
    const path = '/social/deeper-launch-' + name + '-v01.png';
    const bytes = readFileSync('public' + path);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, height]);
    expect(html).toContain(tag + ':image" content="https://deeper.cloud.run' + path + '"');
  }
  expect(html).toContain('summary_large_image');
});
