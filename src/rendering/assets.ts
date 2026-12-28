import animations from './clips.json';
import assembly from './rig.json';
import { registerClip, type Clip, type Point } from './animation';

interface Layer extends Point {
  id: string;
  file: string;
  z: number;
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
  const url = '/assets/deeper/' + folder + '/' + encodeURIComponent(file);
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

export type Art = Map<string, HTMLImageElement>;
export function loadArt(invalidate: () => void): Art {
  const art: Art = new Map();
  function add(folder: string, asset: Layer | Clip) {
    load(folder, asset.file).then((image) => {
      if (!image) return;
      if (
        'frameCount' in asset &&
        (image.naturalWidth !== asset.frameWidth * asset.frameCount ||
          image.naturalHeight !== asset.frameHeight)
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
    if (!clip.id.startsWith('rig.')) add('characters', clip);
  }
  return art;
}
