import { afterEach, expect, it, vi } from 'vitest';
import { AudioEngine, manifest, type SoundId } from '../../src/audio';
import { MotorHandoff, phaseAt, segment } from '../../src/audio/motor';

function parameter() {
  return {
    value: 123, // Stale main-thread values must not enter the phase calculation.
    cancelAndHoldAtTime: vi.fn((_time: number) => {}),
    cancelScheduledValues: vi.fn((_time: number) => {}),
    setValueAtTime: vi.fn(function (this: AudioParam, _value: number, _time: number) { return this; }),
    setValueCurveAtTime: vi.fn((_values: Float32Array, _time: number, _duration: number) => {}),
    linearRampToValueAtTime: vi.fn((_value: number, _time: number) => {}),
  };
}

const asParam = (p: ReturnType<typeof parameter>) => p as unknown as AudioParam;

it('reproduces the 40 ms / 40.1 ms double reversal on the source phase clock', () => {
  const half = phaseAt(segment(0, 1, 0), 0.040);
  expect(half).toBe(0.5);
  const reverse = segment(half, 0, 0.040);
  expect(reverse.duration).toBe(0.040);
  const phase = phaseAt(reverse, 0.0401);
  expect(phase).toBeCloseTo(0.49875, 12);
  const next = segment(phase, 1, 0.0401);
  expect(next.duration).toBeCloseTo(0.0401, 12);
  expect(phaseAt(next, 0.0401)).toBe(phase);
  expect(phaseAt(next, 0.081)).toBe(1);
});

it.each(['native', 'fallback', 'throws'])('pins both fixed sources on the actual scheduled timeline (%s)', method => {
  const a = parameter(), b = parameter();
  for (const p of [a, b]) {
    if (method === 'fallback') Reflect.deleteProperty(p, 'cancelAndHoldAtTime');
    if (method === 'throws') p.cancelAndHoldAtTime.mockImplementation(() => { throw new Error(); });
  }
  const h = new MotorHandoff('drill_loop', 'passive_rig', asParam(a), asParam(b), 0);
  expect(h.phase(0.000005)).toBe(0);
  expect(h.phase(0.040)).toBeCloseTo(0.499875, 12);
  expect(h.request('drill_loop', 0.040)).toBe(true);
  expect(h.phase(0.0401)).toBeCloseTo(0.49875, 12);
  h.request('passive_rig', 0.0401);
  expect(h.target).toBe('passive_rig');
  expect(h.loser).toBe('drill_loop');
  expect(h.end).toBeCloseTo(0.08021, 12);
  const points = (p: ReturnType<typeof parameter>) => method === 'native'
    ? p.setValueCurveAtTime.mock.calls[2][0]
    : p.linearRampToValueAtTime.mock.calls.slice(-64).map(([value]) => value);
  const curveA = points(a), curveB = points(b);
  expect(curveA[0]).toBeCloseTo(Math.cos(0.49875 * Math.PI / 2), 7);
  expect(curveB[0]).toBeCloseTo(Math.sin(0.49875 * Math.PI / 2), 7);
  for (let i = 0; i < curveA.length; i++) expect(curveA[i] ** 2 + curveB[i] ** 2).toBeCloseTo(1, 6);
  for (const p of [a, b]) {
    expect(p.cancelScheduledValues).toHaveBeenCalledTimes(method === 'native' ? 0 : 3);
    if (method === 'native') {
      expect(p.linearRampToValueAtTime).not.toHaveBeenCalled();
      const [curve, when, duration] = p.setValueCurveAtTime.mock.calls[2];
      expect(when).toBeCloseTo(0.04011, 12);
      expect(duration).toBeCloseTo(0.0401, 12);
      expect(p.setValueAtTime.mock.calls[2]).toEqual([curve[0], 0.0401]);
    } else {
      expect(p.setValueCurveAtTime).not.toHaveBeenCalled();
      expect(p.linearRampToValueAtTime).toHaveBeenCalledTimes(3 * 64);
      expect(p.setValueAtTime.mock.calls[4]).toEqual([points(p)[0], 0.0401]);
      expect(p.setValueAtTime.mock.calls[5][1]).toBeCloseTo(0.04011, 12);
      expect(p.linearRampToValueAtTime.mock.calls.at(-1)![1]).toBeCloseTo(h.end, 12);
    }
  }
});

it.each([0.0001, 0.001, 0.040, 0.07999])('coalesces and reverses continuously from %s seconds', first => {
  const a = parameter(), b = parameter();
  const h = new MotorHandoff('passive_rig', 'drill_loop', asParam(a), asParam(b), 0);
  for (let i = 0; i < 128; i++) {
    const now = first + i * 0.001;
    const end = h.end;
    expect(h.request(h.target, now)).toBe(false);
    expect(h.end).toBe(end);
    const before = h.phase(now);
    expect(h.request(h.loser, now)).toBe(true);
    expect(h.phase(now)).toBe(before);
    const [curve, start, duration] = a.setValueCurveAtTime.mock.calls.at(-1)!;
    expect(start).toBeCloseTo(now + 0.00001, 12);
    expect(curve[0]).toBeCloseTo(Math.cos(before * Math.PI / 2), 6);
    expect(duration).toBeGreaterThanOrEqual(0.015);
    expect(duration).toBeLessThanOrEqual(0.080);
  }
  expect(a.setValueCurveAtTime).toHaveBeenCalledTimes(129);
  expect(b.setValueCurveAtTime).toHaveBeenCalledTimes(129);
  expect(h.phase(h.end + 0.001)).toBe(1);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function liveEngine() {
  vi.useFakeTimers();
  const ids = Object.keys(manifest) as SoundId[];
  const connected = new Set<object>();
  function node<T extends object>(fields: T) {
    return Object.assign(fields, {
      connect(target: object) { connected.add(this); return target; },
      disconnect() { connected.delete(this); },
    });
  }
  class Samples {
    sampleRate = 48_000;
    numberOfChannels = 1;
    constructor(private options: AudioBufferOptions) {}
    get length() { return this.options.length; }
    get duration() { return this.length / this.sampleRate; }
    getChannelData() { return new Float32Array(this.length); }
  }
  vi.stubGlobal('AudioBuffer', Samples);
  const ctx = Object.assign(new EventTarget(), {
    currentTime: 0, state: 'running', destination: {},
    createGain: () => node({ gain: parameter() }),
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBufferSource: vi.fn(() => node({ playbackRate: {}, loop: false, start: vi.fn(), stop: vi.fn() })),
    decodeAudioData: async (bytes: ArrayBuffer) => {
      const m = manifest[ids[new Uint8Array(bytes)[0]]];
      return new AudioBuffer({ length: Math.round((m.duration + 2 * m.guardSeconds) * 48000), sampleRate: 48000 });
    },
  });
  const engine = new AudioEngine({
    motorHandoff: true,
    createContext: () => ctx as unknown as AudioContext,
    fetchAsset: async id => new Uint8Array([ids.indexOf(id)]).buffer,
  });
  expect(await engine.unlock()).toBe(true);
  const sources = () => ctx.createBufferSource.mock.results.map(r => r.value).filter(s => connected.has(s));
  return { engine, ctx, connected, sources, loops: () => sources().filter(s => s.loop) };
}

it('reverses on the same two physical sources, retires stop transients and frees the borrowed slot', async () => {
  const { engine, ctx, loops, connected } = await liveEngine();
  engine.setPassive(true);
  const rig = loops()[0];
  ctx.currentTime = 1;
  engine.startHold();
  const drill = loops()[1];
  expect(loops()).toEqual([rig, drill]);
  ctx.currentTime = 1.04;
  engine.endHold();
  ctx.currentTime = 1.0401;
  engine.startHold();
  engine.setPassive(true);
  expect(loops()).toEqual([rig, drill]);
  const pending = engine.diagnostics();
  expect(pending.transfer?.phase).toBeCloseTo(0.49875, 12);
  expect(pending.events.filter(e => e.id === 'drill_start' && e.action === 'play')).toHaveLength(1);
  expect(pending.events.filter(e => e.action === 'reverse')).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(100);
  expect(loops()).toEqual([rig, drill]); // stalled audio clock
  ctx.currentTime = 1.2;
  await vi.advanceTimersByTimeAsync(90);
  expect(loops()).toEqual([drill]);
  expect(rig.stop).toHaveBeenCalledOnce();
  engine.endHold();
  ctx.currentTime = 1.29;
  expect(engine.diagnostics()).toMatchObject({ loops: ['passive_rig'], transfer: undefined });
  expect(drill.stop).toHaveBeenCalledOnce();
  await engine.dispose();
  expect(connected.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds connected physical sources and protects the shared motor under priority pressure', async () => {
  const { engine, ctx, sources, loops } = await liveEngine();
  engine.setPassive(true);
  ctx.currentTime = 1;
  for (const id of ['debris_01', 'rock_crunch_01', 'rock_crunch_02', 'rock_crunch_03',
    'rock_crunch_04', 'ui_primary', 'ui_secondary', 'ui_tab'] as const) engine.audition(id);
  expect(sources()).toHaveLength(9);
  ctx.currentTime += 0.01;
  engine.startHold();
  expect(loops()).toHaveLength(2);
  expect(engine.diagnostics().transfer?.target).toBe('drill_loop');
  for (const id of ['upgrade_success', 'upgrade_max', 'offline_collect', 'sync_success'] as const) {
    ctx.currentTime += 0.0002;
    engine.audition(id);
    expect(sources().length).toBeLessThanOrEqual(10);
    expect(engine.diagnostics().voices).toBe(sources().length);
  }
  expect(engine.diagnostics().events.at(-1)).toMatchObject({ id: 'sync_success', action: 'play' });
  ctx.currentTime = 1.05;
  expect(engine.diagnostics().voices).toBe(9);
  expect(loops()).toHaveLength(2);
  ctx.currentTime = 1.1;
  for (const id of ['robot_happy', 'robot_wakeup', 'robot_sleepy', 'debris_02'] as const) engine.audition(id);
  expect(engine.diagnostics().voices).toBe(9);
  expect(loops()).toHaveLength(1);
  await engine.dispose();
});

it.each(['suspended', 'interrupted'])('forgets manual work during a %s context and restores eligible passive state', async state => {
  const { engine, ctx, loops, connected } = await liveEngine();
  engine.setPassive(true);
  ctx.currentTime = 0.75;
  engine.startHold();
  ctx.currentTime = 0.79;
  ctx.state = state;
  ctx.dispatchEvent(new Event('statechange'));
  expect(engine.ready).toBe(false);
  expect(engine.diagnostics()).toMatchObject({ voices: 0, loops: [], transfer: undefined });
  expect(vi.getTimerCount()).toBe(0);
  ctx.state = 'running';
  ctx.dispatchEvent(new Event('statechange'));
  expect(engine.ready).toBe(true);
  expect(engine.diagnostics().loops).toEqual(['passive_rig']);
  engine.setPreferences({ masterMuted: true });
  expect(engine.diagnostics().loops).toEqual([]);
  ctx.currentTime = 1;
  engine.setPreferences({ masterMuted: false });
  expect(engine.diagnostics().loops).toEqual(['passive_rig']);
  engine.setOwned(false);
  ctx.currentTime = 2;
  expect(engine.diagnostics().voices).toBe(0);
  expect(loops()).toHaveLength(0);
  await engine.dispose();
  ctx.dispatchEvent(new Event('statechange'));
  expect(connected.size).toBe(0);
});
