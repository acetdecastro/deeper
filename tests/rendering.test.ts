import { afterEach, expect, it, vi } from 'vitest';
import { registerClip } from '../src/rendering/animation';
import { clips, layers, pilotAnchor, rig, loadArt } from '../src/rendering/assets';
import { viewport } from '../src/rendering/viewport';
import { mountRenderer } from '../src/rendering/renderer';

const pilot = clips.get('pilot.idle')!;
const clip = {
  ...pilot,
  attachments: undefined, visibleBounds: undefined,
  frameCount: 3,
  frameDurationMs: [50, 150, 100],
  events: [{ frame: 1, name: 'blink' }],
};

it('uses elapsed frame boundaries, including skipped frames and the loop seam', () => {
  const loop = registerClip(clip);
  expect([0, 49, 50, 199, 200, 299, 300, 950].map((t) => loop.frame(t))).toEqual([
    0, 0, 1, 1, 2, 2, 0, 1,
  ]);
  expect(loop.eventsBetween(40, 210)).toEqual(clip.events);
  expect(loop.eventsBetween(50, 210)).toEqual([]);
  expect(loop.eventsBetween(299, 350)).toEqual(clip.events);
  expect(loop.complete(300)).toBe(false);
  expect(loop.frame(240, true)).toBe(0);
  expect(() => registerClip({ ...clip, frameDurationMs: [10, 0, 1] })).toThrow();
});

it('holds the last frame and never replays one-shot events', () => {
  const once = registerClip({ ...clip, loop: false });
  expect(once.complete(299)).toBe(false);
  expect(once.complete(300)).toBe(true);
  expect(once.frame(530)).toBe(2);
  expect(once.eventsBetween(300, 530)).toEqual([]);
});

it('registers the external pilot at its native pivot between the two chassis layers', () => {
  expect([pilot.frameWidth, pilot.frameHeight, pilot.pivot.x, pilot.pivot.y]).toEqual([
    64, 64, 32, 58,
  ]);
  expect(layers.indexOf(pilotAnchor)).toBeGreaterThan(0);
  expect(layers.indexOf(pilotAnchor)).toBeLessThan(layers.length - 1);
  expect(pilotAnchor.x - pilot.pivot.x).toBe((rig.canvas.width - 64) / 2);
});

it.each([
  [375, 263, 375],
  [1440, 560, 720],
  [5120, 2160, 900],
  [768, 140, 768],
])('fits the entire rig inside the exposed area at %ipx', (w, h, visible) => {
  const view = viewport(w, h, 3, 192, 256, visible);
  expect(view.w).toBeLessThanOrEqual(Math.min(w * 2, 2560));
  expect(view.h).toBeLessThanOrEqual(1600);
  expect(view.w * view.h).toBeLessThan(2403000);
  expect(view.x).toBeCloseTo(view.w / 2, -1);
  expect(view.y - 256 * view.scale).toBeGreaterThan(0);
  expect(view.scale * 192).toBeLessThan(view.visible * 0.6);
});

const scene = vi.hoisted(() => ({
  resize: vi.fn(),
  prepare: vi.fn(),
  draw: vi.fn(),
  hasEffects: () => false,
}));
vi.mock('../src/rendering/scene', () => ({ createScene: () => scene }));
afterEach(() => vi.unstubAllGlobals());

it('tolerates failed decodes and caches each URL across remounts', async () => {
  const decode = vi.fn().mockRejectedValue(new Error('missing'));
  vi.stubGlobal(
    'Image',
    class {
      decode = decode;
    },
  );
  const invalidate = vi.fn();
  const art = loadArt(invalidate);
  art.miners(32);
  loadArt(invalidate).miners(32);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(decode).toHaveBeenCalledTimes(rig.layers.length + 6 + 8 + 1 + 1); // fallback and toast
  expect(art.size).toBe(0);
  expect(invalidate).not.toHaveBeenCalled();
});

it('owns one frame, pauses when hidden, bounds time and disconnects on cleanup', () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const media = Object.assign(new EventTarget(), { matches: false });
  const disconnect = vi.fn();
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', doc);
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal(
    'Image',
    class {
      decode() {
        return Promise.reject();
      }
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => queue.delete(key));
  function frame(time: number) {
    expect(queue.size).toBe(1);
    const fn = queue.get(id)!;
    queue.delete(id);
    fn(time);
  }
  const canvas = {
    clientWidth: 400,
    clientHeight: 300,
    parentElement: { clientWidth: 400 },
    getContext: () => ({}),
  };
  const mount = () => mountRenderer(canvas as unknown as HTMLCanvasElement, () => 2)!;
  mount().dispose();
  const renderer = mount();
  frame(100);
  frame(900);
  expect(scene.draw).toHaveBeenLastCalledWith(64, 2, false, false);
  renderer.setCinematic(true);
  frame(916);
  expect(scene.draw).toHaveBeenLastCalledWith(16, 2, false, true);
  expect(scene.resize).toHaveBeenCalledTimes(1);
  renderer.setCinematic(false);
  function hide(hidden: boolean) {
    doc.hidden = hidden;
    doc.dispatchEvent(new Event('visibilitychange'));
  }
  hide(true);
  expect(queue.size).toBe(0);
  hide(false);
  frame(99999);
  expect(scene.draw).toHaveBeenLastCalledWith(0, 2, false, false);
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  frame(100015);
  expect(queue.size).toBe(0);
  renderer.dispose();
  hide(false);
  window.dispatchEvent(new Event('resize'));
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(queue.size).toBe(0);
});
