import { expect, it, vi } from 'vitest';
import type { Art } from '../src/rendering/assets';
import { createScene } from '../src/rendering/scene';
import { viewport } from '../src/rendering/viewport';

vi.mock('../src/rendering/cavern', () => ({
  cavern: () => ({ ledge: 150 }),
  glow: () => {},
}));

function setup() {
  const noop = () => {};
  const fillText = vi.fn();
  const context = {
    fillText, strokeText: noop, fillRect: noop, drawImage: noop, setTransform: noop,
    save: noop, restore: noop, translate: noop, beginPath: noop, moveTo: noop,
    lineTo: noop, closePath: noop, clip: noop, fill: noop, stroke: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
  };
  const art: Art = Object.assign(new Map(), { miners: noop, environment: noop });
  const scene = createScene(context as unknown as CanvasRenderingContext2D, art);
  scene.resize(viewport(375, 263, 1, 192, 256));
  function frame(ms: number, reduced = false, cinematic = false) {
    fillText.mockClear();
    scene.draw(ms, 0, reduced, cinematic);
    return fillText.mock.calls.map(([text]) => text);
  }
  return { scene, frame, fillText };
}

it('coalesces sync bursts without restarting or queuing another notification', () => {
  const { scene, frame } = setup();
  scene.feedback('sync', false);
  expect(frame(400)).toEqual(['Synced']);
  for (let i = 0; i < 10; i++) scene.feedback('sync', false);
  expect(frame(100)).toEqual(['Synced']);
  expect(frame(110)).toEqual([]);
  expect(scene.hasEffects()).toBe(false);
  scene.feedback('sync', false);
  expect(frame(1)).toEqual(['Synced']);
});

it('prioritizes breakthrough over upgrade over sync while ore floats independently', () => {
  const { scene, frame } = setup();
  scene.feedback('sync', false);
  scene.feedback('upgrade', false);
  scene.feedback('sync', false);
  expect(frame(16)).toEqual(['Upgraded']);
  scene.feedback('breakthrough', false);
  scene.feedback('upgrade', false);
  scene.feedback('sync', false);
  scene.feedback('impact', false, 3);
  expect(frame(16)).toEqual(['New layer', '+3']);
});

it('keeps reduced-motion text stationary outside the cockpit and expires it while cinematic', () => {
  const { scene, frame, fillText } = setup();
  scene.feedback('upgrade', true);
  expect(frame(0, true)).toEqual(['Upgraded']);
  const [, x, y, width] = fillText.mock.calls[0];
  expect(x + width / 2).toBeLessThan(-48);
  expect(frame(200, true)).toEqual(['Upgraded']);
  expect(fillText.mock.calls[0][2]).toBe(y);
  expect(frame(100, true, true)).toEqual([]);
  expect(frame(310, true, true)).toEqual([]);
  expect(frame(1, true)).toEqual([]);
});
