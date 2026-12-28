import type { Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;

function polygon(c: Brush, color: string, ...points: number[]) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fill();
}

export function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function crystals(c: Brush, x: number, y: number, size: number) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  glow(c, 0, -10, 32, '#00ffff70');
  for (const angle of [-0.7, 0.63, 0]) {
    c.save();
    c.rotate(angle);
    if (angle) c.scale(0.66, 0.66);
    polygon(c, '#06c8db', -5, 0, -5, -22, 0, -30, 5, -22, 5, 0);
    polygon(c, '#0084ad', 0, 0, 0, -18, 5, -22, 5, 0);
    polygon(c, '#94ffff', -5, -22, 0, -30, 5, -22, 0, -18);
    polygon(c, 'white', -5, -22, 0, -30, -3, -21, -3, -7);
    c.restore();
  }
  c.restore();
}

// Rasterize the expensive scenery only on resize, with stable geology across frames.
export function cavern(view: Viewport) {
  const { w, h, scale } = view;
  const span = Math.min(view.visible / scale / 2, 234);
  const ledge = Math.round(span * 0.82);
  const edge = ledge - Math.ceil(Math.max(31,24/scale));
  let seed = 7;
  function random(n: number) {
    seed = (seed * 16807) % 2147483647;
    return Math.floor((seed / 2147483647) * n);
  }
  const width = Math.ceil(w / scale / 2) + 8;
  const height = Math.ceil(h / scale) + 8;
  function plane() {
    const bitmap = document.createElement('canvas');
    bitmap.width = width * 2;
    bitmap.height = height;
    const ctx = bitmap.getContext('2d')!;
    ctx.translate(width, Math.round(view.y / scale));
    return ctx;
  }
  const far = plane();
  far.fillStyle = '#0a122f';
  far.fillRect(-width, -height, width * 2, height * 2);
  glow(far, 0, -112, 264, '#167eaa');
  glow(far, 0, -99, 154, '#6bf8f7');
  for (let i = 0; i < width; i++) {
    const x = random(width * 2) - width;
    far.fillStyle = '#05173c38';
    far.fillRect(x, -height, 4 + random(14), height - 100 - random(180));
    far.fillRect(x, 60, 5 + random(12), -random(210));
  }
  for (let i = 0; i < width / 35; i++) {
    const x = random(width * 2) - width;
    const y = -60 - random(175);
    far.fillStyle = '#07234599';
    far.fillRect(x, y, 7, 300);
    far.fillRect(x - 24, y, 71, 5);
    for (let j = -21; j < 45; j += 9) {
      far.fillRect(x + j, y - 7, 2, 8);
      if (random(3) === 1) {
        far.fillStyle = '#ffdf83';
        far.fillRect(x + j, y - 6, 2, 3);
        far.fillStyle = '#07234599';
      }
    }
    polygon(far, '#07234599', x + 6, y + 24, x + 30, y + 5, x + 24, y + 5, x + 6, y + 17);
  }
  const near = plane();
  function rock(x: number, y: number, r: number) {
    const edge = random(2) ? '#62578a' : '#443f76';
    polygon(
      near,
      '#141531',
      x - r,
      y,
      x - r * 0.5,
      y - r * 0.6,
      x + r * 0.4,
      y - r * 0.7,
      x + r,
      y,
      x + r * 0.6,
      y + r,
      x - r * 0.7,
      y + r,
    );
    polygon(
      near,
      edge,
      x - r,
      y,
      x - r * 0.5,
      y - r * 0.6,
      x + r * 0.4,
      y - r * 0.7,
      x + r,
      y,
      x,
      y - r * 0.16,
    );
    polygon(
      near,
      '#2d2859',
      x - r,
      y,
      x,
      y - r * 0.16,
      x + r * 0.4,
      y + r * 0.7,
      x - r * 0.5,
      y + r * 0.2,
    );
    polygon(
      near,
      '#9084ad',
      x - r,
      y,
      x - r * 0.5,
      y - r * 0.6,
      x,
      y - r * 0.6,
      x - r * 0.4,
      y - r * 0.46,
    );
  }
  for (const side of [-1, 1]) {
    near.save();
    near.scale(side, 1);
    near.fillStyle = '#10122d';
    near.fillRect(span - 8, -height, width, height + 100);
    for (let x = span + 10; x < width + 35; x += 32) {
      for (let y = -height; y < 80; y += 30) rock(x + random(19), y, 30 + random(22));
      crystals(near, x, -random(270), 0.5 + random(9) / 10);
    }
    for (let x = 70; x < span + 30; x += 12) {
      polygon(
        near,
        '#101838',
        x,
        -height,
        x + 30,
        -height,
        x + 9,
        -300 + random(36) + (x - 70) * 0.3,
      );
    }
    const lamp = ledge - 16;
    near.fillStyle = '#271b34';
    near.fillRect(lamp - 10, -252, 120, 10);
    polygon(
      near,
      '#623645',
      lamp + 5,
      -242,
      lamp + 80,
      -242,
      lamp + 80,
      -193,
      lamp + 67,
      -193,
      lamp + 67,
      -238,
    );
    near.fillStyle = '#be775a';
    near.fillRect(lamp - 9, -252, 120, 3);
    near.fillRect(lamp - 5, -266, 120, 2);
    for (let x = lamp - 4; x < span + 16; x += 17) near.fillRect(x, -268, 3, 16);
    near.fillStyle = '#1e162c';
    near.fillRect(lamp, -246, 2, 21);
    near.fillRect(lamp - 8, -226, 18, 23);
    near.fillStyle = '#ffad00';
    near.fillRect(lamp - 6, -222, 14, 15);
    near.fillStyle = '#fffee2';
    near.fillRect(lamp - 3, -220, 8, 11);
    glow(near, lamp, -215, 38, '#ffae0077');
    polygon(
      near,
      '#11142e',
      edge,
      -147,
      width,
      -147,
      width,
      height,
      0,
      height,
      0,
      0,
      ledge - 9,
      -102,
    );
    for (let x = edge + 16; x < width; x += 17) rock(x, -134, 18);
    near.fillStyle = '#85719d';
    near.fillRect(edge, -148, width, 3);
    for (let x = 0; x < width + 25; x += 11) {
      const y = -Math.min(x, span) * 0.49;
      if (x === 110 || x === 154 || (x % 110 === 0 && x > 190))
        crystals(near, x, y - 6, random(8) / 10 + 0.61);
      for (let i = 0; i < 4; i++)
        rock(x + random(10), y + random(12) + i * 19, 10 + random(10) + i * 6);
    }
    near.restore();
  }
  glow(near, 0, 0, 56, '#ff7022db');
  return { far: far.canvas, near: near.canvas, ledge, width, top: Math.round(view.y / scale) };
}
