import animations from './clips.json';
import crust from './crust.json';
import assembly from './rig.json';
import { assetPath, registerClip, type Clip, type Point } from './animation';

interface Layer extends Point {
  id: string;
  file: string;
  z: number;
  w: number;
  h: number;
  recoil: boolean;
}
interface Rig {
  schemaVersion: number;
  canvas: { width: number; height: number };
  layers: Layer[];
  anchors: Record<string, Point & { z: number }>;
}

export const rig: Rig = assembly;
const manifest: { schemaVersion: number; clips: Clip[] } = animations;
if (manifest.schemaVersion !== 1 || rig.schemaVersion !== 1) throw Error('Unknown art schema');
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
export type Art = Map<string, HTMLImageElement> & {
  miners(size: number): void;
  environment(id: string): void;
};
export function loadArt(invalidate: () => void): Art {
  const requested = new Set<number>();
  const started = new Set<string>();
  const art = Object.assign(new Map<string, HTMLImageElement>(), {
    environment(id: string) {
      if (started.has(id)) return;
      started.add(id);
      const { width, height, frames } = textures[id];
      load('environments/crust', id + '.png').then((image) => {
        if (!image || image.naturalWidth !== width * frames || image.naturalHeight !== height)
          return;
        art.set(id, image);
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
  function add(folder: string, asset: Layer | Clip) {
    const pending =
      'frameCount' in asset ? characterImage(asset, folder) : load(folder, asset.file);
    pending.then((image) => {
      if (!image) return;
      if (
        'w' in asset &&
        (image.naturalWidth !== asset.w * (asset.id === 'rig.bit' ? 12 : 1) ||
          image.naturalHeight !== asset.h)
      )
        return;
      art.set(asset.id, image);
      invalidate();
    });
  }
  for (const layer of rig.layers) {
    const strip = clips.get(layer.id);
    add('rig', strip ?? layer);
  }
  for (const clip of clips.values()) {
    if (clip.id.startsWith('pilot.')) add('characters', clip);
  }
  return art;
}
