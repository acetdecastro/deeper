import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDrilling, fatigue, randomStream, shuffleBag } from '../../src/audio/drilling';
import { linear } from '../../src/audio/mixer';
import { normalize, preferenceKey, readPreferences, savePreferences } from '../../src/audio/preferences';
import { SyncPolicy, type SyncTrigger } from '../../src/audio/synchronization';

describe('Industrial Pixel drilling', () => {
  it('converts dB exactly once', () => {
    expect(linear(0)).toBe(1);
    expect(linear(-1.41)).toBeCloseTo(0.85, 3);
    expect(linear(-1.41 - 8)).toBeCloseTo(0.33846, 3);
    expect(linear(-6.5 - 4)).toBeCloseTo(0.29854, 4);
  });

  it('prevents repeats including on shuffle boundaries', () => {
    for (const seed of [0, 7, -1, 0xdeadbeef]) {
      const draw = shuffleBag([1, 2, 3, 4], randomStream(seed));
      const stream = Array.from({ length: 2000 }, draw);
      for (let i = 0; i < stream.length; i += 4) {
        expect(stream.slice(i, i + 4).sort()).toEqual([1, 2, 3, 4]);
      }
      expect(stream.some((n, i) => stream[i - 1] === n)).toBe(false);
    }
  });

  it('uses independent reproducible selection, probability and timbre streams', () => {
    const draw = createDrilling(12);
    const hits = Array.from({ length: 6000 }, () => draw(0));
    const impacts = hits.map(h => h[0]);
    const rocks = hits.flat().filter(h => h.id.startsWith('rock'));
    const debris = hits.flat().filter(h => h.id.startsWith('debris'));
    const bag = shuffleBag(['dig_impact_01', 'dig_impact_02', 'dig_impact_03', 'dig_impact_04'], randomStream(13));
    expect(impacts.map(h => h.id)).toEqual(Array.from({ length: hits.length }, bag));
    expect(rocks.length / hits.length).toBeCloseTo(0.62, 1);
    expect(debris.length / hits.length).toBeCloseTo(0.16, 1);
    expect(Math.abs(debris.filter(h => h.id === 'debris_01').length * 2 - debris.length)).toBeLessThan(2);
    expect(debris.every(h => Math.abs(h.pan!) <= 0.14)).toBe(true);
    for (const [family, pitch, lo, hi] of [[impacts, 0.65, -0.85, 0.55], [rocks, 0.85, -1.1, 0.7],
      [debris, 0.9, -1.3, 0.8]] as const) {
      expect(family.some((h, i) => h.id === family[i - 1]?.id)).toBe(false);
      expect(family.every(h => Math.abs(h.pitch) <= pitch && h.offsetDb >= lo && h.offsetDb <= hi)).toBe(true);
    }
    const repeat = createDrilling(12);
    expect(Array.from({ length: 50 }, () => repeat(0))).toEqual(hits.slice(0, 50));
  });

  it.each([
    [0, 0, 0], [3, 0, 0], [3.4, -0.75, 0], [3.8, -1.5, 0], [10, -1.5, 0],
    [10.225, -1.78125, 0.5], [10.6, -2.25, 1], [11.2, -3, 1],
    [13.775, -3, 0.5], [14, -3, 0], [23.9, -3, 0], [25, -3, 1], [28, -3, 0],
    [110, -3, 1], [120, -3, 0],
  ])('ramps and releases transient softening at %s seconds', (time, db, wet) => {
    expect(fatigue(time).offsetDb).toBeCloseTo(db);
    expect(fatigue(time).softening).toBeCloseTo(wet);
  });

  it('trims only the impact and restores the crisp response on release', () => {
    const clean = createDrilling(346), sustained = createDrilling(346);
    for (const time of [12, 16, 26, 0]) {
      const [base, ...other] = clean(0);
      const [treated, ...rest] = sustained(time);
      expect(rest).toEqual(other);
      expect(treated.id).toBe(base.id);
      expect(treated.pitch).toBe(base.pitch);
      expect(treated.offsetDb - base.offsetDb).toBeCloseTo(time === 0 ? 0 : time === 16 ? -3 : -3.8);
    }
  });
});

describe('server confirmations', () => {
  const receipt = (submissionId: string) => ({
    submissionId, acceptedRawPower: 12, acceptedDeltaMeters: 6, alreadyApplied: false,
  });
  const manual = { id: 'sync_success', offsetDb: 0 };
  const auto = { id: 'sync_success', offsetDb: -8 };
  it('emits once per operation and remembers every batch', () => {
    const policy = new SyncPolicy();
    const token = policy.begin('manual');
    const receipts = ['a', 'a', 'b', 'c'].map(receipt);
    expect(policy.finish(token, { receipts })).toEqual(manual);
    expect(policy.finish(token, { receipts: [receipt('d')] })).toBeUndefined();
    expect(policy.finish(policy.begin('auto'), { receipts })).toBeUndefined();
    expect(policy.finish(policy.begin('auto'), { receipts: [receipt('b'), receipt('d')] })).toEqual(auto);
  });
  it('fences stale callbacks, even with identical triggers or a new owner', () => {
    const policy = new SyncPolicy();
    const before = policy.begin('manual');
    const after = policy.begin('manual');
    const outcome = { receipts: [receipt('one')] };
    expect(policy.finish(before, outcome)).toBeUndefined();
    expect(policy.finish({ ...after }, outcome)).toBeUndefined();
    policy.invalidate();
    expect(policy.finish(after, outcome)).toBeUndefined();
    expect(policy.finish(new SyncPolicy().begin('manual'), outcome)).toBeUndefined();
  });
  it('suppresses zero progress, malformed receipts, server replays and empty operations', () => {
    for (const patch of [{ submissionId: '' }, { alreadyApplied: true }, { acceptedRawPower: 0 },
      { acceptedDeltaMeters: 0 }, { acceptedDeltaMeters: NaN }, { acceptedRawPower: -1 }]) {
      const policy = new SyncPolicy();
      const token = policy.begin('manual');
      expect(policy.finish(token, { receipts: [{ ...receipt('a'), ...patch }] })).toBeUndefined();
      expect(policy.finish(policy.begin('manual'), { receipts: [] })).toBeUndefined();
    }
  });
  it('honors server replay status beyond the local 128-ID window', () => {
    const policy = new SyncPolicy();
    for (let i = 0; i < 512; i++) {
      expect(policy.finish(policy.begin('auto'), { receipts: [receipt(String(i))] })).toEqual(auto);
    }
    expect(policy.finish(policy.begin('manual'), {
      receipts: [{ ...receipt('0'), alreadyApplied: true }],
    })).toBeUndefined();
  });
  it('consumes confirmations suppressed by breakthrough and background priority', () => {
    const policy = new SyncPolicy();
    const a = receipt('a'), b = receipt('b');
    expect(policy.finish(policy.begin('manual'), { receipts: [a], breakthrough: true })).toBeUndefined();
    expect(policy.finish(policy.begin('background'), { receipts: [b] })).toBeUndefined();
    expect(policy.finish(policy.begin('manual'), { receipts: [a, b] })).toBeUndefined();
  });
  it('requires explicit manual failure and prefers confirmed partial success', () => {
    const policy = new SyncPolicy();
    const failed = { receipts: [], failed: true };
    const triggers: SyncTrigger[] = ['auto', 'first_session', 'offline_return', 'network_recovery'];
    for (const trigger of triggers) {
      expect(policy.finish(policy.begin(trigger), failed)).toBeUndefined();
      expect(policy.finish(policy.begin(trigger), { receipts: [receipt(trigger)] })).toEqual(auto);
    }
    expect(policy.finish(policy.begin('manual'), failed)).toEqual({ id: 'sync_unavailable', offsetDb: 0 });
    expect(policy.finish(policy.begin('manual'), { receipts: [receipt('partial')], failed: true })).toEqual(manual);
  });
});

describe('browser audio preferences', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('clamps volumes and accepts only actual booleans and finite numbers', () => {
    expect(normalize({
      masterVolume: -3, sfxVolume: 9, musicVolume: Infinity,
      masterMuted: 'true', sfxMuted: true, musicMuted: null, uid: 'ignored',
    })).toEqual({
      masterVolume: 0, sfxVolume: 1, musicVolume: 1, masterMuted: false, sfxMuted: true, musicMuted: false,
    });
    const p = normalize({ musicMuted: true, sfxVolume: 0.2 });
    expect(normalize({ sfxVolume: NaN, musicMuted: 0 }, p)).toEqual(p);
  });
  it('uses just the versioned audio key and recovers from corruption', () => {
    const storage = { getItem: vi.fn().mockReturnValue('{bad'), setItem: vi.fn() };
    vi.stubGlobal('localStorage', storage);
    expect(readPreferences()).toEqual(normalize(null));
    const p = normalize({ musicVolume: 0.7, masterMuted: true });
    savePreferences(p);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(preferenceKey, JSON.stringify(p));
    storage.getItem.mockReturnValue(JSON.stringify(p));
    expect(readPreferences()).toEqual(p);
  });
  it('survives blocked storage and quota errors', () => {
    const fail = () => { throw Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
    expect(readPreferences()).toEqual(normalize(null));
    expect(() => savePreferences(normalize(null))).not.toThrow();
  });
});
