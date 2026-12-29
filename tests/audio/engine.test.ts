import { GameplayAudio } from '../../src/audio/gameplay';
import { useGameStore } from '../../src/stores/gameStore';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioEngine, manifest, type SoundId } from '../../src/audio';

const ids = Object.keys(manifest) as SoundId[];
const engines: AudioEngine[] = [];

class Samples {
  sampleRate = 48_000;
  numberOfChannels = 1;
  length: number;
  constructor(options: AudioBufferOptions) { this.length = options.length; }
  get duration() { return this.length / this.sampleRate; }
  getChannelData() { return new Float32Array(this.length); }
}

class Param {
  value = 1;
  cancelAndHoldAtTime() {}
  setValueCurveAtTime() {}
  setValueAtTime(value: number) { this.value = value; return this; }
  linearRampToValueAtTime(value: number) { this.value = value; return this; }
}

// Observe connections and scheduled times. Rendering is verified separately in Chromium.
function fixture(motorHandoff = false) {
  const connected = new Set<object>();
  function node<T extends object>(fields: T) {
    return Object.assign(fields, {
      connect(destination: object) { connected.add(this); return destination; },
      disconnect() { connected.delete(this); },
    });
  }
  const ctx = {
    currentTime: 0, sampleRate: 48_000, state: 'suspended', destination: {},
    resume: vi.fn(async () => { ctx.state = 'running'; }),
    suspend: vi.fn(async () => { ctx.state = 'suspended'; }),
    close: vi.fn(async () => { ctx.state = 'closed'; }),
    createGain: vi.fn(() => node({ gain: new Param() })),
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBiquadFilter: vi.fn(() => node({ Q: {}, frequency: new Param() })),
    createStereoPanner: () => node({ pan: {} }),
    createBufferSource: vi.fn(() => node({
      playbackRate: new Param(), loop: false, onended: null as (() => void) | null,
      start: vi.fn(), stop: vi.fn(),
    })),
    decodeAudioData: vi.fn(async (bytes: ArrayBuffer) => {
      const { duration, guardSeconds } = manifest[ids[new Uint8Array(bytes)[0]]];
      return new AudioBuffer({
        length: Math.round((duration + guardSeconds * 2) * ctx.sampleRate),
        sampleRate: ctx.sampleRate,
      });
    }),
  };
  const createContext = vi.fn(() => ctx as unknown as AudioContext);
  const fetchAsset = vi.fn(async (id: SoundId, _url: string, _signal: AbortSignal) =>
    new Uint8Array([ids.indexOf(id)]).buffer);
  const engine = new AudioEngine({ seed: 42, createContext, fetchAsset, motorHandoff });
  engines.push(engine);
  const source = (index: number) => ctx.createBufferSource.mock.results.at(index)!.value;
  const gain = (index: number) => ctx.createGain.mock.results.at(index)!.value.gain;
  const inspect = () => engine.diagnostics();
  return { engine, ctx, createContext, fetchAsset, connected, inspect, source, gain };
}

const success = { receipts: [
  { submissionId: 'contribution', acceptedRawPower: 10, acceptedDeltaMeters: 1, alreadyApplied: false },
] };

beforeEach(() => {
  vi.stubGlobal('AudioBuffer', Samples);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
});

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('defers work to a gesture and shares the context and decoded buffers across unlocks', async () => {
  const { engine, createContext, fetchAsset, ctx, inspect } = fixture();
  engine.acceptedDig();
  engine.startHold();
  engine.cue('ui_primary');
  expect(inspect()).toMatchObject({ state: 'locked', played: 0 });
  expect(createContext).not.toHaveBeenCalled();
  expect(fetchAsset).not.toHaveBeenCalled();
  const first = engine.unlock();
  expect(ctx.resume).toHaveBeenCalledOnce(); // still on the gesture stack
  expect(engine.unlock()).toBe(first);
  expect(await first).toBe(true);
  expect(await engine.unlock()).toBe(true);
  expect(createContext).toHaveBeenCalledOnce();
  expect(fetchAsset).toHaveBeenCalledTimes(30);
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(30);
  const frames = ids.reduce((total, id) => total + Math.round(48_000 * manifest[id].duration), 0);
  expect(inspect()).toMatchObject({ state: 'running', cached: 30, bytes: frames * 4, played: 0 });
});

it('stays silent on unsupported or blocked audio and retries resume on the next gesture', async () => {
  const { engine, ctx, createContext, fetchAsset, inspect } = fixture();
  createContext.mockImplementationOnce(() => { throw new Error('Web Audio unavailable'); });
  expect(await engine.unlock()).toBe(false);
  ctx.resume.mockRejectedValueOnce(new Error('NotAllowedError'));
  expect(await engine.unlock()).toBe(false);
  engine.cue('ui_primary');
  expect(fetchAsset).not.toHaveBeenCalled();
  expect(await engine.unlock()).toBe(true);
  expect(createContext).toHaveBeenCalledTimes(2);
  expect(inspect().played).toBe(0);
});

it('recovers a completely blocked preload on the same context and shares the retry', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, createContext, fetchAsset, inspect } = fixture();
  const load = fetchAsset.getMockImplementation()!;
  fetchAsset.mockRejectedValue(new Error('offline'));
  expect(await engine.unlock()).toBe(false);
  expect(fetchAsset).toHaveBeenCalledTimes(30);
  expect(inspect().cached).toBe(0);
  expect(inspect().failed).toHaveLength(30);
  engine.cue('ui_primary');

  let fromLoader: Promise<boolean> | undefined;
  fetchAsset.mockImplementation(load).mockImplementationOnce((...args) => {
    fromLoader = engine.unlock();
    return load(...args);
  });
  const retry = engine.unlock();
  expect(engine.unlock()).toBe(retry);
  expect(await retry).toBe(true);
  expect(fromLoader).toBe(retry);
  expect(inspect()).toMatchObject({ cached: 30, failed: [], played: 0 });
  expect(await engine.unlock()).toBe(true);
  expect(fetchAsset.mock.calls.slice(30).map(([id]) => id).sort()).toEqual([...ids].sort());
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(30);
  expect(createContext).toHaveBeenCalledOnce();
  engine.cue('ui_primary');
  expect(inspect().played).toBe(1);
});

it('retries only network and decode failures and keeps working buffers playable', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, fetchAsset, inspect, source } = fixture();
  fetchAsset.mockRejectedValueOnce(new Error('404'));
  ctx.decodeAudioData.mockRejectedValueOnce(new Error('bad AAC'));
  expect(await engine.unlock()).toBe(true);
  expect(inspect().cached).toBe(28);
  const { failed } = inspect();
  expect(failed).toHaveLength(2);
  for (const id of failed) engine.audition(id);
  expect(inspect()).toMatchObject({ played: 0, dropped: 2 });
  engine.cue('offline_collect');
  expect(inspect().played).toBe(1);
  const retained = source(-1).buffer;
  expect(await engine.unlock()).toBe(true);
  expect(fetchAsset.mock.calls.slice(30).map(([id]) => id).sort()).toEqual(failed.sort());
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(31);
  expect(inspect()).toMatchObject({ cached: 30, failed: [], played: 1 });
  ctx.currentTime = 1;
  engine.cue('offline_collect');
  expect(inspect().played).toBe(2);
  expect(source(-1).buffer).toBe(retained);
});

it('limits unavailable sounds to one attempt per deliberate unlock and stays silent', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, createContext, fetchAsset, inspect } = fixture();
  fetchAsset.mockRejectedValue(new Error('offline'));
  for (let attempt = 1; attempt <= 3; attempt++) {
    expect(await engine.unlock()).toBe(false);
    engine.cue('ui_primary');
    engine.setVisible(false);
    engine.setVisible(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchAsset).toHaveBeenCalledTimes(30 * attempt);
    expect(new Set(fetchAsset.mock.calls.slice(-30).map(([id]) => id)).size).toBe(30);
    expect(inspect().failed).toHaveLength(30);
    expect(inspect()).toMatchObject({ cached: 0, played: 0, voices: 0 });
  }
  expect(warn).toHaveBeenCalledTimes(30);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  expect(createContext).toHaveBeenCalledOnce();
});

it.each(['fetch', 'decode'])('discards a late %s after disposal during retry', async stage => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, createContext, fetchAsset, connected, inspect } = fixture();
  fetchAsset.mockRejectedValueOnce(new Error('offline'));
  expect(await engine.unlock()).toBe(true);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  async function pause<T>(result: Promise<T>) {
    started.resolve();
    await gate.promise;
    return result;
  }
  if (stage === 'fetch') {
    const load = fetchAsset.getMockImplementation()!;
    fetchAsset.mockImplementationOnce((...args) => pause(load(...args)));
  } else {
    const decode = ctx.decodeAudioData.getMockImplementation()!;
    ctx.decodeAudioData.mockImplementationOnce(bytes => pause(decode(bytes)));
  }
  const retry = engine.unlock();
  await Promise.race([started.promise, retry]);
  expect(fetchAsset).toHaveBeenCalledTimes(31);
  expect(engine.unlock()).toBe(retry);
  await engine.dispose();
  expect(fetchAsset.mock.calls[30][2].aborted).toBe(true);
  gate.resolve();
  expect(await retry).toBe(false);
  expect(await engine.unlock()).toBe(false);
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(stage === 'fetch' ? 29 : 30);
  expect(inspect()).toMatchObject({ state: 'closed', cached: 0, failed: [], voices: 0 });
  expect(connected.size).toBe(0);
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(createContext).toHaveBeenCalledOnce();
});

it('keeps the audible impact sequence non-repeating with a missing variant', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, fetchAsset, inspect } = fixture();
  fetchAsset.mockImplementation(async id => {
    if (id === 'dig_impact_02') throw new Error('missing variant');
    return new Uint8Array([ids.indexOf(id)]).buffer;
  });
  await engine.unlock();
  let previous;
  for (let n = 0; n < 100; n++) {
    ctx.currentTime = n / 6;
    engine.acceptedDig();
    const impact = inspect().events.findLast(e => e.id.startsWith('dig_impact_'));
    expect(impact).toMatchObject({ action: 'play', time: ctx.currentTime });
    expect(impact?.id).not.toBe(previous);
    expect(impact?.id).not.toBe('dig_impact_02');
    previous = impact?.id;
  }
  expect(inspect().events).toHaveLength(64);
});

it.each([false, true])('never replays pending taps after a slow decode (dispose = %s)', async dispose => {
  const { engine, ctx, inspect, fetchAsset, connected } = fixture();
  const decoding = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<AudioBuffer>();
  ctx.decodeAudioData.mockImplementationOnce(() => {
    decoding.resolve();
    return gate.promise;
  });
  const unlocked = engine.unlock();
  await decoding.promise;
  const first = fetchAsset.mock.calls[0];
  expect(first[0]).toBe('ui_primary');
  engine.cue('ui_primary');
  if (dispose) await engine.dispose();
  gate.resolve(new AudioBuffer({ length: 4080, sampleRate: 48_000 }));
  expect(await unlocked).toBe(!dispose);
  expect(first[2].aborted).toBe(dispose);
  expect(inspect()).toMatchObject({ cached: dispose ? 0 : 30, played: 0 });
  if (dispose) expect(connected.size).toBe(0);
  else {
    engine.cue('ui_primary');
    expect(inspect().played).toBe(1);
  }
});

it('enforces authored cooldown and per-sound polyphony and releases ended nodes', async () => {
  const { engine, ctx, source, inspect, connected } = fixture();
  await engine.unlock();
  const buses = connected.size;
  engine.cue('ui_tab');
  engine.cue('ui_tab');
  expect(inspect().events.at(-1)?.action).toBe('cooldown');
  ctx.currentTime = 0.075;
  engine.cue('ui_tab');
  expect(inspect().events.at(-1)?.action).toBe('busy');
  source(0).onended();
  expect(connected.size).toBe(buses);
  engine.cue('ui_tab');
  expect(inspect()).toMatchObject({ voices: 1, played: 2, dropped: 2 });
});

it('protects both beds, drops equal priority and releases the weakest dynamic voice before sync', async () => {
  const { engine, ctx, inspect, source } = fixture();
  await engine.unlock();
  engine.setPassive(true);
  engine.audition('drill_loop');
  for (const id of ['debris_01', 'rock_crunch_01', 'rock_crunch_02', 'rock_crunch_03',
    'rock_crunch_04', 'ui_primary', 'ui_secondary', 'ui_tab'] as const) engine.audition(id);
  expect(inspect().voices).toBe(10);
  ctx.currentTime = 0.01;
  engine.audition('debris_02');
  expect(inspect().events.at(-1)?.action).toBe('priority');
  engine.finishSync(engine.beginSync('manual'), success);
  expect(inspect().events.slice(-2)).toMatchObject([
    { id: 'debris_01', action: 'retired' },
    { id: 'sync_success', action: 'play', gainDb: manifest.sync_success.gainDb },
  ]);
  const stop = source(2).stop.mock.calls[0][0];
  expect(stop).toBeGreaterThan(ctx.currentTime);
  expect(source(-1).start.mock.calls[0][0]).toBeGreaterThanOrEqual(stop);
  source(2).onended();
  expect(inspect()).toMatchObject({ voices: 10, loops: ['drill_loop', 'passive_rig'] });
});

it('applies automatic attenuation once, followed by separate SFX and master gains', async () => {
  const { engine, gain } = fixture();
  await engine.unlock();
  expect([gain(0).value, gain(1).value, gain(2).value]).toEqual([1, 1, 1]);
  engine.setPreferences({ masterVolume: 0.4, sfxVolume: 0.7 });
  engine.finishSync(engine.beginSync('auto'), success);
  expect(gain(-1).value).toBeCloseTo(10 ** ((manifest.sync_success.gainDb - 8) / 20));
  expect([gain(1).value, gain(2).value]).toEqual([0.7, 0.4]);
});

it('cancels a pending motor, permits rapid restart and keeps a single ducked passive bed', async () => {
  const { engine, ctx, inspect, source, gain } = fixture();
  engine.setPassive(true);
  await engine.unlock();
  engine.setPassive(true);
  engine.startHold();
  engine.startHold();
  expect(inspect()).toMatchObject({ voices: 3, loops: ['drill_loop', 'passive_rig'] });
  expect(source(2).start).toHaveBeenCalledWith(0.29);
  expect(gain(0).value).toBeLessThan(1);
  ctx.currentTime = 0.05;
  engine.endHold(false);
  expect(source(2).stop).toHaveBeenCalledWith(0.05);
  expect(gain(0).value).toBe(1);
  engine.startHold();
  expect(source(-1)).toMatchObject({ loop: true, loopStart: 0, loopEnd: 4, playbackRate: { value: 1 } });
  ctx.currentTime = 1;
  engine.endHold();
  engine.endHold();
  expect(inspect().loops).toEqual(['passive_rig']);
  expect(inspect().events.filter(e => e.id === 'passive_rig')).toHaveLength(1);
  expect(inspect().events.filter(e => e.id.startsWith('drill_stop_'))).toHaveLength(1);
  engine.setPassive(false);
  expect(inspect().loops).toEqual([]);
});

it.each([false, true])('reconciles a late motor only while still held (released = %s)', async released => {
  const { engine, fetchAsset, ctx, inspect } = fixture();
  const pending = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  fetchAsset.mockImplementation(async id => {
    if (id === 'drill_loop') {
      pending.resolve();
      await ready.promise;
    }
    return new Uint8Array([ids.indexOf(id)]).buffer;
  });
  const unlocked = engine.unlock();
  await pending.promise;
  engine.startHold();
  expect(inspect().loops).toEqual([]);
  ctx.currentTime = 0.5;
  if (released) engine.endHold();
  ready.resolve();
  await unlocked;
  expect(inspect().loops).toEqual(released ? [] : ['drill_loop']);
});

it('only emits impacts for accepted digs and returns to crisp taps after a hold', async () => {
  const { engine, ctx, inspect } = fixture();
  await engine.unlock();
  engine.startHold();
  ctx.currentTime = 12;
  expect(inspect().events.some(e => e.id.startsWith('dig_impact_'))).toBe(false);
  engine.acceptedDig();
  expect(ctx.createBiquadFilter.mock.results[0].value.frequency.value).toBe(4600);
  engine.orePickup();
  ctx.currentTime = 12.9;
  engine.orePickup();
  expect(inspect().events.filter(e => e.id.startsWith('ore_pickup_'))).toHaveLength(1);
  engine.endHold();
  engine.acceptedDig();
  expect(inspect().fatigue).toMatchObject({ seconds: 0, softening: 0 });
  expect(inspect().fatigue.offsetDb).toBeCloseTo(0);
  expect(ctx.createBiquadFilter).toHaveBeenCalledOnce();
});

it.each(['masterMuted', 'sfxMuted', 'masterVolume', 'sfxVolume', 'owner'])(
  'invalidates holds and callbacks across %s transitions', async key => {
    const { engine, inspect } = fixture();
    await engine.unlock();
    const token = engine.beginSync('manual');
    engine.startHold();
    const gate = (disabled: boolean) => key === 'owner'
      ? engine.setOwned(!disabled)
      : engine.setPreferences({ [key]: key.endsWith('Muted') ? disabled : Number(!disabled) });
    gate(true);
    const played = inspect().played;
    engine.acceptedDig();
    engine.startHold();
    engine.cue('ui_primary');
    gate(false);
    engine.finishSync(token, success);
    expect(inspect()).toMatchObject({ played, loops: [] });
    engine.cue('ui_primary');
    expect(inspect().played).toBe(played + 1);
  },
);

it('handles blur, page lifecycle, stale receipts, timer cancellation and repeated disposal', async () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', new EventTarget());
  const { engine, ctx, inspect, connected } = fixture();
  expect(await engine.unlock()).toBe(false);
  doc.hidden = false;
  engine.setVisible(true);
  await engine.unlock();
  engine.startHold();
  window.dispatchEvent(new Event('blur'));
  expect(inspect().loops).toEqual([]);
  const token = engine.beginSync('manual');
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(100);
  expect(ctx.state).toBe('suspended');
  const played = inspect().played;
  engine.cue('ui_primary');
  doc.hidden = false;
  window.dispatchEvent(new Event('pageshow'));
  engine.finishSync(token, success);
  expect(inspect()).toMatchObject({ state: 'running', played, loops: [] });
  window.dispatchEvent(new Event('pagehide'));
  await engine.dispose();
  await engine.dispose();
  expect(vi.getTimerCount()).toBe(0);
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(connected.size).toBe(0);
  expect(inspect()).toMatchObject({ state: 'closed', cached: 0, bytes: 0, voices: 0, events: [] });
  expect(await engine.unlock()).toBe(false);
});

it('resumes a pending touch-down activation on release without duplicating the preload', async () => {
  const { engine, ctx, fetchAsset, createContext } = fixture();
  const down = Promise.withResolvers<void>();
  ctx.resume.mockImplementationOnce(() => down.promise).mockImplementationOnce(async () => {
    ctx.state = 'running';
    down.resolve();
  });
  const activation = engine.unlock();
  expect(fetchAsset).not.toHaveBeenCalled();
  engine.resumeOnRelease();
  expect(engine.unlock()).toBe(activation);
  expect(await activation).toBe(true);
  engine.resumeOnRelease();
  expect(ctx.resume).toHaveBeenCalledTimes(2);
  expect(createContext).toHaveBeenCalledOnce();
  expect(fetchAsset).toHaveBeenCalledTimes(30);
});

it.each(['suspended', 'interrupted'])('silences a %s device and resumes only the current rig', async state => {
  const { engine, ctx, inspect, createContext } = fixture();
  const events = new EventTarget();
  Object.assign(ctx, { addEventListener: events.addEventListener.bind(events) });
  await engine.unlock();
  engine.setPassive(true);
  engine.startHold();
  const token = engine.beginSync('manual');
  ctx.state = state;
  events.dispatchEvent(new Event('statechange'));
  expect(inspect()).toMatchObject({ loops: [], voices: 0 });
  const played = inspect().played;
  ctx.state = 'running';
  events.dispatchEvent(new Event('statechange'));
  engine.finishSync(token, success);
  expect(inspect()).toMatchObject({ loops: ['passive_rig'], played: played + 1 });
  expect(createContext).toHaveBeenCalledOnce();
});

it.each([1, 4])('recovers %i permanently stalled fetches on a deliberate retry', async count => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, fetchAsset, createContext, inspect } = fixture();
  for (let i = 0; i < count; i++) fetchAsset.mockImplementationOnce(() => new Promise(() => {}));
  const first = engine.unlock();
  expect(engine.unlock()).toBe(first);
  await vi.advanceTimersByTimeAsync(120_000);
  const retry = engine.unlock();
  expect(fetchAsset).toHaveBeenCalledTimes(30);
  expect(fetchAsset.mock.calls[0][2].aborted).toBe(true);
  expect(inspect().cached).toBe(30 - count);
  expect(retry).not.toBe(first);
  expect(engine.unlock()).toBe(retry);
  await retry;
  expect(inspect().cached).toBe(30);
  expect(fetchAsset).toHaveBeenCalledTimes(30 + count);
  expect(createContext).toHaveBeenCalledOnce();
});

it.each(['interrupted', 'suspended', 'passive', 'release', 'transfer', 'mute', 'hidden', 'complete', 'blocked'])(
  'handles sustained motor interruption with %s', async scenario => {
    const { engine, ctx, inspect } = fixture(true);
    const state = scenario === 'suspended' ? scenario : 'interrupted';
    const events = new EventTarget();
    Object.assign(ctx, { addEventListener: events.addEventListener.bind(events) });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false, querySelector: () => null }));
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
    const audio = new GameplayAudio(() => engine);
    const original = useGameStore.getState();
    useGameStore.setState({ hydrated: true, isSecondaryTab: false, droneLevel: scenario === 'passive' ? 1 : 0 });
    audio.simulation(true);
    const disconnect = audio.connect(useGameStore);
    audio.setBlocked(false);
    const change = (value: string) => {
      ctx.state = value;
      events.dispatchEvent(new Event('statechange'));
    };
    try {
      audio.guest();
      await engine.unlock();
      ctx.currentTime = 1;
      audio.dig(1);
      audio.sustain();
      expect(inspect().loops).toContain('drill_loop');
      change(state);
      expect(inspect().voices).toBe(0);
      if (scenario === 'release') audio.release();
      if (scenario === 'transfer') useGameStore.getState().setSecondaryTab(true);
      if (scenario === 'mute') audio.toggle();
      if (scenario === 'hidden') window.dispatchEvent(new Event('pagehide'));
      if (scenario === 'complete') useGameStore.getState().updateGlobalDepth(1e10);
      if (scenario === 'blocked') audio.setBlocked(true);
      change('running');
      expect(inspect().loops).not.toContain('drill_loop');
      if (scenario === 'passive') expect(inspect().loops).toEqual(['passive_rig']);
      if (scenario === 'release') {
        audio.dig(1);
        audio.sustain(true);
        expect(inspect().loops).toEqual([]);
        return;
      }
      const restart = vi.spyOn(engine, 'startHold');
      for (let i = 0; i < 6; i++) {
        ctx.currentTime += 0.167;
        audio.dig(1);
        audio.sustain();
      }
      if (['interrupted', 'suspended', 'passive'].includes(scenario)) {
        expect(inspect().loops).toEqual(['drill_loop']);
        expect(restart).toHaveBeenCalledOnce();
        change(state);
        change('running');
        ctx.currentTime += 0.2;
        audio.dig(1);
        audio.sustain();
        expect(restart).toHaveBeenCalledTimes(2);
        expect(inspect().voices).toBeLessThanOrEqual(10);
      } else expect(inspect().loops).toEqual([]);
    } finally {
      disconnect();
      audio.dispose();
      useGameStore.setState(original, true);
    }
  });

it.each(['fetch', 'body', 'decode'])('retires overdue %s and ignores its late result', async stage => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { ctx, createContext, fetchAsset } = fixture();
  const gate = Promise.withResolvers<ArrayBuffer>();
  const bytes = () => new Uint8Array([ids.indexOf('ui_primary')]).buffer;
  const request = vi.fn(async (url: string) => ({
    ok: true,
    arrayBuffer: async () => url.endsWith(manifest.ui_primary.file) && request.mock.calls.length <= 4
      ? gate.promise : new Uint8Array([ids.findIndex(id => url.endsWith(manifest[id].file))]).buffer,
  }));
  vi.stubGlobal('fetch', request);
  const engine = new AudioEngine({ createContext, fetchAsset: stage === 'body' ? undefined : fetchAsset });
  engines.push(engine);
  if (stage === 'fetch') fetchAsset.mockImplementationOnce(() => gate.promise);
  if (stage === 'decode') ctx.decodeAudioData.mockImplementationOnce(async () => {
    await gate.promise;
    return new AudioBuffer({ length: 1, sampleRate: 48_000 });
  });
  const pass = engine.unlock();
  await vi.advanceTimersByTimeAsync(10_001);
  await pass;
  expect(engine.diagnostics().cached).toBe(29);
  await engine.unlock();
  const result = engine.diagnostics();
  expect(result.cached).toBe(30);
  gate.resolve(bytes());
  await vi.advanceTimersByTimeAsync(1);
  expect(engine.diagnostics()).toEqual(result);
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(stage === 'decode' ? 31 : 30);
});

it('caps uncooperative decodes and frees the retry slot only when one settles', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { engine, ctx, fetchAsset, inspect } = fixture();
  const gate = Promise.withResolvers<AudioBuffer>();
  ctx.decodeAudioData.mockImplementationOnce(() => gate.promise);
  for (let i = 0; i < 8; i++) {
    if (i === 1) ctx.decodeAudioData.mockImplementationOnce(() => new Promise(() => {}));
    const attempt = engine.unlock();
    await vi.advanceTimersByTimeAsync(12_000);
    await attempt;
  }
  expect(fetchAsset).toHaveBeenCalledTimes(31);
  expect(inspect().cached).toBe(29);
  gate.resolve(new AudioBuffer({ length: 1, sampleRate: 48_000 }));
  await vi.advanceTimersByTimeAsync(0);
  await engine.unlock();
  expect(inspect().cached).toBe(30);
  expect(fetchAsset).toHaveBeenCalledTimes(32);
});

it('disposal settles a pending unlock even when the loader ignores cancellation', async () => {
  vi.useFakeTimers();
  const { engine, fetchAsset, inspect } = fixture();
  fetchAsset.mockImplementation(() => new Promise(() => {}));
  const pass = engine.unlock();
  await vi.advanceTimersByTimeAsync(0);
  await engine.dispose();
  expect(await pass).toBe(false);
  expect(fetchAsset).toHaveBeenCalledTimes(4);
  expect(fetchAsset.mock.calls.every(call => call[2].aborted)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  expect(inspect().cached).toBe(0);
});
