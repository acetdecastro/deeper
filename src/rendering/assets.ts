import animations from './clips.json';
import crust from './crust.json';
import mantle from './mantle.json';
import core from './core.json';
import assembly from './rig.json';
import { assetPath, registerClip, type Clip, type Point } from './animation';

interface Layer extends Point {
  id: string;
  file: string;
  z: number;
  w: number;
  h: number;
  group: string;
  frames: number;
  lamp?: string;
  glow?: boolean;
}
interface Rig {
  schemaVersion: number;
  canvas: { width: number; height: number };
  layers: Layer[];
  anchors: Record<string, Point & { z: number }>;
}

export type EnvironmentId = 'crust' | 'mantle' | 'core';

export interface EnvironmentTexture {
  width: number;
  height: number;
  frames: number;
  effects: boolean;
  critical?: boolean;
  frameMs?: number;
}

export const rig: Rig = assembly;
const manifest: { schemaVersion: number; clips: Clip[] } = animations;
if (manifest.schemaVersion !== 1 || rig.schemaVersion !== 2) throw Error('Unknown art schema');
export const clips = new Map(manifest.clips.map((c) => [c.id, registerClip(c)]));
export const pilotAnchor = rig.anchors.pilot ?? { x: rig.canvas.width / 2, y: 90, z: 1 };
export const layers: (Layer | typeof pilotAnchor)[] = [...rig.layers, pilotAnchor].sort(
  (a, b) => a.z - b.z,
);

export const ENV_RETRY_BURST_LIMIT = 4;
export const ENV_RETRY_COOLDOWN_MS = 15_000;

export type EnvironmentRecoveryReason = 'default' | 'online';

const decoded = new Map<string, Promise<HTMLImageElement | null>>();
function assetUrl(folder: string, file: string) {
  return '/assets/deeper/' + folder + '/' + assetPath(file);
}
function load(folder: string, file: string) {
  const url = assetUrl(folder, file);
  let result = decoded.get(url);
  if (!result) {
    const image = new Image();
    image.src = url;
    result = image.decode().then(
      () => image,
      () => {
        // Evict failed decodes so subsequent recovery retries or fresh loaders can re-fetch.
        if (decoded.get(url) === result) decoded.delete(url);
        return null;
      },
    );
    decoded.set(url, result);
  }
  return result;
}

export function characterImage(clip: Clip, folder = 'characters') {
  return load(folder, clip.file).then((image) =>
    image &&
    image.naturalWidth === clip.frameWidth * clip.frameCount &&
    image.naturalHeight === clip.frameHeight
      ? image
      : null,
  );
}

export const textures: Record<
  string,
  { width: number; height: number; frames: number; effects: boolean }
> = crust.assets;

export const mantleTextures: Record<
  string,
  { width: number; height: number; frames: number; effects: boolean; critical: boolean; frameMs?: number }
> = mantle.assets;

export const coreTextures: Record<
  string,
  { width: number; height: number; frames: number; effects: boolean; critical: boolean }
> = core.assets;

export const environmentTextures: Record<EnvironmentId, Record<string, EnvironmentTexture>> = {
  crust: textures,
  mantle: mantleTextures,
  core: coreTextures,
};

export function envAssetKey(env: EnvironmentId, id: string): string {
  return env === 'crust' ? id : `${env}:${id}`;
}

export type Art = Map<string, HTMLImageElement> & {
  miners(size: number): void;
  environment(id: string, env?: EnvironmentId): void;
  retryEnvironment?(env: EnvironmentId, reason?: EnvironmentRecoveryReason): boolean;
  markOffline?(): void;
  failed?: ReadonlySet<string>;
};
type Texture = Pick<Layer, 'id' | 'file' | 'w' | 'h' | 'frames'>;
const fallback = { id: 'rig.piloted', file: 'piloted.png', w: 384, h: 512, frames: 1 };
export function loadArt(invalidate: () => void, now: () => number = Date.now): Art {
  const requested = new Set<number>();
  const started = new Set<string>();
  const inFlight = new Set<string>();
  const failed = new Set<string>();
  const attempts = new Map<string, number>();
  const cooldownUntil = new Map<string, number>();
  const generations = new Map<string, number>();
  let offlineRenewalPending = false;

  const art = Object.assign(new Map<string, HTMLImageElement>(), {
    failed,
    markOffline() {
      offlineRenewalPending = true;
    },
    environment(id: string, env: EnvironmentId = 'crust') {
      const key = envAssetKey(env, id);
      if (art.has(key) || inFlight.has(key) || failed.has(key)) return;
      const spec = environmentTextures[env]?.[id];
      if (!spec) {
        failed.add(key);
        return;
      }
      const prevAttempts = attempts.get(key) ?? 0;
      if (prevAttempts >= ENV_RETRY_BURST_LIMIT) {
        failed.add(key);
        return;
      }
      const nextAttempts = prevAttempts + 1;
      attempts.set(key, nextAttempts);
      inFlight.add(key);
      const gen = (generations.get(key) ?? 0) + 1;
      generations.set(key, gen);

      const { width, height, frames } = spec;
      const folder = 'environments/' + env;
      const file = id + '.png';
      const url = assetUrl(folder, file);
      load(folder, file).then((image) => {
        if (generations.get(key) !== gen) return;
        inFlight.delete(key);
        if (!image || image.naturalWidth !== width * frames || image.naturalHeight !== height) {
          decoded.delete(url);
          failed.add(key);
          if (nextAttempts >= ENV_RETRY_BURST_LIMIT) {
            cooldownUntil.set(key, now() + ENV_RETRY_COOLDOWN_MS);
          }
          invalidate();
          return;
        }
        failed.delete(key);
        attempts.delete(key);
        cooldownUntil.delete(key);
        art.set(key, image);
        invalidate();
      });
    },
    retryEnvironment(env: EnvironmentId, reason: EnvironmentRecoveryReason = 'default'): boolean {
      const currentMs = now();
      const allowOfflineRenewal = reason === 'online' && offlineRenewalPending;
      if (allowOfflineRenewal) offlineRenewalPending = false;
      let cleared = false;
      for (const id of Object.keys(environmentTextures[env])) {
        const key = envAssetKey(env, id);
        if (art.has(key) || inFlight.has(key) || !failed.has(key)) continue;
        const used = attempts.get(key) ?? 0;
        if (used < ENV_RETRY_BURST_LIMIT) {
          failed.delete(key);
          cleared = true;
        } else if (currentMs >= (cooldownUntil.get(key) ?? 0)) {
          attempts.set(key, 0);
          cooldownUntil.delete(key);
          failed.delete(key);
          cleared = true;
        } else if (allowOfflineRenewal) {
          // One-shot controlled retry after a genuine offline -> online transition.
          attempts.set(key, ENV_RETRY_BURST_LIMIT - 1);
          cooldownUntil.delete(key);
          failed.delete(key);
          cleared = true;
        }
      }
      return cleared;
    },
    miners(size: number) {
      if (requested.has(size)) return;
      requested.add(size);
      for (const clip of clips.values()) {
        if (clip.id.startsWith('miner.') && clip.id.endsWith('.' + size)) add('characters', clip);
      }
    },
  });
  function add(folder: string, asset: Texture | Clip, critical = false) {
    const pending =
      'frameCount' in asset ? characterImage(asset, folder) : load(folder, asset.file);
    pending.then((image) => {
      if (
        !image ||
        ('w' in asset &&
          (image.naturalWidth !== asset.w * asset.frames || image.naturalHeight !== asset.h))
      ) {
        if (critical && !started.has(fallback.id)) {
          started.add(fallback.id);
          add('rig', fallback);
        }
        return;
      }
      art.set(asset.id, image);
      invalidate();
    });
  }
  for (const layer of rig.layers) {
    add('rig', layer, !layer.glow);
    if (layer.lamp && !layer.glow) {
      for (const state of ['dim', 'unlit']) {
        const id = layer.id + '.' + state;
        add('rig', { ...layer, id, file: id.slice(4) + '.png' });
      }
    }
  }
  for (const clip of clips.values()) {
    if (clip.id.startsWith('pilot.')) add('characters', clip, true);
  }
  add('ui', { id: 'toast', file: 'deeper-ui-notification-v01.png', w: 34, h: 26, frames: 1 });
  return art;
}
