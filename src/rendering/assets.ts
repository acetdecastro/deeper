import animations from './clips.json';
import crust from './crust.json';
import mantle from './mantle.json';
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

export type EnvironmentId = 'crust' | 'mantle';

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

const decoded = new Map<string, Promise<HTMLImageElement | null>>();
function load(folder: string, file: string) {
  const url = '/assets/deeper/' + folder + '/' + assetPath(file);
  let result = decoded.get(url);
  if (!result) {
    const image = new Image();
    image.src = url;
    result = image.decode().then(
      () => image,
      () => null,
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

export const environmentTextures: Record<EnvironmentId, Record<string, EnvironmentTexture>> = {
  crust: textures,
  mantle: mantleTextures,
};

export function envAssetKey(env: EnvironmentId, id: string): string {
  return env === 'crust' ? id : `${env}:${id}`;
}

export type Art = Map<string, HTMLImageElement> & {
  miners(size: number): void;
  environment(id: string, env?: EnvironmentId): void;
  failed?: ReadonlySet<string>;
};
type Texture = Pick<Layer, 'id' | 'file' | 'w' | 'h' | 'frames'>;
const fallback = { id: 'rig.piloted', file: 'piloted.png', w: 384, h: 512, frames: 1 };
export function loadArt(invalidate: () => void): Art {
  const requested = new Set<number>();
  const started = new Set<string>();
  const failed = new Set<string>();
  const art = Object.assign(new Map<string, HTMLImageElement>(), {
    failed,
    environment(id: string, env: EnvironmentId = 'crust') {
      const key = envAssetKey(env, id);
      if (started.has(key)) return;
      const spec = environmentTextures[env]?.[id];
      if (!spec) {
        failed.add(key);
        return;
      }
      started.add(key);
      const { width, height, frames } = spec;
      load('environments/' + env, id + '.png').then((image) => {
        if (!image || image.naturalWidth !== width * frames || image.naturalHeight !== height) {
          failed.add(key);
          invalidate();
          return;
        }
        art.set(key, image);
        invalidate();
      });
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
