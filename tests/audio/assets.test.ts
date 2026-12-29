import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { manifest, prepareBuffer } from '../../src/audio/assets';

const root = 'public/assets/deeper/audio/sfx/';
const assets = Object.values(manifest);
const sha256 = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');

it('pins the 30 semantic IDs, SHA-256s and WAV sizes to the verified 04A.1 source inventory', () => {
  // Independent digest of sorted [id, sha256, file_size_bytes] from the original
  // JSON. prepare-sfx --check additionally reads and validates the WAV bytes.
  const masters = assets.map(a => [a.id, a.masterSha256, a.masterBytes]).sort();
  expect(assets).toHaveLength(30);
  expect(sha256(JSON.stringify(masters))).toBe(
    'b4ac382e36b2a0c85b0db836840b3e04d3f4845ac29ad868995a120bee7ae8c6',
  );
  expect(readdirSync(root).sort()).toEqual(assets.map(a => a.file).sort());
  expect(assets.reduce((total, a) => total + a.bytes, 0)).toBeLessThan(500_000);
});

it.each(Object.entries(manifest))('verifies %s, including fast-start packaging and checksum', (id, asset) => {
  expect(asset.id).toBe(id);
  expect(asset.file).toBe(id + '.m4a');
  const bytes = readFileSync(root + asset.file);
  expect(bytes.length).toBe(asset.bytes);
  expect(bytes.toString('ascii', 4, 8)).toBe('ftyp');
  expect(bytes.indexOf('moov')).toBeGreaterThan(0);
  expect(bytes.indexOf('mdat')).toBeGreaterThan(bytes.indexOf('moov'));
  expect(sha256(bytes)).toBe(asset.sha256);
  expect(asset.masterSha256).not.toBe(asset.sha256);
  expect(asset.masterBytes).toBe(44 + Math.round(asset.duration * 48_000) * 3);
  expect(asset.cooldownMs).toBeGreaterThanOrEqual(0);
  expect(asset.maxVoices).toBeGreaterThan(0);
  expect(asset.priority).toBeGreaterThan(0);
  expect(asset.gainDb).toBeLessThanOrEqual(0);
  for (const range of [asset.pitch, asset.variationDb]) {
    expect(range).toHaveLength(2);
    expect(range[0]).toBeLessThanOrEqual(range[1]);
  }
});

it('preserves the two unmodulated four-second cycles with guards outside the playable range', () => {
  const loops = assets.filter(a => a.loop);
  expect(loops.map(a => a.id).sort()).toEqual(['drill_loop', 'passive_rig']);
  for (const loop of loops) {
    expect(loop).toMatchObject({
      duration: 4, loopStart: 0, loopEnd: 4, guardSeconds: 0.125,
      pitch: [0, 0], variationDb: [0, 0], maxVoices: 1,
    });
  }
  expect(manifest.passive_rig.gainDb).toBe(-6.5);
  const truncated = { numberOfChannels: 1, length: 192_000, sampleRate: 48_000 } as AudioBuffer;
  expect(() => prepareBuffer('drill_loop', truncated)).toThrow(/bounds/);
});

it('applies the 04A.3.1 variation ranges to every drilling variant', () => {
  for (const a of assets) {
    if (a.id.startsWith('dig_impact_'))
      expect(a).toMatchObject({ pitch: [-0.65, 0.65], variationDb: [-0.85, 0.55] });
    if (a.id.startsWith('rock_crunch_'))
      expect(a).toMatchObject({ pitch: [-0.85, 0.85], variationDb: [-1.1, 0.7] });
    if (a.id.startsWith('debris_'))
      expect(a).toMatchObject({ pitch: [-0.9, 0.9], variationDb: [-1.3, 0.8] });
  }
});
