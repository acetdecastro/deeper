import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameplayAudio } from '../../src/audio/gameplay';
import { AudioEngine } from '../../src/audio/engine';
import { SyncPolicy } from '../../src/audio/synchronization';
import { EARTH_TOTAL_DEPTH_METERS, MAX_SYNC_RAW_POWER } from '../../src/game/config';
import { getEquipmentLevel } from '../../src/game/economy/upgrades';
import type { UpgradeId } from '../../src/game/types';
import { useGameStore as store, type SyncContributionsOptions } from '../../src/stores/gameStore';

const state = store.getState;
const auth = async () => ({ uid: 'miner', idToken: 'fixture' });
const storage = { getItem: () => null, setItem: vi.fn() } as unknown as Storage;
let disconnect: () => void;
let audio: GameplayAudio;

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    hidden: false, querySelector: vi.fn(() => null),
  }));
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  store.setState({ ...store.getInitialState(), hydrated: true, playerUid: 'miner', isSecondaryTab: false });
});

afterEach(() => {
  disconnect?.();
  audio?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  // Keep the real ownership, preference and receipt policies. Simulate an
  // available device and collect the final decisions before mixing.
  const engine = new AudioEngine();
  const unlock = vi.spyOn(engine, 'unlock').mockResolvedValue(true);
  const dig = vi.spyOn(engine, 'acceptedDig');
  const ore = vi.spyOn(engine, 'orePickup');
  const hold = vi.spyOn(engine, 'startHold').mockReturnValue(true);
  const release = vi.spyOn(engine, 'endHold');
  const passive = vi.spyOn(engine, 'setPassive');
  const cue = vi.spyOn(engine, 'cue');
  const connected = vi.spyOn(engine, 'connectionRestored');
  const dispose = vi.spyOn(engine, 'dispose');
  const policy = new SyncPolicy();
  const sounds = vi.fn();
  vi.spyOn(engine, 'beginSync').mockImplementation(trigger => policy.begin(trigger));
  const finish = vi.spyOn(engine, 'finishSync').mockImplementation((operation, outcome) => {
    const result = policy.finish(operation, outcome);
    if (result) sounds(result);
  });
  const create = vi.fn(() => engine);
  audio = new GameplayAudio(create);
  disconnect = audio.connect(store);
  audio.setBlocked(false);
  audio.guest();
  return { engine, create, unlock, dig, ore, hold, release, passive, cue, connected, dispose, sounds, finish };
}

it('uses actual store awards, including the burst limiter and secondary rejection', () => {
  const { dig, ore } = setup();
  vi.spyOn(performance, 'now').mockReturnValue(100);
  for (let i = 0; i < 12; i++) audio.dig(state().dig());
  expect(dig).toHaveBeenCalledTimes(3);
  expect(ore).toHaveBeenCalledTimes(3);
  expect(state().ore).toBe(3);
  state().setSecondaryTab(true);
  audio.dig(state().dig());
  audio.dig(1);
  expect(dig).toHaveBeenCalledTimes(3);
});

it('starts once for sustained work and lets an immediate re-press reverse the release', () => {
  const { hold, release } = setup();
  vi.spyOn(performance, 'now').mockReturnValue(10);
  audio.sustain(true);
  expect(hold).not.toHaveBeenCalled();
  audio.sustain();
  audio.sustain();
  expect(hold).toHaveBeenCalledOnce();
  audio.release();
  audio.release();
  expect(release).toHaveBeenCalledOnce();
  vi.mocked(performance.now).mockReturnValue(50);
  audio.sustain(true);
  expect(hold).toHaveBeenCalledTimes(2);
  audio.release();
  vi.mocked(performance.now).mockReturnValue(200);
  audio.sustain(true);
  expect(hold).toHaveBeenCalledTimes(2);
});

it('requires active simulation, positive generation, visibility, ownership and unfinished work', () => {
  const { passive, dig, release } = setup();
  store.setState({ droneLevel: 1 });
  expect(passive).not.toHaveBeenCalledWith(true);
  audio.simulation(true);
  for (let i = 0; i < 20; i++) state().tick(0.2);
  expect(passive.mock.calls.filter(([active]) => active)).toHaveLength(1);
  for (const pause of [
    (value: boolean) => audio.setBlocked(value),
    (value: boolean) => state().setSecondaryTab(value),
    (value: boolean) => window.dispatchEvent(new Event(value ? 'pagehide' : 'pageshow')),
    (value: boolean) => audio.simulation(!value),
  ]) {
    pause(true);
    expect(passive).toHaveBeenLastCalledWith(false);
    pause(false);
    expect(passive).toHaveBeenLastCalledWith(true);
  }
  audio.sustain();
  state().updateGlobalDepth(EARTH_TOTAL_DEPTH_METERS);
  expect(release).toHaveBeenCalledWith(false);
  expect(passive).toHaveBeenLastCalledWith(false);
  audio.dig(1);
  expect(dig).not.toHaveBeenCalled();
});

it('mutes immediately, restores the user mix and honors browser preferences after remount', () => {
  const { engine, create, dispose } = setup();
  const notify = vi.fn();
  const unsubscribe = audio.subscribe(notify);
  audio.toggle();
  expect(engine.preferences.masterMuted).toBe(true);
  expect(audio.enabled()).toBe(false);
  audio.toggle();
  expect(audio.enabled()).toBe(true);
  expect(notify).toHaveBeenCalledTimes(2);
  unsubscribe();
  disconnect();
  disconnect = audio.connect(store);
  audio.setBlocked(false);
  audio.guest();
  expect(create).toHaveBeenCalledOnce();
  audio.dispose();
  audio.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('shares pending unlocks, ignores synthetic gestures and permits another deliberate attempt', async () => {
  const { unlock } = setup();
  audio.guest();
  expect(unlock).toHaveBeenCalledOnce();
  await Promise.resolve();
  unlock.mockResolvedValue(false);
  const click = () => document.dispatchEvent(Object.assign(new Event('keydown'), { key: ' ' }));
  // Synthetic gestures must not create a browser activation.
  click();
  expect(unlock).toHaveBeenCalledOnce();
  audio.guest();
  await Promise.resolve();
  expect(unlock).toHaveBeenCalledTimes(2);
});

it('keeps rejected and failed-save upgrades quiet, with separate success and cap cues', () => {
  const { cue } = setup();
  const buy = (id: UpgradeId, target = storage) => {
    const before = getEquipmentLevel(state(), id);
    if (state().purchaseUpgrade(id, target)) audio.purchased(id, before);
  };
  buy('drill');
  expect(cue).not.toHaveBeenCalled();
  store.setState({ ore: 1_000_000 });
  for (const id of ['drill', 'drone', 'capacitor'] as const) buy(id);
  expect(cue.mock.calls).toEqual(Array(3).fill(['upgrade_success']));
  store.setState({ capacitorLevel: 4 });
  buy('capacitor');
  buy('capacitor');
  audio.purchased('capacitor', 4); // duplicate delivery of the same purchase
  audio.purchased('capacitor', 5);
  expect(cue).toHaveBeenLastCalledWith('upgrade_max');
  buy('drill', { ...storage, setItem() { throw Error('quota'); } });
  expect(state().saveError).toBeTruthy();
  expect(cue).toHaveBeenCalledTimes(4);
});

it('recognizes positive offline earnings only on dismissal and actual connection recovery', () => {
  const { cue, connected } = setup();
  audio.collected(0);
  expect(cue).not.toHaveBeenCalled();
  audio.collected(15);
  expect(cue).toHaveBeenCalledExactlyOnceWith('offline_collect');
  state().setConnectionStatus('connected');
  expect(connected).not.toHaveBeenCalled();
  state().setConnectionStatus('offline');
  state().setConnectionStatus('connected');
  state().setConnectionStatus('connected');
  expect(connected).toHaveBeenCalledOnce();
});

function receipt(id: string, power: number, patch: object = {}) {
  return Response.json({
    ok: true, submissionId: id, acceptedRawPower: power, acceptedDeltaMeters: power,
    alreadyApplied: false, world: { total_depth_meters: power }, ...patch,
  });
}

function sync(options: SyncContributionsOptions = {}) {
  let n = 0;
  return state().syncContributions(auth, {
    storage, observe: audio.observeSync, generateId: () => 'batch-' + ++n,
    sleepFn: async () => {}, fetchImpl: async () => receipt('batch-1', 15), ...options,
  });
}

it.each(['manual', 'auto', 'first_session', 'network_recovery', 'offline_return', 'background'] as const)(
  'observes a settled %s sync without a player snapshot', async trigger => {
    const { sounds } = setup();
    store.setState({ pendingRawPower: 15.5 });
    const late = Promise.withResolvers<Response>();
    const pending = sync({ trigger, fetchImpl: () => late.promise });
    expect(sounds).not.toHaveBeenCalled();
    late.resolve(receipt('batch-1', 15));
    await pending;
    expect(state().pendingRawPower).toBe(0.5);
    if (trigger === 'background') expect(sounds).not.toHaveBeenCalled();
    else expect(sounds).toHaveBeenCalledExactlyOnceWith({
      id: 'sync_success', offsetDb: trigger === 'manual' ? 0 : -8,
    });
  },
);

it('groups sequential settled batches, including a null player, before the optional profile read', async () => {
  const { sounds, finish } = setup();
  store.setState({ pendingRawPower: MAX_SYNC_RAW_POWER + 15.5 });
  await sync({ fetchImpl: async (_, init) => {
    const { submissionId, rawPower } = JSON.parse(String(init?.body));
    expect(sounds).not.toHaveBeenCalled();
    return receipt(submissionId, rawPower, { player: null });
  } });
  expect(state().pendingRawPower).toBe(0.5);
  expect(finish).toHaveBeenCalledOnce();
  expect(finish.mock.calls[0][1].receipts).toHaveLength(2);
  expect(sounds).toHaveBeenCalledExactlyOnceWith({ id: 'sync_success', offsetDb: 0 });
});

it.each([{ alreadyApplied: true }, { acceptedDeltaMeters: 0 }])(
  'keeps a replay or a zero-meter settlement silent (%o)', async patch => {
    const { sounds } = setup();
    store.setState({ pendingRawPower: 15.5 });
    await sync({ fetchImpl: async () => receipt('batch-1', 15, patch) });
    expect(sounds).not.toHaveBeenCalled();
  },
);

it('keeps a failed manual submission for retry and suppresses a confirmed server replay', async () => {
  const { sounds } = setup();
  store.setState({ pendingRawPower: 15.5 });
  await sync({ fetchImpl: async () => new Response(null, { status: 503 }) });
  expect(state().unresolvedSubmission?.submissionId).toBe('batch-1');
  expect(sounds).toHaveBeenCalledExactlyOnceWith({ id: 'sync_unavailable', offsetDb: 0 });
  await sync({ fetchImpl: async () => receipt('batch-1', 15, { alreadyApplied: true }) });
  expect(state().unresolvedSubmission).toBeNull();
  expect(state().pendingRawPower).toBe(0.5);
  expect(sounds).toHaveBeenCalledOnce();
});

it.each(['identity', 'ownership', 'dispose'] as const)('drops a late receipt after %s change', async reason => {
  const { sounds } = setup();
  store.setState({ pendingRawPower: 15.5 });
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<Response>();
  const pending = sync({ fetchImpl: () => { started.resolve(); return late.promise; } });
  await started.promise;
  if (reason === 'identity') state().setPlayerUid('new');
  if (reason === 'ownership') {
    state().setSecondaryTab(true);
    state().setSecondaryTab(false);
  }
  if (reason === 'dispose') audio.dispose();
  late.resolve(receipt('batch-1', 15));
  await pending;
  expect(sounds).not.toHaveBeenCalled();
});

it('settles normally if the optional observer throws on either side of the network wait', async () => {
  setup();
  const fail = () => { throw Error('unavailable'); };
  for (const observe of [fail, () => fail]) {
    store.setState({ pendingRawPower: 15.5, manualCooldownUntil: 0 });
    await sync({ observe });
    expect(state()).toMatchObject({ isSyncing: false, pendingRawPower: 0.5, unresolvedSubmission: null });
  }
});

it('waits for another sustained accepted action if resume misses the hold threshold', () => {
  const { hold, release } = setup();
  hold.mockReturnValueOnce(false);
  audio.sustain();
  expect(release).not.toHaveBeenCalled();
  audio.sustain();
  audio.sustain();
  expect(hold).toHaveBeenCalledTimes(2);
  audio.release();
  expect(release).toHaveBeenCalledOnce();
});

it('carries a peer mute across takeover without echoing the write or unlocking', async () => {
  const { engine, unlock } = setup();
  await Promise.resolve();
  state().setSecondaryTab(true);
  vi.spyOn(storage, 'getItem').mockReturnValue('{"masterMuted":true}');
  vi.mocked(storage.setItem).mockClear();
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'deeper:audio:preferences:v1' }));
  state().setSecondaryTab(false);
  expect(engine.preferences.masterMuted).toBe(true);
  expect(audio.enabled()).toBe(false);
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(unlock).toHaveBeenCalledOnce();
});
