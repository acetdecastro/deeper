import assembly from './assembly.json';
import { clamp, ease, type Layout } from './layout';
export const base = '/assets/deeper/launch/';
export const brand = base + '06 - Branding and UI/deeper-launch-';
export type Images = Map<string, HTMLImageElement>;
export function surface(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d')!;
  context.imageSmoothingEnabled = false;
  return context;
}
export async function decode(path: string) {
  const img = new Image();
  img.src = base + path;
  await img.decode();
  return img;
}
export async function environment(portrait: boolean) {
  const family = portrait ? assembly.portrait : assembly.panorama;
  const planes = await Promise.all(family.layers.map((l) => decode(l.path)));
  const [w, h] = family.nativeSize;
  const c = surface(w, h);
  family.layers.forEach(({ origin: [x, y] }, i) => c.drawImage(planes[i], x, y));
  return c.getImageData(0, 0, w, h);
}

// Area-average the registered opaque stack once, never individual planes.
function reduce(src: ImageData, width: number, height: number) {
  const out = surface(width, height),
    image = out.createImageData(width, height);
  const dx = src.width / width,
    dy = src.height / height;
  for (let y = 0; y < height; y++) {
    const top = Math.min(src.height - 1, Math.round(y * dy)),
      bottom = Math.max(top + 1, Math.round((y + 1) * dy));
    for (let x = 0; x < width; x++) {
      const left = Math.min(src.width - 1, Math.round(x * dx)),
        right = Math.max(left + 1, Math.round((x + 1) * dx));
      let r = 0,
        g = 0,
        b = 0;
      for (let j = top; j < bottom; j++)
        for (let i = left; i < right; i++) {
          const a = (j * src.width + i) * 4;
          r += src.data[a];
          g += src.data[a + 1];
          b += src.data[a + 2];
        }
      const n = (right - left) * (bottom - top),
        k = 4 * (y * width + x);
      image.data[k] = Math.round(r / n);
      image.data[k + 1] = Math.round(g / n);
      image.data[k + 2] = Math.round(b / n);
      image.data[k + 3] = 255;
    }
  }
  out.putImageData(image, 0, 0);
  return out.canvas;
}
export function random(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
export function scenery(l: Layout, src: ImageData) {
  const {
    w,
    h,
    px,
    py,
    pw,
    ph,
    box,
    sun: [x, y, r, f],
  } = l;
  const c = surface(w, h),
    plate = reduce(src, box[0], box[1]);
  c.fillStyle = '#080c20';
  c.fillRect(0, 0, w, h);
  if (py > 0) {
    const strip = surface(Math.max(1, Math.round(pw / 10)), 1);
    strip.imageSmoothingEnabled = true;
    strip.imageSmoothingQuality = 'high';
    strip.drawImage(plate, 0, 0, box[0], (18 * box[1]) / ph, 0, 0, strip.canvas.width, 1);
    c.imageSmoothingEnabled = true;
    c.drawImage(strip.canvas, px, 0, pw, py);
    c.imageSmoothingEnabled = false;
    const ramp = c.createLinearGradient(0, py * 0.107, 0, py);
    ramp.addColorStop(0, '#060a21');
    ramp.addColorStop(1, '#060a2100');
    c.fillStyle = ramp;
    c.fillRect(0, 0, w, py);
    const rand = random(238);
    for (let j = 0; j < Math.floor((w * py) / 1400); j++) {
      const n = rand() < 0.5 ? 1 : 2;
      c.fillStyle = ['#8b96ab', '#4a6084', '#7b94c8'][Math.floor(rand() * 3)];
      c.fillRect(Math.floor(rand() * w), Math.floor(rand() * py), n, n);
    }
  }
  c.drawImage(plate, px, py, pw, ph);
  const end = py + ph;
  if (end < h) {
    c.drawImage(plate, 0, box[1] - 2, box[0], 2, px, end, pw, h - end);
    const ramp = c.createLinearGradient(0, end - h * 0.105, 0, end + h * 0.03);
    for (let i = 0; i <= 10; i++)
      ramp.addColorStop(i / 10, 'rgba(8,12,32,' + (i / 10) ** 1.8 + ')');
    c.fillStyle = ramp;
    c.fillRect(0, 0, w, h);
  }
  const mask = c.createRadialGradient(x, y, r, x, y, r + f);
  mask.addColorStop(0, 'rgba(0,0,0,.046)');
  mask.addColorStop(1, 'transparent');
  c.fillStyle = mask;
  c.fillRect(0, 0, w, h);
  return c.canvas;
}

export function shade(l: Layout) {
  const { w, h, split, x, logoX, y, ref, uiRef } = l;
  const c = surface(w, h);
  if (split) {
    for (const [cx, cy, rx, ry, a] of [
      [logoX, l.tagY / 2, w * 0.23, h * 0.34, 0.52],
      [x, y + 48, w * 0.23, h * 0.45, 0.92],
    ]) {
      c.save();
      c.translate(cx, cy);
      c.scale(rx, ry);
      const gradient = c.createRadialGradient(0, 0, 0.3, 0, 0, 1);
      gradient.addColorStop(0, 'rgba(7,10,32,' + a + ')');
      gradient.addColorStop(1, 'transparent');
      c.fillStyle = gradient;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
  } else {
    const p = uiRef.contrast;
    if (!('reach' in p)) return c.canvas;
    const title = c.createLinearGradient(0, 0, 0, (p.titleHeight * h) / ref.viewport[1]);
    title.addColorStop(0, 'rgba(7,10,32,' + p.titleAlpha + ')');
    title.addColorStop(1, '#070a2000');
    c.fillStyle = title;
    c.fillRect(0, 0, w, h);
    const start = y - (uiRef.primary[1] - ref.viewport[1] + p.reach);
    const footer = c.createLinearGradient(0, start, 0, start + p.reach - p.hold);
    footer.addColorStop(0, '#070a2000');
    footer.addColorStop(1, '#070a20');
    c.fillStyle = footer;
    for (let i = 0; i < w; i++) {
      c.globalAlpha =
        'radius' in p
          ? p.edgeAlpha + (p.footerPeak - p.edgeAlpha) * Math.exp(-(((i - w / 2) / p.radius) ** 2))
          : clamp(p.footerPeak);
      c.fillRect(i, start, 1, h);
    }
  }
  return c.canvas;
}

// Only the first few pixels of pan change the length of the fade. Once
// extended, the same translucent strip moves with the bottom of the plate.
export function panPlate(back: HTMLCanvasElement) {
  const { width: w, height: h } = back;
  const full = Math.round(0.156 * h);
  function fade(c: CanvasRenderingContext2D, bottom: number, rows: number) {
    for (let i = 1; i <= rows; i++) {
      c.globalAlpha = ease(i / rows);
      c.drawImage(back, 0, h - i, w, 1, 0, bottom - i, w, 1);
    }
    c.globalAlpha = 1;
  }
  const strip = surface(w, full);
  fade(strip, full, full);
  return (c: CanvasRenderingContext2D, pan: number) => {
    const bottom = h - pan;
    const rows = Math.min(pan, full);
    c.drawImage(back, 0, pan, w, bottom - rows, 0, 0, w, bottom - rows);
    if (rows === full) c.drawImage(strip.canvas, 0, bottom - full);
    else fade(c, bottom, rows);
  };
}
