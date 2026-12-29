import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import mantle from '../src/rendering/mantle.json';
import checksums from './mantle-checksums.json';
import { camera } from '../src/rendering/viewport';
import { origin, tip } from '../src/rendering/machine';
import { getLayerForDepth } from '../src/game/progression/layers';
import { envAssetKey, loadArt, mantleTextures } from '../src/rendering/assets';
import { liftTravel } from '../src/rendering/mantle';
import { resolveLayerId } from '../src/rendering/scene';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('ships all 41 verified Obsidian Cathedral V01.1 PNGs with exact dimensions and SHA-256 hashes', () => {
  const assetEntries = Object.entries(mantle.assets);
  expect(assetEntries).toHaveLength(41);

  const critical = assetEntries.filter(([, a]) => a.critical);
  const optional = assetEntries.filter(([, a]) => !a.critical);
  expect(critical).toHaveLength(18);
  expect(optional).toHaveLength(23);
  expect(mantle.assets.foreground.critical).toBe(true);
  expect(mantle.assets['industrial-far'].critical).toBe(false);

  for (const [name, a] of assetEntries) {
    const rel = 'environments/mantle/' + name + '.png';
    const png = readFileSync('public/assets/deeper/' + rel);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([a.width * a.frames, a.height]);
    expect(createHash('sha256').update(png).digest('hex')).toBe(
      checksums[rel as keyof typeof checksums],
    );
  }

  const shipped = readdirSync('public/assets/deeper/environments/mantle')
    .map((f) => 'environments/mantle/' + f)
    .sort();
  expect(shipped).toHaveLength(41);
  expect(shipped).toEqual(Object.keys(checksums).sort());
});

it('omits lower-left rubble from all portrait/tablet views while preserving 9 registered Mantle cameras', () => {
  expect(Object.keys(mantle.views)).toHaveLength(9);
  for (const [key, view] of Object.entries(mantle.views)) {
    const [width, height] = key.split('x').map(Number);
    const c = camera(width, height, 'mantle');
    expect([c.w, c.h, c.scale, c.cropLeft, c.cropTop]).toEqual([
      ...view.native,
      view.scale,
      view.cropLeft,
      view.cropTop,
    ]);
    expect(c.feet).toEqual(view.minerFeet);
    expect(c.split).toBe(view.externalCastBeforeZ);
    expect(c.displayWidth - 2 * c.cropLeft).toBeGreaterThanOrEqual(width);
    expect(c.displayHeight - 2 * c.cropTop).toBeGreaterThanOrEqual(height);
    expect(c.placements.slice(c.split, c.split + 3).map((p) => p.asset)).toEqual([
      'contact-rock-left',
      'contact-rock-right',
      'scree',
    ]);
    expect(c.placements.slice(0, c.split).filter((p) => p.asset === 'track-shadow')).toHaveLength(
      2,
    );
    const portrait = view.native[0] < view.native[1];
    expect(c.placements).toHaveLength(portrait ? 73 : 77);
    expect(c.split).toBe(portrait ? 57 : 61);
    if (portrait) {
      expect(c.placements.some((p) => p.asset === 'rubble')).toBe(false);
    }
    c.placements.forEach((p, i) => {
      expect(p.z).toBe(i);
      expect(p.frame ?? 0).toBeLessThan(mantleTextures[p.asset].frames);
    });
    expect(origin.y + 392 / 2).toBe(59.5);
    expect([origin.x + 192 / 2, origin.y + 503 / 2]).toEqual([tip.x, tip.y]);
  }
});

it.each([
  [320, 568],
  [375, 600],
  [375, 667],
  [390, 844],
  [430, 932],
  [440, 642],
  [640, 320],
  [667, 375],
  [844, 390],
  [768, 896],
  [768, 897],
  [768, 900],
  [768, 1024],
  [820, 960],
  [834, 980],
  [1024, 960],
  [1024, 1024],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
])('covers %i × %i cleanly with uniform scale in Mantle', (width, height) => {
  const c = camera(width, height, 'mantle');
  const portrait = c.placements.some((p) => p.asset === 'upper-vault');
  expect(c.w).toBeLessThanOrEqual(portrait ? 384 : 944);
  expect(c.h).toBeLessThanOrEqual(portrait ? 800 : 560);
  expect(c.cropLeft).toBeGreaterThanOrEqual(0);
  expect(c.cropTop).toBeGreaterThanOrEqual(0);
  expect(c.displayWidth - 2 * c.cropLeft).toBeGreaterThanOrEqual(width);
  expect(c.displayHeight - 2 * c.cropTop).toBeGreaterThanOrEqual(height);
});

it('maps all eight authoritative geological depth fixtures to the exact layer', () => {
  const cases: Array<[number, 'crust' | 'mantle' | 'core']> = [
    [0, 'crust'],
    [34_999, 'crust'],
    [35_000, 'mantle'],
    [35_001, 'mantle'],
    [35_964, 'mantle'],
    [2_899_999, 'mantle'],
    [2_900_000, 'core'],
    [6_371_000, 'core'],
  ];
  for (const [depth, expected] of cases) {
    expect(getLayerForDepth(depth).id).toBe(expected);
  }
  expect(resolveLayerId(() => true)).toBe('crust');
  expect(resolveLayerId(() => false)).toBe('core');
  expect(resolveLayerId(() => 'mantle')).toBe('mantle');
});

it('loads Mantle assets lazily and keeps Crust and Mantle asset namespaces isolated', async () => {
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
      }
      get src() {
        return this._src;
      }
      decode() {
        return Promise.reject(new Error('offline-test'));
      }
    },
  );
  const invalidate = vi.fn();
  const art = loadArt(invalidate);
  expect(requestedUrls.some((u) => u.includes('/environments/'))).toBe(false);

  art.environment('far-cavern', 'crust');
  expect(requestedUrls.some((u) => u.endsWith('/environments/crust/far-cavern.png'))).toBe(true);
  expect(requestedUrls.some((u) => u.includes('/environments/mantle/'))).toBe(false);

  art.environment('far-cavern', 'mantle');
  expect(requestedUrls.some((u) => u.endsWith('/environments/mantle/far-cavern.png'))).toBe(true);

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(art.failed?.has(envAssetKey('mantle', 'far-cavern'))).toBe(true);
  expect(art.failed?.has(envAssetKey('crust', 'far-cavern'))).toBe(true);
});

it('computes continuous smoothstep lift travel across the 10,560 ms loop without gaps', () => {
  expect(liftTravel(0)).toBe(0);
  expect(liftTravel(0.15)).toBe(0);
  expect(liftTravel(0.37)).toBe(54);
  expect(liftTravel(0.66)).toBe(54);
  expect(liftTravel(0.88)).toBe(0);
  for (let i = 0; i <= 1056; i++) {
    const y = liftTravel(i / 1056);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(54);
  }
});

it('evicts failed decode cache entries so recovery and fresh loaders succeed while preserving decoded assets', async () => {
  let failSupportLeft = true;
  let supportLeftRequests = 0;
  let farCavernRequests = 0;
  vi.stubGlobal(
    'Image',
    class {
      private _src = '';
      naturalWidth = 0;
      naturalHeight = 0;
      set src(value: string) {
        this._src = value;
        if (value.endsWith('/environments/mantle/support-left.png')) {
          supportLeftRequests++;
          if (!failSupportLeft) {
            this.naturalWidth = mantleTextures['support-left'].width;
            this.naturalHeight = mantleTextures['support-left'].height;
          }
        } else if (value.endsWith('/environments/mantle/far-cavern.png')) {
          farCavernRequests++;
          this.naturalWidth = mantleTextures['far-cavern'].width;
          this.naturalHeight = mantleTextures['far-cavern'].height;
        }
      }
      get src() {
        return this._src;
      }
      decode() {
        if (this._src.endsWith('/environments/mantle/support-left.png') && failSupportLeft) {
          return Promise.reject(new Error('network-down'));
        }
        return Promise.resolve();
      }
    },
  );

  const invalidate = vi.fn();
  const art1 = loadArt(invalidate);
  art1.environment('far-cavern', 'mantle');
  art1.environment('support-left', 'mantle');
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(art1.has(envAssetKey('mantle', 'far-cavern'))).toBe(true);
  expect(art1.has(envAssetKey('mantle', 'support-left'))).toBe(false);
  expect(art1.failed?.has(envAssetKey('mantle', 'support-left'))).toBe(true);
  expect(supportLeftRequests).toBe(1);
  expect(farCavernRequests).toBe(1);

  // Repeated environment() call without recovery must NOT issue a per-frame retry storm
  art1.environment('support-left', 'mantle');
  expect(supportLeftRequests).toBe(1);

  // Restore network and trigger explicit recovery on existing loader
  failSupportLeft = false;
  expect(art1.retryEnvironment?.('mantle')).toBe(true);
  art1.environment('support-left', 'mantle');
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(supportLeftRequests).toBe(2);
  expect(art1.has(envAssetKey('mantle', 'support-left'))).toBe(true);
  expect(art1.failed?.has(envAssetKey('mantle', 'support-left'))).toBe(false);

  // Fresh loader reuses already-decoded cache without redundant fetches
  const art2 = loadArt(vi.fn());
  art2.environment('far-cavern', 'mantle');
  art2.environment('support-left', 'mantle');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(art2.has(envAssetKey('mantle', 'far-cavern'))).toBe(true);
  expect(art2.has(envAssetKey('mantle', 'support-left'))).toBe(true);
  expect(farCavernRequests).toBe(1);
  expect(supportLeftRequests).toBe(2);
});

it('bounds retry bursts, blocks event storms during cooldown, and recovers after cooldown or genuine offline-to-online transition', async () => {
  let clock = 1_000;
  let failRight = true;
  let rightRequests = 0;
  let vaultRequests = 0;
  vi.stubGlobal(
    'Image',
    class {
      private _src = '';
      naturalWidth = 0;
      naturalHeight = 0;
      set src(value: string) {
        this._src = value;
        if (value.endsWith('/environments/mantle/support-right.png')) {
          rightRequests++;
          if (!failRight) {
            this.naturalWidth = mantleTextures['support-right'].width;
            this.naturalHeight = mantleTextures['support-right'].height;
          }
        } else if (value.endsWith('/environments/mantle/upper-vault.png')) {
          vaultRequests++;
          this.naturalWidth = mantleTextures['upper-vault'].width;
          this.naturalHeight = mantleTextures['upper-vault'].height;
        }
      }
      get src() {
        return this._src;
      }
      decode() {
        if (this._src.endsWith('/environments/mantle/support-right.png') && failRight) {
          return Promise.reject(new Error('persistent-503'));
        }
        return Promise.resolve();
      }
    },
  );

  const art = loadArt(vi.fn(), () => clock);
  art.environment('upper-vault', 'mantle');
  // Exhaust initial 4-attempt burst
  for (let i = 0; i < 4; i++) {
    art.retryEnvironment?.('mantle', 'default');
    art.environment('support-right', 'mantle');
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(rightRequests).toBe(4);
  expect(vaultRequests).toBe(1);

  // Storm of repeated online/default recovery events inside cooldown must NOT bypass limit
  for (let i = 0; i < 10; i++) {
    expect(art.retryEnvironment?.('mantle', 'online')).toBe(false);
    expect(art.retryEnvironment?.('mantle', 'default')).toBe(false);
    art.environment('support-right', 'mantle');
  }
  expect(rightRequests).toBe(4);

  // Genuine offline -> online transition grants exactly 1 controlled retry even inside cooldown
  art.markOffline?.();
  expect(art.retryEnvironment?.('mantle', 'online')).toBe(true);
  art.environment('support-right', 'mantle');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(rightRequests).toBe(5);

  // Repeated online without another offline is blocked again during re-armed cooldown
  expect(art.retryEnvironment?.('mantle', 'online')).toBe(false);
  expect(rightRequests).toBe(5);

  // After 15s cooldown elapses and network is restored, recovery succeeds and preserves cached images
  failRight = false;
  clock += 15_000;
  expect(art.retryEnvironment?.('mantle', 'online')).toBe(true);
  art.environment('support-right', 'mantle');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(rightRequests).toBe(6);
  expect(vaultRequests).toBe(1);
  expect(art.has(envAssetKey('mantle', 'support-right'))).toBe(true);
  expect(art.has(envAssetKey('mantle', 'upper-vault'))).toBe(true);
});
