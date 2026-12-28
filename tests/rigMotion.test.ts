import { expect, it } from 'vitest';
import { RigMotion } from '../src/rendering/rigMotion';

it('hits at 33ms and follows the complete authored single tap', () => {
  const m = new RigMotion();
  m.accept();
  for (const [ms, dy, track, hydraulic, glow] of [
    [0, 2, 1, 1, 0.22],
    [33, 6, 2, 3, 0.32],
    [50, 4, 2, 2, 0.24],
    [42, -2, 3, 4, 0.14],
    [42, 0, 0, 0, 0],
  ]) {
    expect(m.advance(ms, false, false)).toBe(ms === 33 ? 'manual' : undefined);
    expect([m.dy, m.track, m.hydraulic, m.glow]).toEqual([dy, track, hydraulic, glow]);
  }
  expect(m.phase).toBeCloseTo(18 * 0.167);
  expect(m.pilot.digging).toBe(false);
});

it('carries a fractional drill and pilot phase across accepted hits and bounded bursts', () => {
  const m = new RigMotion();
  m.accept();
  expect(m.advance(150, false, false)).toBe('manual');
  for (let n = 0; n < 20; n++) {
    const from = m.phase;
    for (let i = 0; i < 10; i++) m.accept();
    expect(m.pilot.elapsed).toBe(150);
    expect(m.advance(50, false, false)).toBe('manual');
    expect([m.dy, m.glow, m.pilot.elapsed]).toEqual([6, 0.3, 33]);
    m.advance(62, false, false);
    expect([m.dy, m.track, m.glow]).toEqual([4, 2, 0.22]);
    m.advance(45, false, false);
    expect([m.dy, m.track, m.glow]).toEqual([2, 3, 0.18]);
    m.advance(10, false, false);
    expect(m.phase).toBeCloseTo((from + 16 * 0.167) % 12);
  }
  m.advance(17, false, false);
  expect(m.track).toBe(0);
  expect(m.dy).toBe(2);
  m.advance(80, false, false);
  expect(m.dy).toBe(-2);
  m.advance(80, false, false);
  expect(m.dy).toBe(0);
  expect(m.advance(240, false, false)).toBeUndefined();
  expect([m.phase, m.glow, m.pilot.digging]).toEqual([0, 0, false]);
});

it('brakes forward to cell zero in 400ms from across the strip, or interrupts immediately', () => {
  for (let frame = 0; frame < 12; frame++) {
    const m = new RigMotion();
    m.advance((1000 * frame) / 6, true, false);
    m.accept();
    m.advance(167, false, false);
    let last = m.phase;
    for (let n = 0; n < 25; n++) {
      m.advance(16, false, false);
      expect((m.phase + 12 - last) % 12).toBeLessThan(1);
      last = m.phase;
    }
    expect(m.bit).toBe(0);
    m.accept();
    m.advance(167, false, false);
    m.advance(100, false, false);
    const phase = m.phase;
    m.accept();
    expect(m.phase).toBe(phase);
    expect(m.advance(33, false, false)).toBe('manual');
    expect(m.dy).toBe(6);
  }
});

it('hands passive operation to manual and back without a phase reset or added contacts', () => {
  const m = new RigMotion();
  expect(m.advance(299, true, false)).toBeUndefined();
  expect(m.advance(1, true, false)).toBe('passive');
  expect([m.dy, m.track, m.glow]).toEqual([2, 0, 0.12]);
  expect(m.advance(300, true, false)).toBeUndefined();
  expect(m.dy).toBe(0);
  expect(m.phase).toBeCloseTo(3.6);
  m.pilot.celebrate();
  m.accept();
  expect(m.advance(33, true, false)).toBe('manual');
  expect(m.phase).toBeCloseTo(3.6 + 0.033 * 18);
  m.advance(134, true, false);
  const phase = m.phase;
  m.advance(400, true, false);
  expect(m.phase).toBeGreaterThan(phase);
  expect(m.glow).toBe(0.12);
  expect(m.advance(300, true, false)).toBe('passive');
});

it('clears all outstanding effects and pilot work on reduced motion', () => {
  const m = new RigMotion();
  m.accept();
  m.advance(33, true, false);
  m.accept();
  for (let i = 0; i < 12; i++) {
    expect(m.advance(60, true, true)).toBeUndefined();
    expect([m.dy, m.track, m.hydraulic, m.bit, m.glow, m.pilot.elapsed]).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(m.pilot.clip.id).toBe('pilot.idle');
  }
  expect(m.advance(50, false, false)).toBeUndefined();
});

it('preserves phase when the next timer fires just past the frame boundary', () => {
  const m = new RigMotion();
  m.accept();
  m.advance(160, false, false);
  m.advance(18, false, false);
  const phase = m.phase;
  m.accept();
  expect(m.pilot.elapsed).toBe(11);
  expect(m.phase).toBe(phase);
  expect(m.advance(22, false, false)).toBe('manual');
  expect(m.glow).toBe(0.3);
});

it('never rewinds when a drone is bought during spin-down', () => {
  const m = new RigMotion();
  m.accept();
  m.advance(167, false, false);
  m.advance(215, false, false);
  const before = m.phase;
  m.advance(16, true, false);
  expect(m.phase).toBeCloseTo(before + 0.016 * 6);
});
