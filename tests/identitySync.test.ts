import { beforeEach, expect, it, vi } from 'vitest';
import { createInitialPlayerState } from '../src/game/engine/simulation';
import { loadGameSave, type LoadSaveResult } from '../src/services/persistence';
import { hasGuestProgress, useGameStore as store } from '../src/stores/gameStore';

const state = store.getState;
const auth = async () => ({ uid: 'old', idToken: 'fixture' });
const other = async () => ({ uid: 'new', idToken: 'other-fixture' });
const profile = {
  publicPlayerId: 'miner',
  displayName: 'CopperMole-42',
  countryCode: 'PH',
  totalMeters: 0,
  rerollCooldownSeconds: 0,
};
const saved = new Map<string, string>();
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
} as Storage;

function activate(uid: string, save?: LoadSaveResult) {
  const fresh = { ...createInitialPlayerState(1_000), playerUid: uid };
  const selected = save ?? ({ status: 'ok', state: fresh, migratedFromV1: false } as const);
  expect(state().hydrateGame(1_000, storage, false, selected)).toBe(true);
  state().setSecondaryTab(false);
}

beforeEach(() => {
  saved.clear();
  store.setState(store.getInitialState());
  activate('old');
});

it('protects any guest progress, including a custom profile without contributions', () => {
  state().updateGlobalDepth(35_964);
  expect(hasGuestProgress(state())).toBe(false);
  for (const field of [
    'ore',
    'pendingRawPower',
    'totalContributedMeters',
    'drillLevel',
    'droneLevel',
    'capacitorLevel',
  ]) {
    expect(hasGuestProgress({ ...state(), [field]: 1 })).toBe(true);
  }
  expect(hasGuestProgress({ ...state(), profile })).toBe(true);
  expect(
    hasGuestProgress({
      ...state(),
      unresolvedSubmission: {
        submissionId: 'pending',
        playerUid: 'old',
        amount: 1,
        kind: 'rawPower',
        createdAt: 1,
      },
    }),
  ).toBe(true);
});

it('an unexpected UID cannot play, save, or submit the previous miner’s local balance', async () => {
  store.setState({ ore: 120, pendingRawPower: 15, droneLevel: 1, profile });
  expect(state().saveGame(storage)).toBe(true);
  const before = loadGameSave(storage);
  const fetchImpl = vi.fn();
  await state().syncContributions(other, { storage, fetchImpl });
  expect(state().syncState).toBe('identity_mismatch');
  expect(state().unresolvedSubmission).toBeNull();
  state().setPlayerUid('new');
  state().setSecondaryTab(false);
  expect(state()).toMatchObject({ identityRetired: true, profile: null, isSecondaryTab: true });
  expect(state().dig()).toBe(0);
  expect(state().purchaseUpgrade('drill', storage)).toBe(false);
  state().tick(5);
  state().reconcileOfflineProgress(100_000, storage);
  expect(state().saveGame(storage)).toBe(false);
  await state().syncContributions(other, { storage, fetchImpl });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(loadGameSave(storage)).toEqual(before);
  activate('new');
  expect(state()).toMatchObject({
    ore: 0,
    pendingRawPower: 0,
    droneLevel: 0,
    offlineSummary: null,
  });
});

it('preserves a same-UID link and reconciles an interrupted settlement only under its original UID', async () => {
  store.setState({ ore: 64, pendingRawPower: 15.5, drillLevel: 1, profile, profileUid: 'old' });
  const late = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const sync = state().syncContributions(auth, {
    storage,
    generateId: () => 'receipt',
    fetchImpl: async () => {
      started.resolve();
      return late.promise;
    },
  });
  await started.promise;
  const beforeLink = state();
  state().setPlayerUid('old');
  expect(state()).toBe(beforeLink);
  expect(state().isSyncing).toBe(true);
  const oldSave = loadGameSave(storage);
  state().retireIdentity();
  await sync;
  activate('new');
  const newSave = loadGameSave(storage);
  const receipt = {
    ok: true,
    submissionId: 'receipt',
    acceptedRawPower: 15,
    acceptedDeltaMeters: 15,
    world: { total_depth_meters: 15 },
    player: { ...profile, totalMeters: 15 },
  };
  late.resolve(Response.json(receipt));
  await new Promise((resolve) => setImmediate(resolve));
  expect(loadGameSave(storage)).toEqual(newSave);
  expect(state()).toMatchObject({
    playerUid: 'new',
    pendingRawPower: 0,
    totalContributedMeters: 0,
    profile: null,
  });
  state().retireIdentity();
  activate('old', oldSave);
  expect(state()).toMatchObject({
    ore: 64,
    drillLevel: 1,
    pendingRawPower: 15.5,
    unresolvedSubmission: { submissionId: 'receipt', playerUid: 'old' },
  });
  const sent: unknown[] = [];
  await state().syncContributions(auth, {
    storage,
    fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ ...receipt, alreadyApplied: true });
    },
  });
  expect(sent).toEqual([{ submissionId: 'receipt', rawPower: 15 }]);
  expect(state()).toMatchObject({
    ore: 64,
    pendingRawPower: 0.5,
    totalContributedMeters: 15,
    unresolvedSubmission: null,
  });
});

it('never retries a rejected token under a different UID or displays authentication details', async () => {
  store.setState({ pendingRawPower: 12 });
  const fetchImpl = vi.fn(async () => new Response(null, { status: 401 }));
  await state().syncContributions((refresh) => (refresh ? other() : auth()), {
    storage,
    fetchImpl,
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(state()).toMatchObject({
    syncState: 'identity_mismatch',
    pendingRawPower: 12,
    unresolvedSubmission: { playerUid: 'old' },
  });
  await state().syncContributions(
    async () => {
      throw new Error('auth/expired fixture@example.test');
    },
    { storage, fetchImpl },
  );
  expect(state().syncMessage).not.toMatch(/auth\/|fixture@/);
  expect(state().unresolvedSubmission?.playerUid).toBe('old');
});

it('blocks profile access with a stale token and coalesces concurrent profile loads', async () => {
  const fetchImpl = vi.fn(async () => Response.json({ exists: true, profile }));
  await state().loadProfile(other, fetchImpl);
  await state().rerollCallsign(other, fetchImpl);
  await state().updateCountry(other, null, fetchImpl);
  expect(fetchImpl).not.toHaveBeenCalled();
  await Promise.all([state().loadProfile(auth, fetchImpl), state().loadProfile(auth, fetchImpl)]);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(state().profile).toEqual(profile);
});

it.each(['read', 'reroll', 'country', 'activity', 'community'])(
  'ignores a late %s response even after the original miner signs back in',
  async (action) => {
    const late = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn(() => late.promise);
    const done =
      action === 'read'
        ? state().loadProfile(auth, fetchImpl)
        : action === 'reroll'
          ? state().rerollCallsign(auth, fetchImpl)
          : action === 'country'
            ? state().updateCountry(auth, 'PH', fetchImpl)
            : action === 'activity'
              ? state().loadActivity({ fetchImpl })
              : state().loadCommunity({ fetchImpl });
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledOnce();
    state().retireIdentity();
    activate('new');
    state().retireIdentity();
    activate('old');
    const current = state();
    late.resolve(
      Response.json({
        exists: true,
        ok: true,
        profile,
        recentActivity: [{ ...profile, eventId: 'late' }],
        leaderboard: [profile],
        totalUniqueDiggers: 1,
      }),
    );
    await done;
    expect(state()).toBe(current);
  },
);

it.each([
  { publicPlayerId: '' },
  { publicPlayerId: 33 },
  { displayName: null },
  { displayName: '   ' },
  { countryCode: undefined },
  { countryCode: 'invalid' },
  { countryCode: false },
  { totalMeters: -1 },
  { totalMeters: '1' },
  { totalMeters: 1.5 },
  { rerollCooldownSeconds: null },
  { rerollCooldownSeconds: -1 },
  { rerollCooldownSeconds: 0.5 },
])('rejects invalid profile field %j without losing local work', async (field) => {
  const unresolvedSubmission = {
    kind: 'rawPower' as const,
    playerUid: 'old',
    submissionId: 'pending',
    amount: 63,
    createdAt: 900,
  };
  store.setState({ ore: 123, pendingRawPower: 63, drillLevel: 1, unresolvedSubmission });
  state().saveGame(storage);
  const original = [...saved];
  const read = (body: unknown) => state().loadProfile(auth, async () => Response.json(body));
  await read({ exists: false, profile: null });
  expect(state().profileLoaded).toBe(true);
  await read({ exists: true, profile: { ...profile, ...field } });
  expect(state()).toMatchObject({
    playerUid: 'old',
    ore: 123,
    pendingRawPower: 63,
    drillLevel: 1,
    profile: null,
    profileLoaded: false,
    profileLoading: false,
    unresolvedSubmission,
  });
  expect(state().profileError).toBeTruthy();
  expect([...saved]).toEqual(original);
  await read({ exists: true, profile: { ...profile, countryCode: null } });
  expect(state()).toMatchObject({
    profileLoaded: true,
    profileError: null,
    profile: { ...profile, countryCode: null },
  });
});
