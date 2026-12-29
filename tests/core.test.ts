import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import coreManifest from '../src/rendering/core.json';
import checksums from './core-checksums.json';
import { camera } from '../src/rendering/viewport';
import { origin, tip } from '../src/rendering/machine';
import { getLayerForDepth } from '../src/game/progression/layers';
import { clips, coreTextures, envAssetKey, loadArt } from '../src/rendering/assets';
import { CORE_THERMAL_CONTROLS, coreThermalAssets } from '../src/rendering/core';
import { mirrorX } from '../src/rendering/characterAnimations';
import { resolveLayerId, environmentReady } from '../src/rendering/scene';
import { ThermalQualityController } from '../src/rendering/core';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('ships all 34 verified Batch 03D.2 Iron Ocean PNGs with exact dimensions and SHA-256 hashes', () => {
  const assetEntries = Object.entries(coreManifest.assets);
  expect(assetEntries).toHaveLength(34);

  const critical = assetEntries.filter(([, a]) => a.critical);
  const optional = assetEntries.filter(([, a]) => !a.critical);
  expect(critical).toHaveLength(14);
  expect(optional).toHaveLength(20);
  expect(coreManifest.assets['iron-ocean'].critical).toBe(true);
  expect(coreManifest.assets['rock-bench-and-cut-face'].critical).toBe(true);
  expect(coreManifest.assets['burial-edge'].critical).toBe(true);
  expect(coreManifest.assets.embers.critical).toBe(false);
  expect(coreManifest.assets['source-ocean'].critical).toBe(false);

  for (const [name, a] of assetEntries) {
    const rel = 'environments/core/' + name + '.png';
    const png = readFileSync('public/assets/deeper/' + rel);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([a.width * a.frames, a.height]);
    expect(createHash('sha256').update(png).digest('hex')).toBe(
      checksums[rel as keyof typeof checksums],
    );
  }

  const shipped = readdirSync('public/assets/deeper/environments/core')
    .map((f) => 'environments/core/' + f)
    .sort();
  expect(shipped).toHaveLength(34);
  expect(shipped).toEqual(Object.keys(checksums).sort());
  // Audit masks and proof-only UI masks must never ship in production assets.
  expect(shipped.some((f) => f.includes('protected') || f.includes('ui-clear'))).toBe(false);
});

it('preserves all 9 registered Iron Ocean cameras, 10-layer ordering, rig origin, and minerFeet', () => {
  expect(Object.keys(coreManifest.views)).toHaveLength(9);
  for (const [key, view] of Object.entries(coreManifest.views)) {
    const [width, height] = key.split('x').map(Number);
    const c = camera(width, height, 'core');
    expect([c.w, c.h, c.displayWidth, c.displayHeight, c.cropLeft, c.cropTop]).toEqual([
      ...view.native,
      view.displayWidth,
      view.displayHeight,
      view.cropLeft,
      view.cropTop,
    ]);
    expect(c.feet).toEqual(view.minerFeet);
    expect(c.split).toBe(8);
    expect(c.placements).toHaveLength(10);
    expect(c.placements.slice(0, c.split).map((p) => p.asset)).toEqual([
      'iron-ocean',
      `gauge-cables-${view.template}`,
      'retaining-walls',
      'flanks',
      'pressure-ceiling',
      `miner-staging-${view.template}`,
      'rock-bench-and-cut-face',
      'contact-shade',
    ]);
    expect(c.placements.slice(c.split).map((p) => p.asset)).toEqual([
      'burial-edge',
      'near-field',
    ]);
    expect(c.displayWidth - 2 * c.cropLeft).toBeGreaterThanOrEqual(width);
    expect(c.displayHeight - 2 * c.cropTop).toBeGreaterThanOrEqual(height);
    expect(origin.y + 392 / 2).toBe(59.5);
    expect([origin.x + 192 / 2, origin.y + 503 / 2]).toEqual([tip.x, tip.y]);
  }
});

it.each([
  [320, 568],
  [375, 600],
  [375, 667],
  [375, 812],
  [390, 844],
  [430, 932],
  [440, 642],
  [430, 642],
  [440, 656],
  [640, 320],
  [667, 375],
  [740, 360],
  [812, 375],
  [844, 390],
  [768, 896],
  [768, 897],
  [768, 900],
  [768, 1024],
  [820, 960],
  [834, 980],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
])('covers %i × %i cleanly with zero exposed edges in Core', (width, height) => {
  const c = camera(width, height, 'core');
  expect(c.w).toBeLessThanOrEqual(1024);
  expect(c.h).toBeLessThanOrEqual(800);
  expect(c.cropLeft).toBeGreaterThanOrEqual(0);
  expect(c.cropTop).toBeGreaterThanOrEqual(0);
  expect(c.displayWidth - 2 * c.cropLeft).toBeGreaterThanOrEqual(width);
  expect(c.displayHeight - 2 * c.cropTop).toBeGreaterThanOrEqual(height);
});

it('maps all 11 authoritative geological depth fixtures to the exact layer', () => {
  const cases: Array<[number, 'crust' | 'mantle' | 'core']> = [
    [0, 'crust'],
    [34_999, 'crust'],
    [35_000, 'mantle'],
    [35_964, 'mantle'],
    [2_899_999, 'mantle'],
    [2_900_000, 'core'],
    [2_900_001, 'core'],
    [3_482_650, 'core'],
    [5_000_000, 'core'],
    [6_370_999, 'core'],
    [6_371_000, 'core'],
  ];
  for (const [depth, expected] of cases) {
    expect(getLayerForDepth(depth).id).toBe(expected);
  }
  expect(resolveLayerId(() => 'core')).toBe('core');
});

it('loads Core assets lazily without leaking into Crust or Mantle sessions and recovers after critical failure', async () => {
  let failRock = true;
  let rockRequests = 0;
  const requestedUrls: string[] = [];

  vi.stubGlobal(
    'Image',
    class {
      private _src = '';
      naturalWidth = 0;
      naturalHeight = 0;
      set src(value: string) {
        this._src = value;
        requestedUrls.push(value);
        if (value.endsWith('/environments/core/rock-bench-and-cut-face.png')) {
          rockRequests++;
          if (!failRock) {
            this.naturalWidth = coreTextures['rock-bench-and-cut-face'].width;
            this.naturalHeight = coreTextures['rock-bench-and-cut-face'].height;
          }
        }
      }
      get src() {
        return this._src;
      }
      decode() {
        if (this._src.endsWith('/environments/core/rock-bench-and-cut-face.png') && !failRock) {
          return Promise.resolve();
        }
        return Promise.reject(new Error('network-error'));
      }
    },
  );

  let nowMs = 1000;
  const invalidate = vi.fn();
  const art = loadArt(invalidate, () => nowMs);
  expect(requestedUrls.some((u) => u.includes('/environments/core/'))).toBe(false);

  // Crust and Mantle requests must never trigger Core downloads.
  art.environment('far-cavern', 'crust');
  art.environment('far-cavern', 'mantle');
  expect(requestedUrls.some((u) => u.includes('/environments/core/'))).toBe(false);

  // Fail rock-bench-and-cut-face initially, then recover after online renewal.
  art.environment('rock-bench-and-cut-face', 'core');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(rockRequests).toBe(1);
  expect(art.failed?.has(envAssetKey('core', 'rock-bench-and-cut-face'))).toBe(true);

  failRock = false;
  expect(art.retryEnvironment?.('core', 'default')).toBe(true);
  art.environment('rock-bench-and-cut-face', 'core');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(rockRequests).toBe(2);
  expect(art.has(envAssetKey('core', 'rock-bench-and-cut-face'))).toBe(true);
  expect(art.failed?.has(envAssetKey('core', 'rock-bench-and-cut-face'))).toBe(false);
});

it('exposes all 12 independent thermal controls and per-profile thermal asset lists', () => {
  expect(CORE_THERMAL_CONTROLS).toHaveLength(12);
  for (const profile of ['phone', 'tablet', 'wide'] as const) {
    const list = coreThermalAssets(profile);
    expect(list).toHaveLength(12);
    for (const id of list) {
      expect(coreTextures[id]).toBeDefined();
      expect(coreTextures[id].effects).toBe(true);
      expect(coreTextures[id].critical).toBe(false);
    }
  }
});

it('preserves Batch 01C 56x48 companion frames and mirrored pivots (34,42) / (22,42)', () => {
  const minerClips = [...clips.values()].filter(
    (c) => c.id.startsWith('miner.') && c.id.endsWith('.32'),
  );
  expect(minerClips.length).toBeGreaterThanOrEqual(2);
  for (const clip of minerClips) {
    expect(clip.frameWidth).toBe(56);
    expect(clip.frameHeight).toBe(48);
    expect(clip.pivot).toEqual({ x: 34, y: 42 });
    expect(mirrorX(clip.pivot.x, clip.frameWidth, true)).toBe(22);
    expect(mirrorX(clip.pivot.x, clip.frameWidth, false)).toBe(34);
  }
});

it('never blocks static Core readiness on pending or failed optional thermal assets', () => {
  const c = camera(1440, 900, 'core');
  const failed = new Set<string>();
  const mockArt = Object.assign(new Map<string, HTMLImageElement>(), {
    miners() {},
    environment() {},
    failed,
  });

  // Missing critical scene asset must return false.
  expect(environmentReady('core', c, mockArt, false)).toBe(false);

  // Load all critical scene assets while ALL optional thermal assets remain indefinitely pending.
  for (const p of c.placements) {
    mockArt.set(envAssetKey('core', p.asset), {} as HTMLImageElement);
  }
  expect(environmentReady('core', c, mockArt, false)).toBe(true);

  // One or more failed optional thermal assets must still keep static Core ready.
  failed.add(envAssetKey('core', 'embers'));
  failed.add(envAssetKey('core', 'source-ocean'));
  expect(environmentReady('core', c, mockArt, false)).toBe(true);

  // Missing critical asset again must return false immediately.
  mockArt.delete(envAssetKey('core', 'rock-bench-and-cut-face'));
  expect(environmentReady('core', c, mockArt, false)).toBe(false);
  // Restore rock, remove contact-shade: unlit mode remains ready without contact-shade.
  mockArt.set(envAssetKey('core', 'rock-bench-and-cut-face'), {} as HTMLImageElement);
  mockArt.delete(envAssetKey('core', 'contact-shade'));
  expect(environmentReady('core', c, mockArt, false)).toBe(false);
  expect(environmentReady('core', c, mockArt, true)).toBe(true);
});

it('adapts thermal quality with hysteresis without oscillating on brief spikes', () => {
  const ctrl = new ThermalQualityController();
  expect(ctrl.current).toBe('high');

  // Inside 2,000 ms grace period: slow frames must not downgrade.
  for (let i = 0; i < 30; i++) ctrl.recordFrame(55);
  expect(ctrl.current).toBe('high');

  // Past grace period, a brief 4-frame spike must not downgrade.
  for (let i = 0; i < 24; i++) ctrl.recordFrame(16.7);
  for (let i = 0; i < 4; i++) ctrl.recordFrame(60);
  expect(ctrl.current).toBe('high');

  // Sustained slow frames (>= 16 of 24 > 42 ms) downgrade to low.
  for (let i = 0; i < 20; i++) ctrl.recordFrame(55);
  expect(ctrl.current).toBe('low');

  // Fast frames before the 8,000 ms cooldown must NOT upgrade back early.
  for (let i = 0; i < 120; i++) ctrl.recordFrame(16.7);
  expect(ctrl.current).toBe('low');

  // Advance past cooldown (8,000 ms) + 120 consecutive fast frames (120+480 = 600 -> 10,020 ms).
  for (let i = 0; i < 600; i++) ctrl.recordFrame(16.7);
  expect(ctrl.current).toBe('high');
});

it('ships all 12 Core thermal exclusion masks at exact 544x332 dimensions', () => {
  for (const profile of ['phone', 'tablet', 'wide'] as const) {
    for (const kind of ['current', 'light', 'particles', 'shimmer'] as const) {
      const id = `mask-${kind}-${profile}`;
      const png = readFileSync(`public/assets/deeper/environments/core/${id}.png`);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([544, 332]);
    }
  }
});
