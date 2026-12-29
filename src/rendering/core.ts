import coreManifest from './core.json';
import { envAssetKey, type Art } from './assets';
import type { Camera, Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;

export type CoreProfile = 'phone' | 'tablet' | 'wide';

export const CORE_THERMAL_CONTROLS = [
  'embers',
  'shimmer',
  'currents',
  'glints',
  'disturbances',
  'channel',
  'bounce',
  'fissure',
  'fragments',
  'surge',
  'extraEmbers',
  'heatBoost',
] as const;

export type CoreThermalControl = (typeof CORE_THERMAL_CONTROLS)[number];

export interface CoreThermalOptions extends Partial<Record<CoreThermalControl, boolean>> {
  mode?: 'ambient' | 'dig' | 'reduced' | 'static' | 'off';
  quality?: 'high' | 'low';
  strength?: number;
  reduceMotion?: boolean;
}

const BASE_FILL = coreManifest.base;
const SHARED_THERMAL_ASSETS = [
  'source-ocean',
  'source-channel',
  'surface-light',
  'channel',
  'glints',
  'embers',
  'fissure',
  'bounce',
] as const;

const MASK_KINDS = ['shimmer', 'current', 'light', 'particles'] as const;

export function coreThermalAssets(profile: CoreProfile): string[] {
  return [
    ...SHARED_THERMAL_ASSETS,
    ...MASK_KINDS.map((kind) => `mask-${kind}-${profile}`),
  ];
}

const tau = Math.PI * 2;
const rnd = Math.round;
const trunc = Math.floor;
const sin = Math.sin;
const sat = (x: number) => Math.max(0, Math.min(1, x));

function hash(a: number): number {
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}

function buffer(w: number, h: number): Brush {
  const surface = document.createElement('canvas');
  surface.width = w;
  surface.height = h;
  const ctx = surface.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

const GLINT_BANDS: ReadonlyArray<readonly [number, number]> = [
  [-164, -18],
  [91, -7],
  [-162, 12],
  [96, 25],
  [-204, -53],
  [115, -67],
  [-248, -41],
  [153, -39],
];

const DISTURBANCE_BANDS: ReadonlyArray<readonly [number, number]> = [
  [-172, -38],
  [99, -5],
  [-149, 4],
];

const SHIMMER_REGIONS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-166, -71, 69, 102],
  [100, -72, 74, 107],
  [-265, -120, 92, 78],
  [183, -124, 82, 87],
  [-36, 96, 72, 54],
  [-257, 142, 136, 46],
  [120, 141, 133, 48],
  [-78, 135, 154, 48],
  [-156, -113, 55, 45],
  [105, -112, 55, 42],
];

const WIDE_ONLY_SHIMMER = new Set([2, 3, 5, 6]);
const LOW_QUALITY_DISABLED = new Set<string>(coreManifest.quality.low.disable);

/**
 * Create the approved Batch 03D.2 Iron Ocean thermal atmosphere engine.
 * Pure Canvas 2D with zero getImageData readbacks and cached inter-tick patch
 * reuse between 24 Hz (or 12 Hz low-power) atmosphere updates.
 */
export function createIronOceanThermal(
  images: Record<string, HTMLImageElement>,
  profile: CoreProfile,
) {
  const [x0, y0, w, h] = coreManifest.effectRectXYWH;
  const wide = profile === 'wide';
  const dst = buffer(w, h);
  const tmp = buffer(w, h);
  const tm = coreManifest.timing;
  const clips = coreManifest.clips;
  let lastCacheKey = '';
  let lastVisibleCount = 0;

  function applyMask(c: Brush, img: HTMLImageElement) {
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(img, 0, 0);
    c.globalCompositeOperation = 'source-over';
  }

  function commitLayer(kind: (typeof MASK_KINDS)[number]) {
    applyMask(tmp, images[`mask-${kind}-${profile}`]);
    dst.drawImage(tmp.canvas, 0, 0);
    tmp.clearRect(0, 0, w, h);
  }

  function drawClip(
    name: keyof typeof clips,
    index: number,
    x: number,
    y: number,
    row = 0,
    alpha = 1,
  ) {
    const a = clips[name];
    tmp.globalAlpha = sat(alpha);
    tmp.drawImage(
      images[name],
      (trunc(index) % a.frames) * a.width,
      row * a.height,
      a.width,
      a.height,
      rnd(x) - x0,
      rnd(y) - y0,
      a.width,
      a.height,
    );
  }

  function draw(timeSeconds: number, opt: CoreThermalOptions = {}): HTMLCanvasElement {
    const mode = opt.mode ?? 'ambient';
    const low = opt.quality === 'low';
    const dig = mode === 'dig';
    const active = dig ? sat(opt.strength ?? 1) : 0;

    if (mode === 'off' || mode === 'static' || mode === 'reduced' || opt.reduceMotion) {
      if (lastCacheKey !== 'empty') {
        dst.clearRect(0, 0, w, h);
        lastCacheKey = 'empty';
        lastVisibleCount = 0;
      }
      return dst.canvas;
    }

    const fps = low ? 12 : 24;
    const tick = trunc(timeSeconds * fps + 1e-6);
    const t = tick / fps;
    const on = (k: CoreThermalControl) =>
      opt[k] !== false && (!low || !LOW_QUALITY_DISABLED.has(k));

    // Cache the rendered thermal patch between 24 Hz (or 12 Hz) ticks so 60 FPS
    // rig frames avoid re-rendering identical atmosphere output.
    const maskBits = CORE_THERMAL_CONTROLS.reduce(
      (acc, k, idx) => (on(k) ? acc | (1 << idx) : acc),
      0,
    );
    const cacheKey = `${tick}|${mode}|${low ? 1 : 0}|${Math.round(active * 16)}|${maskBits}`;
    if (cacheKey === lastCacheKey) {
      return dst.canvas;
    }
    lastCacheKey = cacheKey;
    lastVisibleCount = 0;

    dst.clearRect(0, 0, w, h);

    const drift = on('currents');
    const glints = on('glints');
    const hot = on('disturbances');
    const sea = images['source-ocean'];

    if (drift || glints || hot) {
      if (drift) {
        for (let i = 0; i < 3; i++) {
          const y = 60 + 46 * i;
          const phase = (t * tau) / tm.currents.periods[i] + i * 2.37;
          for (const side of [-1, 1] as const) {
            const x = side < 0 ? 2 : 358;
            const q = phase + side * 1.83;
            for (let j = 0; j < 46; j += 4) {
              const dy = y + j;
              const n = rnd(1.65 * sin(q + j * 0.156) + 0.35 * sin(q * 1.71 + j * 0.23));
              tmp.globalAlpha = 0.48 + 0.09 * sin(q + j * 0.095);
              tmp.drawImage(
                sea,
                x + n,
                dy,
                182,
                Math.min(4, 46 - j),
                x,
                dy,
                182,
                Math.min(4, 46 - j),
              );
            }
            tmp.globalAlpha = 0.13 + 0.1 * sin(q * 1.7);
            tmp.drawImage(images['surface-light'], x, y, 182, 46, x, y, 182, 46);
          }
        }
      }

      if (glints) {
        const a = tm.glints;
        for (let i = 0; i < GLINT_BANDS.length; i++) {
          const [x, y] = GLINT_BANDS[i];
          const s = (t + a.delays[i]) % a.periods[i];
          if (s < 24 / 7) drawClip('glints', s * 7, x, y, 0, 0.85);
        }
      }

      if (hot) {
        const a = tm.disturbances;
        for (let i = 0; i < DISTURBANCE_BANDS.length; i++) {
          const [x, y] = DISTURBANCE_BANDS[i];
          const s = (t + a.delays[i]) % a.periods[i];
          if (s < 2.7) {
            tmp.globalAlpha = 0.51 * sin((s * Math.PI) / 2.7) ** 2;
            const u = x - x0 + rnd(s * 7);
            const v = y - y0;
            tmp.drawImage(images['surface-light'], u, v, 51, 17, u, v, 51, 17);
          }
        }
      }
      commitLayer('current');
    }

    if (on('shimmer')) {
      const q = trunc(t * 12) / 12;
      const boost = on('heatBoost') ? active : 0;
      for (let i = 0; i < SHIMMER_REGIONS.length; i++) {
        if (!wide && WIDE_ONLY_SHIMMER.has(i)) continue;
        const [x, y, width, height] = SHIMMER_REGIONS[i];
        const lower = y > 0;
        const source = lower ? images['source-channel'] : sea;
        const bands = height > 80 ? 10 : 6;
        for (let j = 0; j < bands; j++) {
          const phi = i * 2.37 + j * 4.31;
          const cy = y + height - 4 - trunc((q * (8 + (j % 8)) + j * 17 + i * 13) % (height - 4));
          const dx = sin(q * (2.35 + i * 0.19) + phi) + 0.35 * sin(q * 5.4 + phi * 0.6);
          if (Math.abs(dx) < 0.28) continue;
          const k =
            lower && boost > 0 && Math.abs(dx) > 1.2 - 0.32 * boost && sin(q * 2.2 + phi) > 0
              ? 2
              : 1;
          const length = trunc(width * (0.31 + 0.35 * hash(701 * i + j)));
          const a = x - x0 + trunc((width - length) * (0.5 + 0.46 * sin(q * 0.48 + phi)));
          const v = cy - y0;
          tmp.globalAlpha = 0.57 + 0.22 * sin(phi + q * 1.8);
          tmp.drawImage(
            source,
            a + Math.sign(dx) * k,
            v - (lower ? 220 : 0),
            length,
            1 + (j % 3),
            a,
            v,
            length,
            1 + (j % 3),
          );
        }
      }
      commitLayer('shimmer');
    }

    const flare =
      active && on('surge') ? active * (0.64 + 0.23 * sin(t * 5.1) + 0.13 * sin(t * 8.2)) : 0;
    if (on('channel') || on('bounce') || on('fissure') || flare) {
      if (on('channel')) {
        for (let i = 0; i < 7; i++) {
          const x = 78 * i;
          const len = Math.min(78, w - x);
          tmp.globalAlpha = 0.24 + 0.15 * sin(t * (0.7 + 0.09 * i) + i * 3.4) + 0.06 * sin(t * 1.62 + i);
          tmp.drawImage(images.channel, x, 0, len, 112, x, 220, len, 112);
        }
      }
      if (on('bounce')) {
        drawClip('bounce', (t + tm.bounce.phase) * 6, -40, 92, 0, 0.48 + 0.22 * sin(t * 1.7) + 0.22 * active);
      }
      if (on('fissure')) {
        drawClip('fissure', (t + tm.fissure.phase) * 8, -40, 92, 0, 0.48 + 0.19 * sin(t * 1.21));
      }
      if (flare) {
        drawClip('fissure', (t + 0.54) * 8, -40, 92, 0, flare);
      }
      commitLayer('light');
    }

    const count = low ? coreManifest.budgets.low : coreManifest.budgets[profile];
    const drawEmber = (i: number, fragment = false) => {
      const h0 = tm.particles.seed + 2741 * i;
      const extra = i >= count[0];
      const side = i % 2 === 0 ? 1 : -1;
      const vent = fragment || extra || i % 5 === 4 || i % 7 === 5;
      const period = fragment
        ? 1.3 + hash(h0) * 0.94
        : (vent ? 1.55 : 2.58) + hash(h0) * (vent ? 0.68 : 1.48);
      const tickVal = t / period + hash(h0 + 12);
      const n = trunc(tickVal);
      let s = tickVal - n;
      const rand = (id: number) => hash(h0 + id + 1097 * n);
      const life = fragment ? 0.48 + rand(1) * 0.14 : 0.93 + rand(1) * 0.065;
      if (s > life) return;
      s /= life;

      let x: number;
      let y: number;
      if (vent) {
        const r = rand(2);
        x = side * (4 + r * 10 + s * (fragment ? 22 : 14) + 2 * sin(s * 4.1 + i));
        y = (wide ? 149 : 145) + rand(3) * 5 - s * 19 + s * s * 2;
        if (fragment) {
          x = side * (23 + 2 * r + 10 * s + 1.5 * sin(6 * s));
          y = 132 - 46 * s + 14 * s * s;
        } else if (extra) {
          x = side * (25 + 4 * r + 5 * s + 1.8 * sin(5 * s));
          y = 128 - 31 * s + 4 * s * s;
        }
      } else {
        const span = wide ? 69 : 56;
        x = side * (102 + rand(2) * span + 5 * sin(s * 4.4 + i) + s * (rand(4) - 0.45) * 12);
        const high = wide && i % 4 < 2;
        y = 35 - rand(6) * 32 - s * (26 + rand(5) * 39);
        if (wide) {
          if (high) {
            x = side * (103 + rand(2) * 65 + 3 * sin(s * 4.4 + i));
            y = -89 - rand(6) * 5 - s * (23 + rand(5) * 12);
          } else {
            x = side * (101 + rand(2) * 30 + 3 * sin(s * 4.4 + i));
            y = 30 - rand(6) * 6 - s * (19 + rand(5) * 13);
          }
        }
      }

      const alpha =
        Math.min(0.99, 0.78 + 0.22 * rand(9) + 0.11 * sin(s * 9 + i)) *
        sat(s * 14) *
        sat((1 - s) * 9) *
        (extra ? active : 1);
      const row = fragment ? 3 : rand(7) > 0.87 ? 2 : rand(8) > 0.44 ? 1 : 0;
      drawClip('embers', s * 16 + rand(11) * 8, x - 4, y - 4, row, alpha);
      lastVisibleCount++;
    };

    if (on('embers')) for (let i = 0; i < count[0]; i++) drawEmber(i);
    if (active && on('extraEmbers')) for (let i = count[0]; i < count[1]; i++) drawEmber(i);
    if (active && on('fragments')) for (let i = 0; i < (wide ? 3 : 2); i++) drawEmber(60 + i, true);
    if (lastVisibleCount > 0) commitLayer('particles');

    return dst.canvas;
  }

  return {
    draw,
    stage(ctx: Brush, timeSeconds: number, opt: CoreThermalOptions, cx: number, cy: number) {
      const overlay = draw(timeSeconds, opt);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(overlay, cx * 2 + x0 * 2, cy * 2 + y0 * 2, w * 2, h * 2);
      ctx.restore();
    },
    get visibleParticleSlots() {
      return lastVisibleCount;
    },
  };
}

function readDiagnosticOverrides(): CoreThermalOptions | undefined {
  if (!import.meta.env.DEV) return undefined;
  if (typeof globalThis === 'undefined') return undefined;
  const overrides = (globalThis as Record<string, unknown>).__deeperCoreThermal;
  return overrides && typeof overrides === 'object' ? (overrides as CoreThermalOptions) : undefined;
}

export type ThermalQuality = 'high' | 'low';

/**
 * Hysteresis-protected thermal quality adapter driven by sustained frame timing.
 * - Starts at 'high' (24 Hz, full authored ambient/dig budgets).
 * - Downgrades to 'low' (12 Hz, 6 ambient / 8 dig slots, shimmer/currents/
 *   disturbances/fragments/bounce/surge disabled) only after sustained slow
 *   rendering (>= 16 of 24 recent frames > 42 ms, after a 2,000 ms grace period).
 * - Recovers to 'high' only after an 8,000 ms cooldown AND 120 consecutive
 *   fast frames (<= 24 ms), preventing oscillation.
 * Never alters drilling machine, pilot, or companion animation quality.
 */
export class ThermalQualityController {
  private quality: ThermalQuality = 'high';
  private elapsedMs = 0;
  private downgradedAtMs = -Infinity;
  private slowWindow: number[] = [];
  private fastStreak = 0;

  get current(): ThermalQuality {
    return this.quality;
  }

  recordFrame(deltaMs: number): ThermalQuality {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return this.quality;
    this.elapsedMs += deltaMs;

    if (this.quality === 'high') {
      if (this.elapsedMs < 2000) return this.quality;
      this.slowWindow.push(deltaMs);
      if (this.slowWindow.length > 24) this.slowWindow.shift();
      if (this.slowWindow.length === 24) {
        const slowCount = this.slowWindow.filter((d) => d > 42).length;
        if (slowCount >= 16) {
          this.quality = 'low';
          this.downgradedAtMs = this.elapsedMs;
          this.slowWindow.length = 0;
          this.fastStreak = 0;
        }
      }
      return this.quality;
    }

    if (this.elapsedMs - this.downgradedAtMs < 8000) {
      this.fastStreak = 0;
      return this.quality;
    }
    if (deltaMs <= 24) {
      this.fastStreak++;
      if (this.fastStreak >= 120) {
        this.quality = 'high';
        this.fastStreak = 0;
        this.slowWindow.length = 0;
      }
    } else {
      this.fastStreak = 0;
    }
    return this.quality;
  }

  reset(): void {
    this.quality = 'high';
    this.elapsedMs = 0;
    this.downgradedAtMs = -Infinity;
    this.slowWindow.length = 0;
    this.fastStreak = 0;
  }
}

function tryCreateThermal(
  art: Art,
  profile: CoreProfile,
): ReturnType<typeof createIronOceanThermal> | null {
  const needed = coreThermalAssets(profile);
  const loadedImages: Record<string, HTMLImageElement> = {};
  for (const id of needed) {
    const img = art.get(envAssetKey('core', id));
    if (!img) return null;
    loadedImages[id] = img;
  }
  return createIronOceanThermal(loadedImages, profile);
}

export function core(
  camera: Camera,
  view: Viewport,
  art: Art,
  unlit: boolean,
  explicitThermalOptions?: CoreThermalOptions,
) {
  const { w, h, cx, cy, split, placements } = camera;
  const profile: CoreProfile =
    camera.profile === 'phone' || camera.profile === 'tablet' || camera.profile === 'wide'
      ? camera.profile
      : w < h
        ? w >= 384
          ? 'tablet'
          : 'phone'
        : 'wide';

  const stage = buffer(w * 2, h * 2);
  stage.setTransform(2, 0, 0, 2, cx * 2, cy * 2);

  // Pre-composite the static z0–z7 Iron Ocean layers once at native resolution.
  const back = buffer(w, h);
  back.translate(cx, cy);
  for (let i = 0; i < split; i++) {
    const p = placements[i];
    if (unlit && p.asset === 'contact-shade') continue;
    const image = art.get(envAssetKey('core', p.asset));
    if (!image) continue;
    back.globalAlpha = p.opacity;
    back.drawImage(image, p.x, p.y);
  }
  back.globalAlpha = 1;

  // Pre-composite the static z9–z10 foreground burial edge & near field once.
  const frontCache = buffer(w, h);
  frontCache.translate(cx, cy);
  for (let i = split; i < placements.length; i++) {
    const p = placements[i];
    const image = art.get(envAssetKey('core', p.asset));
    if (!image) continue;
    frontCache.globalAlpha = p.opacity;
    frontCache.drawImage(image, p.x, p.y);
  }
  frontCache.globalAlpha = 1;

  // Bind thermal atmosphere if already loaded; optional textures may also attach
  // in-place later via attachThermal(art) without rebuilding static surfaces.
  let thermal: ReturnType<typeof createIronOceanThermal> | null = unlit
    ? null
    : tryCreateThermal(art, profile);

  return {
    stage,
    get hasThermal() {
      return thermal !== null;
    },
    attachThermal(nextArt: Art): boolean {
      if (unlit || thermal) return thermal !== null;
      thermal = tryCreateThermal(nextArt, profile);
      return thermal !== null;
    },
    behind(ms: number, reduced: boolean, digStrength = 0, quality: ThermalQuality = 'high') {
      stage.setTransform(2, 0, 0, 2, cx * 2, cy * 2);
      stage.globalAlpha = 1;
      stage.fillStyle = BASE_FILL;
      stage.fillRect(-cx, -cy, w, h);
      stage.drawImage(back.canvas, -cx, -cy);

      if (thermal && !unlit && !reduced) {
        const overrides = explicitThermalOptions ?? readDiagnosticOverrides();
        const strength = sat(digStrength);
        const opts: CoreThermalOptions = {
          mode: strength > 0.01 ? 'dig' : 'ambient',
          strength,
          quality,
          reduceMotion: reduced,
          ...overrides,
        };
        thermal.stage(stage, ms / 1000, opts, cx, cy);
        stage.setTransform(2, 0, 0, 2, cx * 2, cy * 2);
      }
    },
    front(_ms: number, _reduced: boolean, _active: boolean) {
      stage.globalAlpha = 1;
      stage.drawImage(frontCache.canvas, -cx, -cy);
    },
    present(c: Brush, shake: number) {
      const sx = view.w / view.width;
      const sy = view.h / view.height;
      c.setTransform(sx, 0, 0, sy, 0, 0);
      c.imageSmoothingEnabled = false;
      c.fillStyle = BASE_FILL;
      c.fillRect(0, 0, view.width, view.height);
      c.drawImage(
        stage.canvas,
        -camera.cropLeft,
        -camera.cropTop + shake,
        camera.displayWidth,
        camera.displayHeight,
      );
    },
  };
}
