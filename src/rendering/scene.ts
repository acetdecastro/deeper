import { cavern, glow } from './cavern';
import { clips, layers, rig, type Art } from './assets';
import type { Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;
export type Feedback = 'impact' | 'upgrade' | 'sync' | 'breakthrough';

function robot(
  c: Brush,
  art: Art,
  x: number,
  y: number,
  time: number,
  still: boolean,
  digging = false,
) {
  const clip = digging && clips.has('pilot.dig') ? clips.get('pilot.dig') : clips.get('pilot.idle');
  const image = clip && art.get(clip.id);
  if (clip && image) {
    const { frameWidth: w, frameHeight: h, pivot } = clip;
    c.drawImage(image, clip.frame(time, still) * w, 0, w, h, x - pivot.x, y - pivot.y, w, h);
  } else {
    c.fillStyle = '#ffe8b4';
    c.fillRect(x - 17, y - 39, 34, 39);
    c.fillStyle = '#061934';
    c.fillRect(x - 17, y - 32, 34, 17);
    c.fillStyle = 'cyan';
    c.fillRect(x - 10, y - 28, 5, 8);
    c.fillRect(x + 5, y - 28, 5, 8);
    c.fillStyle = 'orange';
    c.fillRect(x - 21, y - 43, 42, 11);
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
  let cursor = 0;
  let labelSide = 1;
  let age = 0;
  let phase = 0;
  let sinceImpact = Infinity;
  let scenery: ReturnType<typeof cavern>;
  let bit: ReturnType<typeof makeBit>;
  return {
    resize(view: Viewport) {
      scenery = cavern(view);
      c.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
      c.imageSmoothingEnabled = false;
      bit = makeBit(c);
    },
    hasEffects: () => particles.some((p) => p.life > 0),
    feedback(kind: Feedback, reduced: boolean, ore = 0) {
      if (kind === 'impact') sinceImpact = 0;
      const count = reduced ? 0 : 9;
      for (let i = 0; i <= count; i++) {
        const p = particles[cursor++ % particles.length];
        p.label = i
          ? ''
          : kind === 'impact'
            ? '+' + ore
            : kind === 'upgrade'
              ? 'Upgraded'
              : kind === 'sync'
                ? 'Synced'
                : 'New layer';
        p.x = i ? 0 : kind === 'impact' ? 68 * labelSide : 0;
        p.y = i ? -4 : kind === 'impact' ? -38 : -204;
        p.vx = i ? (Math.random() - 0.5) * 350 : 0;
        p.vy = i ? -60 - Math.random() * 193 : reduced ? 0 : -82;
        p.life = i ? 0.31 : 0.61;
      }
      if (kind === 'impact' && !reduced) labelSide *= -1;
    },
    draw(ms: number, drones: number, reduced: boolean, cinematic: boolean) {
      const dt = ms / 1000;
      age += ms;
      sinceImpact += ms;
      const impact = !reduced && sinceImpact < 200;
      const recoil = impact ? Math.round(5 * Math.sin(sinceImpact * 0.024)) : 0;
      if (!reduced) phase += dt * (impact ? 148 : drones ? 30 + Math.min(70, drones * 3) : 3);
      const { far, near, width, top, ledge } = scenery;
      c.drawImage(far, -width + (reduced ? 0 : Math.round(Math.sin(age / 3700) * 5)), -top);
      c.drawImage(near, -width, -top);
      for (const side of [-1, 1]) {
        c.save();
        c.translate(side * ledge, -148);
        c.scale(0.66, 0.66);
        robot(c, art, 0, 0, age + side * 500 + 500, reduced);
        c.restore();
      }
      c.save();
      c.translate(0, recoil);
      if (!art.has('rig.bit')) bit(phase);
      c.translate(-rig.canvas.width / 2, -rig.canvas.height);
      for (const layer of layers) {
        if (!('id' in layer)) {
          robot(c, art, layer.x, layer.y, impact ? sinceImpact : age, reduced, impact);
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
      c.font = 'bold 22px monospace';
      c.textAlign = 'center';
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
