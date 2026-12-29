import { publishProjection } from './projection';
import { Miner, ledgeNames, mirrorX } from './characterAnimations';
import type { ActivityEvent } from '../services/community';
import { cavern, glow } from './cavern';
import { clips, textures, type Art } from './assets';
import { crust } from './crust';
import { RigMotion } from './rigMotion';
import { machine, tip } from './machine';
import { camera, type Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;
export type Feedback = 'impact' | 'upgrade' | 'sync' | 'breakthrough';

const notices = {
  sync: { priority: 1, text: 'Synced' },
  upgrade: { priority: 2, text: 'Upgraded' },
  breakthrough: { priority: 3, text: 'New layer' },
};
const noticeMs = 610;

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

export function createScene(output: Brush, art: Art, isCrust = () => false, unlit = false) {
  let c = output;
  let framing: ReturnType<typeof camera>;
  let world: ReturnType<typeof crust> | undefined;
  let requested = false;
  const motion = new RigMotion();
  const particles = Array.from({ length: 64 }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    label: '',
  }));
  const offset = Math.random() * 880;
  const miners = [new Miner(offset, 0.95), new Miner((offset + 440) % 880, 1.06)];
  let names: ReturnType<typeof ledgeNames> = [];
  let view: Viewport;

  let published: typeof world | typeof scenery;
  let cursor = 0;
  let labelSide = 1;
  let age = 0;
  let notice: (typeof notices)[keyof typeof notices] | undefined;
  let noticeUntil = 0;

  let sinceImpact = Infinity;
  let scenery: ReturnType<typeof cavern> | undefined;
  let bit: ReturnType<typeof makeBit>;
  function sparks(x: number, y: number, small = false) {
    if (unlit) return;
    for (let i = 0; i < (small ? 3 : 14); i++) {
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
    const anchor = world ? framing.feet[index][0] : side * scenery!.ledge;
    const feet = world ? framing.feet[index][1] : -148 + tip.y;
    const left = anchor - mirrorX(pivot.x, w, flip);
    if (clip === miner.clip && hit && hit.x !== undefined && hit.y !== undefined) {
      sparks(left + mirrorX(hit.x, w, flip), feet + (hit.y - pivot.y), true);
    }
    c.save();
    c.translate(left + (flip ? w : 0), feet - pivot.y);
    c.scale(flip ? -1 : 1, 1);
    c.drawImage(image, clip.frame(miner.elapsed, reduced) * w, 0, w, h, 0, 0, w, h);
    c.restore();
    const name = names[index]?.displayName;
    if (name && !cinematic && view.width >= 768 && framing.cx - Math.abs(anchor) >= 32) {
      // Keep labels inside the center column even with both panels expanded.
      const half = view.visible / (2 * (world ? framing.scale * view.density : view.scale));
      if (half < 166) return;
      const labelX = side * Math.min(Math.abs(anchor), Math.floor(half) - 35);
      c.font = '13px "Jersey 25", Arial';
      c.textAlign = 'center';
      c.fillStyle = '#0a102ae8';
      c.fillRect(labelX - 32, feet + 4, 64, 14);
      c.fillStyle = '#ffdd76';
      c.fillText(name, labelX, feet + 15, 60);
    }
  }
  function prepare() {
    if (!isCrust()) {
      world = undefined;
      requested = false;
    } else if (!world) {
      if (!requested) {
        for (const p of framing.placements)
          if (!unlit || !textures[p.asset].effects) art.environment(p.asset);
        requested = true;
      }
      if (
        framing.placements.every((p) => art.has(p.asset) || (unlit && textures[p.asset].effects))
      ) {
        world = crust(framing, view, art, unlit);
        bit = makeBit(world.stage);
        scenery = undefined;
      }
    }
    if (!world && !scenery) {
      scenery = cavern(view);
    }
  }
  return {
    prepare,
    activity(recent: ActivityEvent[]) {
      names = ledgeNames(names, recent);
    },
    resize(next: Viewport) {
      view = next;
      world = undefined;
      scenery = undefined;
      requested = false;
      framing = camera(view.width, view.height);

      art.miners(32);
      output.imageSmoothingEnabled = false;
      bit = makeBit(output);
      prepare();
    },
    hasEffects: () => !!notice || particles.some((p) => p.life > 0),
    feedback(kind: Feedback, reduced: boolean, ore = 0) {
      if (kind !== 'impact') {
        if (kind !== 'sync') motion.pilot.celebrate();
        // A duplicate cannot restart the animation or extend its lifetime.
        const next = notices[kind];
        if (!notice || next.priority > notice.priority) {
          notice = next;
          noticeUntil = age + noticeMs;
        }
        return;
      }

      if (!reduced) motion.accept();
      const p = particles[cursor++ % particles.length];
      p.label = '+' + ore;
      p.x = 110 * labelSide;
      p.y = 65;
      p.vx = 0;
      p.vy = reduced ? 0 : -82;
      p.life = 0.61;
      if (!reduced) labelSide *= -1;
    },
    draw(ms: number, drones: number, reduced: boolean, cinematic: boolean) {
      const dt = ms / 1000;
      age += ms;
      sinceImpact += ms;
      const contact = motion.advance(ms, drones > 0, reduced);
      if (reduced) sinceImpact = Infinity;
      if (contact === 'passive') sparks(0, 110, true);
      if (contact === 'manual') {
        sinceImpact = 0;
        sparks(0, 110);
      }
      const impact = !reduced && !unlit && sinceImpact < 220;
      if (unlit) motion.glow = 0;
      c = world?.stage ?? output;
      if (world) world.behind(age, reduced);
      else {
        const { far, near, width, top } = scenery!;
        c.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
        c.drawImage(far, -width + (reduced ? 0 : Math.round(Math.sin(age / 3700) * 5)), -top);
        c.drawImage(near, -width, -top);

        c.translate(0, -tip.y);
      }
      // Report only a newly installed surface, including procedural fallbacks.
      if (published !== (world ?? scenery) && output.canvas) {
        published = world ?? scenery;
        publishProjection(output.canvas, {
          view,
          registration: world ? framing : undefined,
          ledge: scenery?.ledge,
        });
      }
      drawMiner(0, ms, reduced, cinematic);
      drawMiner(1, ms, reduced, cinematic);
      const assembled = machine(c, art, motion.pilot, motion);
      if (!assembled) {
        c.save();
        c.translate(0, tip.y);
        bit(motion.bit * 2);
        c.restore();
      }
      if (world) world.front(age, reduced, impact);
      else if (!unlit) glow(c, 0, tip.y, impact ? 51 : 24, '#ffca23ec');
      c.lineWidth = 4;
      c.strokeStyle = '#0a0b20';
      c.textAlign = 'center';
      if (age >= noticeUntil) notice = undefined;
      if (notice && !cinematic) {
        // Keep the entire label left of the cockpit, above the miners.
        const rise = reduced ? 0 : 16 * (1 - (noticeUntil - age) / noticeMs);
        const y = Math.round(-116 - rise);
        // The native 26px height keeps the vertical slices intact.
        const frame = art.get('toast');
        if (frame) {
          c.drawImage(frame, 0, 0, 13, 26, -157, y - 18, 13, 26);
          c.drawImage(frame, 13, 0, 8, 26, -144, y - 18, 78, 26);
          c.drawImage(frame, 21, 0, 13, 26, -66, y - 18, 13, 26);
        }
        c.font = '19px "Jersey 25", monospace';
        c.fillStyle = '#ffdf50';
        c.strokeText(notice.text, -105, y, 94);
        c.fillText(notice.text, -105, y, 94);
      }
      c.font = '28px "Jersey 10", monospace';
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
      world?.present(output, impact && sinceImpact < 45 ? 1 : 0);
      return (world !== undefined || !isCrust()) && assembled;
    },
  };
}
