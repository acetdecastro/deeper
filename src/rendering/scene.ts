import { Pilot, Miner, ledgeNames, mirrorX } from './characterAnimations';
import type { ActivityEvent } from '../services/community';
import { cavern, glow } from './cavern';
import { clips, layers, rig, type Art } from './assets';
import type { Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;
export type Feedback = 'impact' | 'upgrade' | 'sync' | 'breakthrough';

const notices = {
  sync: { priority: 1, text: 'Synced' },
  upgrade: { priority: 2, text: 'Upgraded' },
  breakthrough: { priority: 3, text: 'New layer' },
};
const noticeMs = 610;

function drawPilot(
  c: Brush,
  art: Art,
  pilot: Pilot,
  x: number,
  y: number,
  reduced: boolean,
  view: Viewport,
  recoil: number,
) {
  const clip = art.has(pilot.clip.id) ? pilot.clip : clips.get('pilot.idle')!;
  const image = art.get(clip.id);
  if (!image) return;
  const { frameWidth: w, frameHeight: h, pivot } = clip;
  const frame = clip.frame(pilot.elapsed, reduced);
  // Snap the destination rectangle while keeping the pilot on the rig's scale.
  const left = x - pivot.x,
    top = y - pivot.y;
  const { scale } = view;
  c.save();
  c.resetTransform();
  c.drawImage(
    image,
    frame * w,
    0,
    w,
    h,
    Math.round(view.x + (left - rig.canvas.width / 2) * scale),
    Math.round(view.y + (top - rig.canvas.height + recoil) * scale),
    Math.round(w * scale),
    Math.round(h * scale),
  );
  c.restore();
  const hands = clip.attachments?.[frame];
  if (hands && clip.id !== 'pilot.celebrate') {
    c.fillStyle = '#221a32';
    const { leftHand, rightHand } = hands;
    if (leftHand) c.fillRect(left + leftHand[0] - 2, top + leftHand[1], 4, 3);
    if (rightHand) c.fillRect(left + rightHand[0] - 2, top + rightHand[1], 4, 3);
  }
}

function makeBit(c: Brush) {
  const steel = c.createLinearGradient(-42, 0, 42, 0);
  ['#312441', '#706081', '#fff7dc', '#c2b9cc', '#685e80', '#362747'].forEach((color, i) =>
    steel.addColorStop(i / 5, color),
  );
  return (phase: number) => {
    c.save();
    c.beginPath();
    c.moveTo(-45, -120);
    c.lineTo(45, -120);
    c.lineTo(0, 0);
    c.closePath();
    c.fillStyle = steel;
    c.fill();
    c.strokeStyle = '#1b1226';
    c.lineWidth = 5;
    c.stroke();
    c.clip();
    for (let y = -142 + (phase % 24); y < 22; y += 24) {
      c.beginPath();
      c.moveTo(-46, y + 15);
      c.lineTo(46, y - 15);
      for (const [width, color] of bands) {
        c.lineWidth = width;
        c.strokeStyle = color;
        c.stroke();
      }
    }
    c.restore();
  };
}
const bands = [
  [12, '#382640'],
  [7, '#8e7c8e'],
  [3, '#fff1da'],
] as const;

export function createScene(c: Brush, art: Art) {
  const particles = Array.from({ length: 64 }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    label: '',
  }));
  const pilot = new Pilot();
  const offset = Math.random() * 880;
  const miners = [new Miner(offset, 0.95), new Miner((offset + 440) % 880, 1.06)];
  let names: ReturnType<typeof ledgeNames> = [];
  let view: Viewport;
  let zoom = 1;
  let cursor = 0;
  let labelSide = 1;
  let age = 0;
  let notice: (typeof notices)[keyof typeof notices] | undefined;
  let noticeUntil = 0;
  let phase = 0;
  let sinceImpact = Infinity;
  let scenery: ReturnType<typeof cavern>;
  let bit: ReturnType<typeof makeBit>;
  function sparks(x: number, y: number, small = false) {
    for (let i = 0; i < (small ? 3 : 9); i++) {
      const p = particles[cursor++ % particles.length];
      p.label = '';
      p.x = x;
      p.y = y;
      p.vx = (Math.random() - 0.5) * (small ? 80 : 350);
      p.vy = small ? -42 - Math.random() * 38 : -60 - Math.random() * 193;
      p.life = small ? 0.16 : 0.31;
    }
  }
  function drawMiner(index: number, ms: number, reduced: boolean, cinematic: boolean) {
    const miner = miners[index];
    const flip = index === 0;
    const side = flip ? -1 : 1;
    const hit = reduced ? undefined : miner.advance(ms);
    const clip = art.has(miner.clip.id)
      ? miner.clip
      : clips.get('miner.idle.' + miner.clip.id.split('.').pop())!;
    const image = art.get(clip.id);
    if (!image) return;
    const { frameWidth: w, frameHeight: h, pivot } = clip;
    const anchor = Math.round(side * scenery.ledge * view.scale);
    const feet = Math.round(-148 * view.scale);
    const left = anchor - mirrorX(pivot.x, w, flip) * zoom;
    if (clip === miner.clip && hit && hit.x !== undefined && hit.y !== undefined) {
      sparks(
        (left + mirrorX(hit.x, w, flip) * zoom) / view.scale,
        (feet + (hit.y - pivot.y) * zoom) / view.scale,
        true,
      );
    }
    c.save();
    c.setTransform(
      flip ? -zoom : zoom,
      0,
      0,
      zoom,
      view.x + left + (flip ? w * zoom : 0),
      view.y + feet - pivot.y * zoom,
    );
    c.drawImage(image, clip.frame(miner.elapsed, reduced) * w, 0, w, h, 0, 0, w, h);
    const name = names[index]?.displayName;
    if (name && !cinematic && view.labels) {
      const margin = 100 * view.scale;
      const space = view.visible / 2 - margin;
      c.setTransform(1, 0, 0, 1, view.x + side * Math.round(margin + space / 2), view.y + feet);
      c.font = 'bold ' + Math.round(12 * view.density) + 'px Arial';
      c.textAlign = 'center';
      c.fillStyle = '#0a102ae8';
      const width = Math.floor(space - 8);
      c.fillRect(-width / 2, 6 * view.density, width, 22 * view.density);
      c.fillStyle = '#ffdd76';
      c.fillText(name, 0, 21 * view.density, width - 6);
    }
    c.restore();
  }
  return {
    activity(recent: ActivityEvent[]) {
      names = ledgeNames(names, recent);
    },
    resize(next: Viewport) {
      view = next;
      scenery = cavern(view);
      const target = Math.min(40 * view.scale, (scenery.ledge - 97) * view.scale);
      const small = Math.max(1, Math.floor(target / 32));
      const large = Math.floor(target / 48);
      const size = large * 48 >= small * 32 ? 48 : 32;
      zoom = size === 32 ? small : large;
      art.miners(size);
      for (const miner of miners) miner.resize(size);
      c.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
      c.imageSmoothingEnabled = false;
      bit = makeBit(c);
    },
    hasEffects: () => !!notice || particles.some((p) => p.life > 0),
    feedback(kind: Feedback, reduced: boolean, ore = 0) {
      if (kind !== 'impact') {
        if (kind !== 'sync') pilot.celebrate();
        // A duplicate cannot restart the animation or extend its lifetime.
        const next = notices[kind];
        if (!notice || next.priority > notice.priority) {
          notice = next;
          noticeUntil = age + noticeMs;
        }
        return;
      }

      pilot.accept();
      const p = particles[cursor++ % particles.length];
      p.label = '+' + ore;
      p.x = 68 * labelSide;
      p.y = -38;
      p.vx = 0;
      p.vy = reduced ? 0 : -82;
      p.life = 0.61;
      if (!reduced) labelSide *= -1;
    },
    draw(ms: number, drones: number, reduced: boolean, cinematic: boolean) {
      const dt = ms / 1000;
      age += ms;
      sinceImpact += ms;
      if (pilot.advance(ms) && !reduced) {
        sinceImpact = 0;
        sparks(0, -4);
      }
      const impact = !reduced && sinceImpact < 200;
      const recoil = impact ? Math.round(5 * Math.sin(sinceImpact * 0.024)) : 0;
      if (!reduced) phase += dt * (impact ? 148 : drones ? 30 + Math.min(70, drones * 3) : 3);
      const { far, near, width, top } = scenery;
      c.drawImage(far, -width + (reduced ? 0 : Math.round(Math.sin(age / 3700) * 5)), -top);
      c.drawImage(near, -width, -top);
      drawMiner(0, ms, reduced, cinematic);
      drawMiner(1, ms, reduced, cinematic);
      c.save();
      c.translate(0, recoil);
      if (!art.has('rig.bit')) bit(phase);
      c.translate(-rig.canvas.width / 2, -rig.canvas.height);
      for (const layer of layers) {
        if (!('id' in layer)) {
          drawPilot(c, art, pilot, layer.x, layer.y, reduced, view, recoil);
          continue;
        }
        const image = art.get(layer.id);
        const strip = clips.get(layer.id);
        if (image && strip) {
          const { frameWidth: w, frameHeight: h, pivot } = strip;
          const time = layer.id === 'rig.bit' ? phase * 20 : age;
          c.drawImage(
            image,
            strip.frame(time, reduced) * w,
            0,
            w,
            h,
            layer.x - pivot.x,
            layer.y - pivot.y,
            w,
            h,
          );
        } else if (image) c.drawImage(image, layer.x, layer.y);
        else if (layer.id === 'rig.chassis.rear') {
          c.fillStyle = '#f9a812';
          c.fillRect(28, 25, 136, 116);
          c.fillStyle = '#14213b';
          c.fillRect(56, 30, 80, 62);
        }
      }
      c.restore();
      glow(c, 0, 0, impact ? 51 : 24, '#ffca23ec');
      c.lineWidth = 4;
      c.strokeStyle = '#0a0b20';
      c.textAlign = 'center';
      if (age >= noticeUntil) notice = undefined;
      if (notice && !cinematic) {
        // Keep the entire label left of the cockpit, above the miners.
        const rise = reduced ? 0 : 16 * (1 - (noticeUntil - age) / noticeMs);
        const y = Math.round(-221 - rise);
        c.font = 'bold 17px monospace';
        c.fillStyle = '#ffdf50';
        c.strokeText(notice.text, -105, y, 94);
        c.fillText(notice.text, -105, y, 94);
      }
      c.font = 'bold 22px monospace';
      for (const p of particles) {
        p.life -= dt;
        if (p.life <= 0) continue;
        p.x += dt * p.vx;
        p.y += dt * p.vy;
        c.fillStyle = '#ffdf50';
        if (p.label) {
          if (cinematic) continue;
          c.strokeText(p.label, p.x, p.y);
          c.fillText(p.label, p.x, p.y);
        } else if (!reduced) {
          p.vy += dt * 530;
          c.fillRect(Math.round(p.x), Math.round(p.y), 3, 3);
        }
      }
    },
  };
}
