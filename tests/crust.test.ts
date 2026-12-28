import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import crust from '../src/rendering/crust.json';
import checksums from './crust-checksums.json';
import rig from '../src/rendering/rig.json';
import { camera } from '../src/rendering/viewport';
import { machine, origin, tip, Auger } from '../src/rendering/machine';
import { Pilot } from '../src/rendering/characterAnimations';
import { clips, type Art } from '../src/rendering/assets';

it('ships exactly the normalized runtime textures referenced by V03 and checkpoint A/B', () => {
  function check(file: string, w: number, h: number) {
    const png = readFileSync('public/assets/deeper/' + file);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]);
    expect(createHash('sha256').update(png).digest('hex')).toBe(
      checksums[file as keyof typeof checksums],
    );
  }
  expect(Object.keys(crust.assets)).toHaveLength(37);
  const used = new Set(
    Object.values(crust.templates)
      .flat()
      .map((p) => p.asset),
  );
  expect([...used].sort()).toEqual(Object.keys(crust.assets).sort());
  for (const [name, a] of Object.entries(crust.assets))
    check('environments/crust/' + name + '.png', a.width * a.frames, a.height);
  expect(rig.layers).toHaveLength(15);
  for (const p of rig.layers) check('rig/' + p.file, p.w * (p.id === 'rig.bit' ? 12 : 1), p.h);
});

it.each(Object.entries(crust.views))(
  'keeps the same support plane and cast insertion at %s',
  (key, v) => {
    const [width, height] = key.split('x').map(Number);
    const c = camera(width, height);
    expect([c.w, c.h]).toEqual(v.native);
    expect(c.displayWidth - 2 * c.cropLeft).toBeGreaterThanOrEqual(width);
    expect(c.displayHeight - 2 * c.cropTop).toBeGreaterThanOrEqual(height);
    expect(c.placements.slice(c.split, c.split + 3).map((p) => p.asset)).toEqual([
      'contact-rock-left',
      'contact-rock-right',
      'scree',
    ]);
    expect(c.placements.slice(0, c.split).filter((p) => p.asset === 'track-shadow')).toHaveLength(
      2,
    );
    c.placements.forEach((p, i) => {
      expect(p.z).toBe(i);
      expect(p.frame ?? 0).toBeLessThan(crust.assets[p.asset as keyof typeof crust.assets].frames);
    });
    expect(origin.y + 392 / 2).toBe(59.5);
    expect([origin.x + 192 / 2, origin.y + 503 / 2]).toEqual([tip.x, tip.y]);
    expect(tip.y - 59.5).toBe(55.5);
  },
);

it('registers one pilot behind the sill and keeps chassis and tracks fixed throughout rotation', () => {
  const art = Object.assign(new Map(), { miners: vi.fn(), environment: vi.fn() }) as Art;
  for (const id of [...rig.layers.map((l) => l.id), ...clips.keys()])
    art.set(id, id as unknown as HTMLImageElement);
  const drawImage = vi.fn();
  const c = {
    drawImage,
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const pilot = new Pilot();
  for (const id of ['pilot.idle', 'pilot.blink', 'pilot.dig', 'pilot.celebrate']) {
    pilot.clip = clips.get(id)!;
    for (let frame = 0; frame < 12; frame++) {
      drawImage.mockClear();
      machine(c, art, pilot, frame, false);
      const calls = drawImage.mock.calls;
      expect(calls.filter(([key]) => key.startsWith('pilot.'))).toEqual([
        [id, 0, 0, 64, 64, 64, 35, 64, 64],
      ]);
      const order = calls.map((a) => a[0]);
      expect(order.indexOf(id)).toBeGreaterThan(order.indexOf('rig.controls'));
      expect(order.indexOf(id)).toBeLessThan(order.indexOf('rig.cockpit.frame'));
      expect(calls[order.indexOf('rig.bit')][1]).toBe(frame * 155);
      for (const part of rig.layers)
        expect(calls[order.indexOf(part.id)].slice(5, 7)).toEqual([part.x / 2, part.y / 2]);
    }
  }
});

it('holds phase across contacts, coasts to rest, and freezes on the reduced pose', () => {
  const bit = new Auger();
  expect(bit.advance(1000, Infinity, false, false)).toBe(0);
  expect(bit.advance(500, Infinity, true, false)).toBe(3);
  expect(bit.advance(125, 0, false, false)).toBe(5);
  expect(bit.advance(125, 0, false, false)).toBe(7);
  expect(bit.advance(64, 0, true, true)).toBe(0);
  for (let i = 0; i < 40; i++) bit.advance(50, i * 50, false, false);
  expect(bit.advance(50, Infinity, false, false)).toBe(0);
});
