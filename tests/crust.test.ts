import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import crust from '../src/rendering/crust.json';
import checksums from './crust-checksums.json';
import rig from '../src/rendering/rig.json';
import { camera } from '../src/rendering/viewport';
import { machine, origin, tip } from '../src/rendering/machine';
import { RigMotion, hydraulicFrame } from '../src/rendering/rigMotion';
import { Pilot } from '../src/rendering/characterAnimations';
import { clips, type Art } from '../src/rendering/assets';

it('ships exactly the normalized runtime textures referenced by Crust V03 and rig V02', () => {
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
  expect(rig.layers).toHaveLength(19);
  for (const p of rig.layers) {
    check('rig/' + p.file, p.w * p.frames, p.h);
    if (p.lamp && !p.glow)
      for (const state of ['dim', 'unlit'])
        check('rig/' + p.id.slice(4) + '.' + state + '.png', p.w, p.h);
  }
  check('rig/piloted.png', 384, 512);
  expect(checksums['rig/bit.png']).toBe(
    '515bfd8db64917dc97a0d0bfc872ff6380cbdaeb81869ad5f31b334af60b75f3',
  );
  expect(checksums['rig/piloted.png']).toBe(
    '6cbb5a9de120e2e6d126665ee515d210b548b8201168f25177e7759464d8c114',
  );
  const shipped = readdirSync('public/assets/deeper/rig').map((f) => 'rig/' + f);
  expect(shipped).toHaveLength(26);
  expect(shipped.sort()).toEqual(
    Object.keys(checksums)
      .filter((k) => k.startsWith('rig/'))
      .sort(),
  );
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

function assembly() {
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
  return { art, drawImage, c, pilot: new Pilot() };
}

it('registers one pilot behind the moving sill while tracks, rear and bit stay fixed', () => {
  const { art, drawImage, c, pilot } = assembly();
  expect(rig.layers.map((p) => p.z)).toEqual([
    10, 12, 20, 21, 30, 31, 40, 45, 50, 60, 65, 90, 95, 100, 101, 102, 110, 111, 112,
  ]);
  expect(rig.layers.filter((p) => p.group !== 'RECOILING').map((p) => p.id)).toEqual([
    'rig.chassis.rear',
    'rig.track.left',
    'rig.track.right',
    'rig.hydraulic.left',
    'rig.hydraulic.right',
    'rig.bit',
  ]);
  for (const id of ['pilot.idle', 'pilot.blink', 'pilot.dig', 'pilot.celebrate']) {
    pilot.clip = clips.get(id)!;
    for (let bit = 0; bit < 12; bit++) {
      for (let dy = -2; dy <= 6; dy++) {
        drawImage.mockClear();
        const track = bit % 4;
        const hydraulic = hydraulicFrame(dy);
        machine(c, art, pilot, { bit, dy, track, hydraulic, glow: 0.3 });
        const calls = drawImage.mock.calls;
        expect(calls.filter(([key]) => key.startsWith('pilot.'))).toEqual([
          [id, 0, 0, 64, 64, 64, 35 + dy / 2, 64, 64],
        ]);
        const order = calls.map((a) => a[0]);
        expect(order.indexOf(id)).toBeGreaterThan(order.indexOf('rig.controls'));
        expect(order.indexOf(id)).toBeLessThan(order.indexOf('rig.cockpit.foreground'));
        expect(calls[order.indexOf('rig.bit')][1]).toBe(bit * 155);
        for (const part of rig.layers) {
          const args = calls[order.indexOf(part.id)];
          const shift = part.group === 'RECOILING' ? dy : 0;
          expect(args.slice(5, 7)).toEqual([part.x / 2, (part.y + shift) / 2]);
          if (part.id.startsWith('rig.hydraulic.')) expect(args[1]).toBe(hydraulic * part.w);
          if (part.id.startsWith('rig.track.')) expect(args[1]).toBe(track * part.w);
        }
      }
    }
  }
});

it('holds phase across contacts, coasts to rest, and freezes on the reduced pose', () => {
  const motion = new RigMotion();
  motion.advance(1000, false, false);
  expect(motion.bit).toBe(0);
  motion.advance(500, true, false);
  expect(motion.bit).toBe(3);
  motion.accept();
  motion.advance(125, false, false);
  expect(motion.bit).toBe(5);
  motion.accept();
  motion.advance(125, false, false);
  expect(motion.bit).toBe(7);
  motion.advance(64, true, true);
  expect(motion.bit).toBe(0);
  for (let i = 0; i < 40; i++) motion.advance(50, false, false);
  expect(motion.bit).toBe(0);
});

it('chooses a deterministic nearest hydraulic frame for every integer displacement', () => {
  expect(Array.from({ length: 9 }, (_, i) => hydraulicFrame(i - 2))).toEqual([
    4, 0, 0, 1, 1, 2, 2, 3, 3,
  ]);
});

it('selects each lamp independently, drops only missing glows and falls back to lit', () => {
  const { art, c, pilot, drawImage } = assembly();
  const pose = { bit: 0, dy: 0, track: 0, hydraulic: 0, glow: 0.25 };
  const add = (id: string) => art.set(id, id as unknown as HTMLImageElement);
  add('rig.lamp.roof.unlit');
  add('rig.lamp.headlight.left.dim');
  const lamps = { roof: 'unlit', left: 'dim', right: 'lit' } as const;
  machine(c, art, pilot, pose, lamps);
  expect(drawImage.mock.calls.slice(-4).map((a) => a[0])).toEqual([
    'rig.lamp.roof.unlit',
    'rig.lamp.headlight.left.dim',
    'rig.lamp.headlight.right',
    'rig.lamp.headlight.right.glow',
  ]);
  art.delete('rig.lamp.roof.unlit');
  art.delete('rig.lamp.headlight.left.dim');
  art.delete('rig.lamp.headlight.right.glow');
  drawImage.mockClear();
  machine(c, art, pilot, pose, lamps);
  expect(drawImage.mock.calls.slice(-3).map((a) => a[0])).toEqual([
    'rig.lamp.roof',
    'rig.lamp.headlight.left',
    'rig.lamp.headlight.right',
  ]);
  drawImage.mockClear();
  machine(c, art, pilot, pose);
  expect(drawImage.mock.calls.filter(([key]) => key.endsWith('.glow')).map((a) => a[0])).toEqual([
    'rig.lamp.roof.glow',
    'rig.lamp.headlight.left.glow',
  ]);
});

it('replaces any incomplete critical set with a single piloted image or the procedural path', () => {
  const { art, c, pilot, drawImage } = assembly();
  const pose = new RigMotion();
  for (const key of [...art.keys()]) {
    if (!key.startsWith('pilot.') && (!key.startsWith('rig.') || key.endsWith('.glow'))) continue;
    const image = art.get(key)!;
    art.delete(key);
    drawImage.mockClear();
    expect(machine(c, art, pilot, pose)).toBe(false);
    expect(drawImage).not.toHaveBeenCalled();
    art.set('rig.piloted', 'static' as unknown as HTMLImageElement);
    expect(machine(c, art, pilot, pose)).toBe(true);
    expect(drawImage.mock.calls).toEqual([['static', -96, -136.5, 192, 256]]);
    art.delete('rig.piloted');
    art.set(key, image);
  }
});
