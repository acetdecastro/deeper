import { clips, type Art } from '../rendering/assets';
import { Pilot } from '../rendering/characterAnimations';
import { machine, origin } from '../rendering/machine';
import { layers } from './assembly.json';
import { clamp, ease, pose, type Layout } from './layout';
import { surface, random, type Images } from './scenery';

type Brush = CanvasRenderingContext2D;
const round = Math.round,
  tau = 2 * Math.PI;
function stamp(
  c: Brush,
  img: HTMLImageElement | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  alpha = 1,
  mirror = false,
) {
  if (!img) return;
  c.save();
  c.globalAlpha = alpha;
  c.translate(round(x) + (mirror ? w : 0), round(y));
  if (mirror) c.scale(-1, 1);
  c.drawImage(img, 0, 0, w, h);
  c.restore();
}

// Sample exact half-way rows toward the following source row, as in the
// reference inverse affine. The tile origin and all motion stay integral.
export function project(c: Brush, stage: HTMLCanvasElement, cx: number, top: number, u: number) {
  c.save();
  c.translate(cx, top);
  c.scale(u, u);
  c.drawImage(stage, -256, -0.001 / u);
  c.restore();
}
export function carriage() {
  const tile = surface(512, 640),
    pilot = new Pilot();
  return (
    c: Brush,
    l: Layout,
    art: Art,
    images: Images,
    ambient: number,
    t: number,
    diagnostic = false,
  ) => {
    const { deck, u, cx, h, width } = l,
      p = pose(t, h, deck, width);
    tile.clearRect(0, 0, 512, 640);
    function steel(front: boolean) {
      for (const part of layers)
        if (images.has(part.id) && part.z > 100 === front && (!diagnostic || part.diagnostic)) {
          tile.drawImage(images.get(part.id)!, part.xy[0], part.xy[1]);
        }
    }
    steel(false);
    const blink = [3600, 8830, 14060].find(
      (ms) => ambient % 15690 >= ms && ambient % 15690 < ms + 170,
    );
    pilot.clip = clips.get(t >= 0 ? 'pilot.dig' : blink ? 'pilot.blink' : 'pilot.idle')!;
    pilot.elapsed = t >= 0 ? t % pilot.clip.length : blink ? (ambient % 15690) - blink : ambient;
    tile.save();
    tile.setTransform(2, 0, 0, 2, 64 - origin.x * 2, -origin.y * 2);
    if (diagnostic) p.glow = 0;
    const modular = machine(
      tile,
      art,
      pilot,
      p,
      diagnostic ? { left: 'unlit', right: 'unlit', roof: 'unlit' } : undefined,
    );
    tile.restore();
    if (!modular && !art.has('rig.piloted')) return;
    steel(true);
    if (p.rails > 0) {
      const rw = round(40 * u),
        rh = round(104 * u),
        sw = round(65 * u),
        sh = round(76 * u);
      for (const sign of [-1, 1]) {
        const x = cx + sign * round(229 * u);
        for (let y = deck - p.pan; y < h; y += rh)
          stamp(c, images.get('shaft-rail'), x - Math.floor(rw / 2), y, rw, rh, p.rails, sign < 0);
        stamp(
          c,
          images.get('lift-slider'),
          x - sign * round(39 * u) - (sign < 0 ? sw : 0),
          deck + p.drop - round(22 * u),
          sw,
          sh,
          p.rails,
          sign < 0,
        );
      }
    }
    // Keep the central sample at x=256 through fractional zoom.
    project(c, tile.canvas, cx, deck - round(393 * u) + p.drop, u);
    const grit = images.get('grit');
    if (grit && !diagnostic && t >= 184 && t < 372) {
      for (let j = 0; j < 13; j++) {
        const q = (t - 184 - ((31 * j) % 77)) / 111;
        if (q < 0 || q >= 1) continue;
        const n = round((4 + (j % 4)) * u);
        c.globalAlpha = 1 - q * q;
        c.drawImage(
          grit,
          (j % 4) * 5,
          0,
          5,
          5,
          round(cx + (j % 2 ? -1 : 1) * (60 + q * (18 + j * 3)) * u),
          round(deck - p.pan + q * (q - 1) * (83 + 5 * j) * u),
          n,
          n,
        );
      }
      c.globalAlpha = 1;
    }
  };
}
export function crew(c: Brush, l: Layout, art: Art, images: Images, t: number) {
  for (const m of l.ref.minerFeet) {
    const clip = clips.get(m.clip)!,
      img = art.get(m.clip);
    if (!img) continue;
    const ratio = l.width / l.ref.rigRect[2];
    const [x, y] = m.ledge
      ? l.point([m.x, m.y])
      : [l.cx + round((m.x - l.ref.axis) * ratio), l.deck];
    const size = round(m.size * (m.ledge ? l.factor : ratio));
    const frame = clip.frame(
      (t * m.rate + clip.frameDurationMs.slice(0, m.phaseFrame).reduce((a, b) => a + b, 0)) %
        clip.length,
    );
    const w = round((size * 84) / 48),
      h = round((size * 72) / 48);
    if (m.ledge) {
      c.fillStyle = '#120f23';
      c.fillRect(x - round(size * 0.48), y, size, Math.max(2, round(size / 9)));
      c.fillStyle = '#efab68';
      c.fillRect(x - round(size * 0.48), y, size, 1);
    } else {
      c.fillStyle = '#10091ca0';
      c.beginPath();
      c.ellipse(x, y, size / 2 + 2, 3, 0, 0, tau);
      c.fill();
      if (!m.mirror)
        stamp(
          c,
          images.get('optical-level'),
          x - round((62 * size) / 78),
          y - round((56 * size) / 78),
          round((46 * size) / 78),
          round((56 * size) / 78),
        );
    }
    c.save();
    c.translate(x, y);
    if (m.mirror) c.scale(-1, 1);
    c.drawImage(img, frame * 84, 0, 84, 72, -round((51 * w) / 84), -round((63 * h) / 72), w, h);
    c.restore();
  }
}
export function atmosphere(
  c: Brush,
  l: Layout,
  art: Art,
  images: Images,
  t: number,
  still: boolean,
) {
  const { ref, point, factor, width, u, cx, deck, w, h } = l;
  const { path, pivot, size, idleIndex } = ref.wire;
  const a = ease(((t % 26000) - 1450) / 8450) - ease(((t % 26000) - 13900) / 8450);
  const index = idleIndex + (1 - idleIndex) * a,
    j = Math.floor(index);
  const [x, y] = point(path[j].map((v, k) => v + (path[j + 1][k] - v) * (index - j) - pivot[k]));
  stamp(c, images.get('cable-car'), x, y, round(size[0] * factor), round(size[1] * factor));
  const liftX = cx + round(((ref.cage[0] - ref.axis) * width) / ref.rigRect[2]);
  const liftY =
    deck +
    round(
      ((ref.cage[1] - ref.deck) * width) / ref.rigRect[2] +
        width * 0.16 * (ease(((t % 14000) - 1900) / 4550) - ease(((t % 14000) - 8050) / 4550)),
    );
  const lw = round(25 * u);
  c.fillStyle = '#18152e';
  c.fillRect(
    liftX,
    deck + round(width * 0.1),
    Math.max(1, round(lw / 12)),
    liftY - deck - round(width * 0.1),
  );
  stamp(c, art.get('lift'), liftX - Math.floor(lw / 2), liftY - 1, lw, round((lw * 35) / 21));
  if (still) return;
  function glow(id: string, xy: number[], n: number, opacity: number) {
    const [x, y] = point(xy);
    stamp(c, images.get(id), x - n / 2, y - n / 2, n, n, opacity);
  }
  ref.lights.lanterns.forEach((p, i) =>
    glow(
      'warm-pool',
      p,
      round(52 * u),
      (0.18 + 0.085 * Math.sin((tau * t) / 2450 + i * 1.46)) * clamp(t / 650),
    ),
  );
  ref.lights.beacons.forEach((p, i) =>
    glow(
      'red-beacon',
      p,
      round(27 * u),
      0.78 * clamp(1 - Math.abs(((t + 432 * i) % 3200) - 1650) / 440),
    ),
  );
  for (let i = 0; i < 3; i++)
    stamp(
      c,
      images.get('mist'),
      w * (((t / 24500 + i / 3) % 1) * 1.4 - 0.2) - 112 * u,
      deck - (0.24 + 0.052 * i) * width - 16 * u,
      round(225 * u),
      round(32 * u),
      0.6 * clamp(t / 1500),
    );
  const rand = random(389);
  for (let i = 0; i < (l.portrait ? 17 : 32); i++) {
    const phase = (t / 7150 + i * 0.618) % 1;
    c.globalAlpha = 0.61 * Math.sin(Math.PI * phase) ** 2;
    c.fillStyle = '#beffee';
    c.fillRect(
      round(rand() * w + 9 * u * Math.sin(phase * tau)),
      round(deck + 19 + rand() * (h - deck - 19) + 42 * u * (phase - 0.5)),
      2,
      2,
    );
  }
  const flecks = random(53);
  c.globalAlpha = 0.84;
  c.fillStyle = '#fff3b2';
  for (let i = 0; i < (l.portrait ? 38 : 85); i++) {
    const q = (tau * t) / 7600 + 2.4 * i;
    c.fillRect(
      round(w * flecks() + 6 * u * Math.sin(q)),
      round(deck - width * 0.43 * flecks() + 4 * u * Math.cos(q)),
      1,
      1,
    );
  }
  const glint = images.get('glint');
  if (glint)
    for (const sky of [false, true]) {
      const cloud = sky ? stars : ref.lights.crystals;
      cloud.forEach((p, i) => {
        const period = 1570 * cloud.length,
          ms = (t + period - (sky ? 1350 : 900) - i * 1570) % period;
        if (ms < 0 || ms >= 540) return;
        const [x, y] = sky ? [p[0] * w, p[1] * h] : point(p),
          n = round(u * (sky ? 14 : 20));
        c.globalAlpha = (sky ? 0.62 : 0.93) * Math.sin((Math.PI * ms) / 540) ** 0.55;
        c.drawImage(
          glint,
          Math.floor(ms / 135) * 11,
          0,
          11,
          11,
          round(x - n / 2),
          round(y - n / 2),
          n,
          n,
        );
      });
    }
  c.globalAlpha = 1;
}
const stars = [
  [0.102, 0.106],
  [0.86, 0.059],
  [0.229, 0.041],
  [0.906, 0.177],
  [0.071, 0.198],
  [0.756, 0.025],
];
export function extension(c: Brush, l: Layout, art: Art, pan: number) {
  const { w, h, cx, portrait } = l,
    z = Math.max(w / 956, h / 555);
  function put(id: string, x: number, y: number) {
    const image = art.get(id);
    if (image)
      stamp(
        c,
        image,
        cx + x * z,
        h * (y - 0.045 * pan),
        round(image.width * z),
        round(image.height * z),
      );
  }
  c.fillStyle = '#0a122f';
  c.fillRect(0, 0, w, h);
  put('far-cavern', -480, 0);
  put('industrial-far', -385, 0.38);
  if (portrait) {
    put('buttress-left', -cx / z - 55, 0.57);
    put('buttress-right', cx / z - 49, 0.63);
    put('ledge-left', -cx / z - 83, 0.772);
    put('ledge-right', cx / z - 64, 0.828);
  } else {
    put('wall-left', -cx / z - 57, 0.37);
    put('wall-right', cx / z - 173, 0.4);
  }
  put('foreground', -480, 0.82);
}
