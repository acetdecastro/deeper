import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

// Use only the original structural masks. The contact light and shade never
// participate. Every motion sample is an integer translation of these pixels.
export async function verifyLaunchSteel(page) {
  const result = await page.evaluate(async () => {
    const { rig } = await import('/src/rendering/assets.ts');
    const { default: assembly } = await import('/src/launch/assembly.json');
    const { default: cameras } = await import('/src/launch/cameras.json');
    const { project } = await import('/src/launch/draw.ts');
    const { layout } = await import('/src/launch/layout.ts');
    const { surface, decode } = await import('/src/launch/scenery.ts');
    const root = '/assets/deeper/rig/';
    const treads = surface(512, 640),
      support = surface(512, 640),
      front = surface(512, 640);
    const parts = rig.layers.filter((a) => a.id.startsWith('rig.track.') || a.id === 'rig.bit');
    const bit = parts.find((a) => a.id === 'rig.bit');
    const image = async (file) => {
      const img = new Image();
      img.src = root + file;
      await img.decode();
      return img;
    };
    for (const p of parts.filter((p) => p !== bit)) {
      treads.drawImage(await image(p.file), 0, 0, p.w, p.h, 64 + p.x, p.y, p.w, p.h);
    }
    treads.clearRect(0, 0, 512, 376);
    for (const p of assembly.layers.filter((p) => [1, 2, 120].includes(p.z))) {
      (p.z === 120 ? front : support).drawImage(await decode(p.path), ...p.xy);
    }
    const strip = await image(bit.file);
    const rock = await decode(
      '05 - Lift and Transition Assets/deeper-launch-rock-occlusion-v01.png',
    );
    const rows = [];
    for (const v of Object.values(cameras)) {
      const l = layout(...v.viewport),
        u = l.u;
      const half = Math.round(256 * u),
        w = 2 * half,
        h = Math.round(640 * u);
      const c = surface(w, h);
      function mask(layer) {
        c.resetTransform();
        c.clearRect(0, 0, w, h);
        project(c, layer.canvas, half, 0, u);
        return c.getImageData(0, 0, w, h).data;
      }
      const tread = mask(treads),
        steel = mask(support),
        chocks = mask(front);
      const alpha = (a, x, y) => a[4 * (y * w + x) + 3] === 255;
      let samples = 0,
        depth = h,
        gaps = 0,
        clearance = w,
        collisions = 0;
      for (let x = 0; x < w; x++) {
        let y = h - 1;
        while (y >= 0 && !alpha(tread, x, y)) y--;
        if (y < 0) continue;
        samples++;
        let d = 0;
        while (y + d + 1 < h && alpha(steel, x, y + d + 1)) d++;
        depth = Math.min(depth, d);
        if (!d) gaps++;
      }
      const tile = surface(512, 640);
      for (let j = 0; j < 12; j++) {
        tile.clearRect(0, 0, 512, 640);
        tile.drawImage(strip, j * bit.w, 0, bit.w, bit.h, 64 + bit.x, bit.y, bit.w, bit.h);
        const drill = mask(tile);
        for (let y = Math.floor(370 * u); y < h; y++) {
          let left = -1,
            right = w,
            lo = w,
            hi = -1;
          for (let x = 0; x < w; x++) {
            const metal = alpha(steel, x, y) || alpha(chocks, x, y);
            if (metal) {
              if (x < half) left = x;
              else right = Math.min(x, right);
            }
            if (alpha(drill, x, y)) {
              lo = Math.min(x, lo);
              hi = x;
              if (metal) collisions++;
            }
          }
          if (hi >= 0)
            clearance = Math.min(
              clearance,
              left >= 0 ? lo - left - 1 : w,
              right < w ? right - hi - 1 : w,
            );
        }
      }
      const face = surface(l.w, l.h);
      let holes = 0;
      for (let ms = 548; ms <= 552; ms++) {
        face.clearRect(0, 0, l.w, l.h);
        face.drawImage(
          rock,
          Math.floor((l.w - l.rockW) / 2),
          Math.round(l.h - ((l.h + l.rockH) * (ms - 500)) / 100),
          l.rockW,
          l.rockH,
        );
        const rgba = face.getImageData(0, 0, l.w, l.h).data;
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) holes++;
      }
      rows.push({ view: v.viewport.join('x'), samples, depth, gaps, clearance, collisions, holes });
    }
    return rows;
  });
  writeFileSync('test-results/launch-steel.json', JSON.stringify(result, null, 2));
  for (const r of result) {
    assert.equal(r.gaps + r.collisions + r.holes, 0, JSON.stringify(r));
    assert(r.samples > 0 && r.clearance >= 6, JSON.stringify(r));
  }
  assert(Math.min(...result.map((r) => r.depth)) >= 17);
  console.log(
    'Launch steel, all 12 phases and 548–552 ms mask coverage passed',
    result.reduce((n, r) => n + r.samples, 0),
    'columns per phase',
  );
}
