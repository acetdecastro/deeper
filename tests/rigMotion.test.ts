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
  const releasePhase = m.phase;
  expect(m.track).toBe(0);
  expect(m.dy).toBe(2);
  m.advance(80, false, false);
  expect(m.dy).toBe(-2);
  m.advance(80, false, false);
  expect(m.dy).toBe(0);
  expect(m.advance(240, false, false)).toBeUndefined();
  expect(m.phase).toBeCloseTo((releasePhase + 2.7) % 12, 10);
  expect([m.glow, m.pilot.digging]).toEqual([0, false]);
});

// Each sample spans less than one revolution. A backwards step or a snap to
// zero would look like an excessive forward displacement across the wrap.
function travel(from: number, to: number) {
  return to >= from ? to - from : 12 - from + to;
}

it.each([1, 2, 4, 9, 10, 60])('brakes naturally after %i accepted strokes', (count) => {
  const m = new RigMotion();
  let speed = 0;
  for (let i = 0; i < count; i++) {
    const from = m.phase;
    m.accept();
    m.advance(167, false, false);
    speed = travel(from, m.phase) / 0.167;
    expect(speed).toBeCloseTo(i === 0 ? 18 : 16, 10);
  }

  const releasePhase = m.phase;
  // Averages of successive authored rate pairs, in sprite cells per second.
  for (const average of [13, 8, 4.5, 1.5]) {
    const start = m.phase;
    for (let ms = 0; ms < 100; ms += 10) {
      const from = m.phase;
      m.advance(10, false, false);
      const next = travel(from, m.phase) / 0.01;
      expect(next).toBeGreaterThan(0);
      expect(next).toBeLessThanOrEqual(speed + 1e-9);
      speed = next;
    }
    expect(travel(start, m.phase) / 0.1).toBeCloseTo(average, 10);
  }
  const rest = m.phase;
  expect(rest).toBeCloseTo((releasePhase + 2.7) % 12, 10);
  for (const ms of [1, 16, 500, 5000]) {
    m.advance(ms, false, false);
    expect(m.phase).toBe(rest);
  }
  m.accept();
  expect(m.phase).toBe(rest);
  m.advance(50, false, false);
  expect(travel(rest, m.phase)).toBeCloseTo(0.9, 10);
});

it('keeps fractional phase from all 12 release cells and interrupts braking immediately', () => {
  for (let frame = 0; frame < 12; frame++) {
    const m = new RigMotion();
    m.advance((1000 * frame) / 6, true, false);
    m.accept();
    m.advance(167, false, false);
    const releasePhase = m.phase;
    expect(m.bit).toBe((frame + 3) % 12);
    let last = m.phase;
    for (let n = 0; n < 25; n++) {
      m.advance(16, false, false);
      expect(travel(last, m.phase)).toBeLessThanOrEqual(16 * 0.016 + 1e-10);
      last = m.phase;
    }
    expect(m.phase).toBeCloseTo((releasePhase + 2.7) % 12, 10);
    expect(m.bit).toBe((frame + 5) % 12);
    m.accept();
    m.advance(167, false, false);
    m.advance(100, false, false);
    const phase = m.phase;
    m.accept();
    expect(m.phase).toBe(phase);
    expect(m.advance(33, false, false)).toBe('manual');
    expect(travel(phase, m.phase)).toBeCloseTo(18 * 0.033, 10);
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
  for (const average of [13, 8, 6, 6]) {
    const from = m.phase;
    expect(m.advance(100, true, false)).toBeUndefined();
    expect(travel(from, m.phase) / 0.1).toBeCloseTo(average, 10);
  }
  expect(m.glow).toBe(0.12);
  const from = m.phase;
  expect(m.advance(300, true, false)).toBe('passive');
  expect(travel(from, m.phase)).toBeCloseTo(6 * 0.3, 10);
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
  expect(m.phase).toBeCloseTo(before + 0.016 * 6, 10);
  m.advance(200, true, false);
  expect(travel(before, m.phase)).toBeCloseTo(0.216 * 6, 10);
});

it('restores canonical frame zero when reduced motion interrupts braking', () => {
  const m = new RigMotion();
  m.accept();
  m.advance(250, false, false);
  expect(m.phase).toBeGreaterThan(3);
  m.advance(16, false, true);
  expect(m.phase).toBe(0);
  m.advance(500, false, false);
  expect(m.phase).toBe(0);
});

it.each([
  { label: '30 Hz', steps: [1000 / 30] },
  { label: '60 Hz', steps: [1000 / 60] },
  { label: '120 Hz', steps: [1000 / 120] },
  { label: 'irregular', steps: [7, 59, 3, 22, 45, 11, 37] },
])('integrates across stroke and recovery boundaries at $label', ({ steps }) => {
  for (const auto of [false, true]) {
    // At 317 ms the brake is 150 ms in. At 640 ms it has been stopped
    // (or running at the passive floor) for 73 ms past the recovery window.
    for (const [end, distance] of [
      [317, 1.3 + 0.45],
      [640, auto ? 3.3 + 0.073 * 6 : 2.7],
    ]) {
      const m = new RigMotion();
      m.phase = 8.875; // The first release interval wraps past cell 11.
      m.accept();
      let elapsed = 0;
      let i = 0;
      while (elapsed < end) {
        const dt = Math.min(steps[i++ % steps.length], end - elapsed);
        m.advance(dt, auto, false);
        elapsed += dt;
      }
      expect(m.phase).toBeCloseTo((8.875 + 0.167 * 18 + distance) % 12, 10);
    }
  }
});
