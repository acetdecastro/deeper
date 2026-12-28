import { clips, layers, type Art } from './assets';
import type { Pilot } from './characterAnimations';

export const origin = { x: -96, y: -136.5 };
export const tip = { x: 0, y: 115 };

// Keep fractional progress across impacts. Coast to the next resting cell.
export class Auger {
  private phase = 0;
  advance(ms: number, sinceImpact: number, passive: boolean, reduced: boolean) {
    if (reduced) return 0;
    const boost = Math.min(1, Math.max(0, (440 - sinceImpact) / 220));
    const base = passive ? 6 : 10;
    const fps = base + (16 - base) * boost;
    if (passive || boost || this.phase) {
      this.phase += (ms * fps) / 1000;
      if (this.phase >= 12) this.phase = passive || boost ? this.phase % 12 : 0;
    }
    return Math.floor(this.phase);
  }
}

export function machine(
  c: CanvasRenderingContext2D,
  art: Art,
  pilot: Pilot,
  frame: number,
  reduced: boolean,
  recoil: number,
) {
  c.save();
  c.translate(origin.x, origin.y);
  for (const layer of layers) {
    if (!('id' in layer)) {
      const clip = art.has(pilot.clip.id) ? pilot.clip : clips.get('pilot.idle')!;
      const image = art.get(clip.id);
      if (image)
        c.drawImage(
          image,
          clip.frame(pilot.elapsed, reduced) * 64,
          0,
          64,
          64,
          layer.x - clip.pivot.x,
          layer.y - clip.pivot.y + recoil,
          64,
          64,
        );
      continue;
    }
    const image = art.get(layer.id);
    if (!image) continue;
    const { x, y, w, h } = layer;
    c.drawImage(
      image,
      layer.id === 'rig.bit' ? frame * w : 0,
      0,
      w,
      h,
      x / 2,
      y / 2 + (layer.recoil ? recoil : 0),
      w / 2,
      h / 2,
    );
  }
  c.restore();
}
