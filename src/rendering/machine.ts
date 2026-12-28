import { clips, layers, type Art } from './assets';
import type { RigMotion } from './rigMotion';

export const origin = { x: -96, y: -136.5 };
export const tip = { x: 0, y: 115 };
type Lamps = Record<string, 'lit' | 'dim' | 'unlit'>;
const lit: Lamps = { roof: 'lit', left: 'lit', right: 'lit' };
const pilots = [...clips.keys()].filter((id) => id.startsWith('pilot.'));
const required = layers.flatMap((layer) => ('id' in layer && !layer.glow ? [layer.id] : []));

export type Pose = Pick<RigMotion, 'dy' | 'bit' | 'track' | 'hydraulic' | 'glow'>;

export function machine(
  c: CanvasRenderingContext2D,
  art: Art,
  pilot: RigMotion['pilot'] | null,
  pose: Pose,
  lamps: Lamps = lit,
) {
  for (const id of required) if (!art.has(id)) return fallback(c, art);
  if (pilot) for (const id of pilots) if (!art.has(id)) return fallback(c, art);

  c.save();
  c.translate(origin.x, origin.y);
  for (const layer of layers) {
    if (!('id' in layer)) {
      if (!pilot) continue;
      const clip = pilot.clip;
      c.drawImage(
        art.get(clip.id)!,
        clip.frame(pilot.elapsed) * 64,
        0,
        64,
        64,
        layer.x - clip.pivot.x,
        layer.y - clip.pivot.y + pose.dy / 2,
        64,
        64,
      );
      continue;
    }
    const { id, x, y, w, h, group, lamp } = layer;
    let image = art.get(id);
    if (layer.glow) {
      if (!image || !pose.glow || lamps[lamp!] !== 'lit') continue;
      // All additive overlays are last in the assembly. restore() closes the pass.
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = pose.glow;
    } else if (lamp && lamps[lamp] !== 'lit') {
      image = art.get(id + '.' + lamps[lamp]) ?? image;
    }
    let frame = 0;
    if (group === 'ROTATING') frame = pose.bit;
    if (group === 'GROUNDED' && layer.frames > 1) frame = pose.track;
    if (group === 'ARTICULATED') frame = pose.hydraulic;
    const dy = group === 'RECOILING' ? pose.dy : 0;
    c.drawImage(image!, frame * w, 0, w, h, x / 2, (y + dy) / 2, w / 2, h / 2);
  }
  c.restore();
  return true;
}

function fallback(c: CanvasRenderingContext2D, art: Art) {
  const image = art.get('rig.piloted');
  if (!image) return false;
  c.drawImage(image, origin.x, origin.y, 192, 256);
  return true;
}
