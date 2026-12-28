import { expect, it } from 'vitest';
import { camera } from '../src/rendering/viewport';
import manifest from '../src/rendering/crust.json';

it('preserves all nine approved registrations, including Camera B', () => {
  expect(Object.keys(manifest.views)).toHaveLength(9);
  for (const [key, view] of Object.entries(manifest.views)) {
    const [width, height] = key.split('x').map(Number);
    const c = camera(width, height);
    expect([c.w, c.h, c.scale, c.cropLeft, c.cropTop]).toEqual([
      ...view.native,
      view.scale,
      view.cropLeft,
      view.cropTop,
    ]);
    expect(c.feet).toEqual(view.minerFeet);
    expect(c.split).toBe(view.externalCastBeforeZ);
  }
  expect(camera(390, 844)).toMatchObject({ w: 335, h: 724, scale: 7 / 6 });
});

it.each([
  [1024, 960],
  [1024, 1024],
  [375, 900],
  [1023, 1024],
  [1025, 1024],
  [768, 768],
  [507, 1024],
  [694, 1024],
  [820, 1180],
  [320, 840],
  [1100, 620],
  [1366, 1024],
  [2560, 960],
])('covers %i × %i at rest and during impact with one uniform scale', (width, height) => {
  const c = camera(width, height);
  const vault = c.placements.some((p) => p.asset === 'upper-vault');
  expect(c.w).toBeLessThanOrEqual(vault ? 384 : 944);
  expect(c.h).toBeLessThanOrEqual(vault ? 800 : 560);
  expect(c.cropLeft).toBeGreaterThanOrEqual(0);
  expect(c.cropTop).toBeGreaterThanOrEqual(1);
  // Each centered crop can leave one extra pixel on the far edge after rounding.
  expect([0, 1]).toContain(c.displayWidth - width - 2 * c.cropLeft);
  expect([0, 1]).toContain(c.displayHeight - height - 2 * c.cropTop);
  expect(Math.abs(c.displayWidth - c.w * c.scale)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(c.displayHeight - c.h * c.scale)).toBeLessThanOrEqual(0.5);
});

it('keeps the rig at the same scale on either side of square tablet splits', () => {
  const square = camera(1024, 1024);
  for (const width of [1023, 1025]) {
    const c = camera(width, 1024);
    expect(c.scale).toBe(square.scale);
    expect(c.feet).toEqual(square.feet);
  }
});
