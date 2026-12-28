import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { assetPath, registerClip } from '../src/rendering/animation';
import { clips } from '../src/rendering/assets';
import { Pilot, Miner, ledgeNames, mirrorX } from '../src/rendering/characterAnimations';

it('ships the complete untrimmed RGBA strips and the shared portrait', () => {
  expect(clips.size).toBe(14);
  let frames = 0;
  for (const clip of clips.values()) {
    const png = readFileSync('public/assets/deeper/characters/' + clip.file);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(clip.frameWidth * clip.frameCount);
    expect(png.readUInt32BE(20)).toBe(clip.frameHeight);
    expect(png[25]).toBe(6);
    expect(clip.frame(200, true)).toBe(clip.reducedMotionFrame);
    expect(clip.attachments).toHaveLength(clip.frameCount);
    frames += clip.frameCount;
  }
  expect(frames).toBe(96);
  const avatar = readFileSync(
    'public/assets/deeper/characters/deeper-robot-v02-avatar-default.png',
  );
  expect([avatar.readUInt32BE(16), avatar.readUInt32BE(20)]).toEqual([32, 32]);
});

it('encodes individual path segments and rejects unsafe paths or registration data', () => {
  expect(assetPath('01 - Pilot Animations/deeper-pilot-dig.png')).toBe(
    '01%20-%20Pilot%20Animations/deeper-pilot-dig.png',
  );
  for (const path of [
    '/abs.png',
    '..//a.png',
    'nested/../a.png',
    'http://foo/a.png',
    '%2e%2e/x.png',
    'a\\b.png',
  ])
    expect(() => assetPath(path)).toThrow();
  const clip = clips.get('pilot.dig')!;
  for (const bad of [
    { events: [{ frame: 5, name: 'bad' }] },
    { pivot: { x: -1, y: 58 } },
    { attachments: [] },
    { reducedMotionFrame: 5 },
    { frameWidth: 0 },
  ]) {
    expect(() => registerClip({ ...clip, ...bad })).toThrow();
  }
});

describe('pilot', () => {
  it('contacts once at 33 ms, recovers at 167 and returns to idle', () => {
    const p = new Pilot();
    p.accept();
    expect(p.advance(32)).toBe(false);
    expect(p.advance(1)).toBe(true);
    expect(p.clip.attachments?.[p.clip.frame(33)]).toMatchObject({
      leftHand: [21, 51],
      rightHand: [43, 51],
    });
    expect(p.advance(133)).toBe(false);
    expect(p.clip.frame(p.elapsed)).toBe(4);
    p.advance(1);
    expect(p.clip.id).toBe('pilot.idle');
    expect(p.clip.length).toBe(600);
    expect(p.clip.attachments?.[0]).toMatchObject({ leftHand: [20, 48], rightHand: [44, 48] });
  });

  it('preserves hold phase and bounds bursts to one pending recovery cycle', () => {
    const p = new Pilot();
    p.accept();
    for (let i = 0; i < 10; i++) {
      p.advance(110 - p.elapsed);
      for (let n = 0; n < 20; n++) p.accept();
      expect(p.elapsed).toBe(110);
      p.advance(62);
      expect(p.elapsed).toBe(5);
      expect(p.clip.id).toBe('pilot.dig');
    }
    p.advance(162);
    expect(p.clip.id).toBe('pilot.idle');
  });

  it('defers celebration past contact and resumes pending work only once', () => {
    const p = new Pilot();
    p.accept();
    p.celebrate();
    expect(p.advance(33)).toBe(true);
    p.advance(134);
    expect(p.clip.id).toBe('pilot.celebrate');
    p.advance(450);
    p.celebrate();
    p.accept();
    p.advance(450);
    expect(p.clip.id).toBe('pilot.dig');
    p.advance(167);
    expect(p.clip.id).toBe('pilot.idle');
  });

  it('blinks on an idle seam and can be interrupted by a dig', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const p = new Pilot();
      for (let i = 0; i < 5; i++) p.advance(600);
      expect(p.clip.id).toBe('pilot.blink');
      p.advance(170);
      expect(p.clip.id).toBe('pilot.idle');
      for (let i = 0; i < 5; i++) p.advance(600);
      p.accept();
      expect(p.clip.id).toBe('pilot.dig');
    } finally {
      random.mockRestore();
    }
  });
});

it.each([
  [32, 34, 42, 13],
  [48, 51, 63, 19],
])('grounds the %ipx miner and mirrors event edges', (size, x, y, strike) => {
  const miner = new Miner(0, 1);
  miner.resize(size);
  const { frameWidth, pivot } = miner.clip;
  expect(pivot).toEqual({ x, y });
  expect(miner.advance(559)).toBeUndefined();
  expect(miner.advance(1)).toMatchObject({ frame: 6, x: strike, y });
  expect(miner.advance(2)).toBeUndefined();
  expect(mirrorX(strike, frameWidth, true) - mirrorX(x, frameWidth, true)).toBe(x - strike);
  for (const c of clips.values()) if (c.id.endsWith('.' + size)) expect(c.pivot).toEqual(pivot);
});

it('retains two distinct recent identities across snapshot reorder and removes absent names', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((publicPlayerId) => ({
    publicPlayerId,
    displayName: publicPlayerId,
  }));
  const names = ledgeNames([], [a, a, b]);
  expect(names).toEqual([a, b]);
  expect(ledgeNames(names, [c, b, a])).toEqual(names);
  expect(ledgeNames(names, [b, c])).toEqual([c, b]);
  expect(ledgeNames(names, [])).toEqual([undefined, undefined]);
});
