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

function delayedProfile() {
  const response = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const done = state().loadProfile(auth, async () => {
    started.resolve();
    return response.promise;
  });
  return { started: started.promise, release: response.resolve, done };
}

const snapshot = (totalMeters: number) =>
  Response.json({ exists: true, profile: { ...profile, totalMeters } });

async function settleRetry(alreadyApplied = false) {
  const sent: unknown[] = [];
  await state().syncContributions(auth, {
    storage,
    fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({
        ok: true,
        alreadyApplied,
        submissionId: 'retry',
        acceptedRawPower: 2,
        acceptedDeltaMeters: 2,
        world: { total_depth_meters: 900 },
        player: { ...profile, totalMeters: 767 },
      });
    },
  });
  expect(sent).toEqual([{ submissionId: 'retry', rawPower: 2 }]);
  expect(state()).toMatchObject({
    profile: { totalMeters: 767 },
    totalContributedMeters: 767,
    pendingRawPower: 0,
    unresolvedSubmission: null,
  });
}

function pendingRetry() {
  store.setState({
    totalContributedMeters: 765,
    pendingRawPower: 2,
    unresolvedSubmission: {
      submissionId: 'retry',
      playerUid: 'old',
      amount: 2,
      kind: 'rawPower',
      createdAt: 999,
    },
  });
}

it.each(['success', 'replay', 'missing', 'failure'])(
  'keeps both confirmed totals after a delayed profile read during same-UID linking (%s)',
  async (scenario) => {
    pendingRetry();
    const read = delayedProfile();
    await read.started;
    state().setPlayerUid('old');
    await settleRetry(scenario === 'replay');
    read.release(
      scenario === 'failure'
        ? new Response(null, { status: 503 })
        : scenario === 'missing'
          ? Response.json({ exists: false, profile: null })
          : snapshot(765),
    );
    await read.done;
    expect(state()).toMatchObject({
      profile: { totalMeters: 767 },
      totalContributedMeters: 767,
      profileLoading: false,
      profileLoaded: true,
      profileError: null,
    });
    // A later uncontested server correction can lower the total.
    await state().loadProfile(auth, async () => snapshot(764));
    expect(state()).toMatchObject({ profile: { totalMeters: 764 }, totalContributedMeters: 764 });
  },
);

it.each(['transfer', 'restore', 'switch'])(
  'isolates out-of-order reads across %s and hydrates the new owner once',
  async (change) => {
    const read = delayedProfile();
    await read.started;
    if (change === 'transfer') state().setSecondaryTab(true);
    else state().retireIdentity();
    const switched = change === 'switch';
    activate(switched ? 'new' : 'old');
    const fresh = vi.fn(async () => snapshot(12));
    await state().loadProfile(switched ? other : auth, fresh);
    expect(fresh).toHaveBeenCalledOnce();
    read.release(snapshot(765));
    await read.done;
    expect(state()).toMatchObject({
      profileUid: switched ? 'new' : 'old',
      profile: { totalMeters: 12 },
      totalContributedMeters: 12,
      profileLoading: false,
    });
  },
);

it.each(['country', 'reroll'])(
  'retains a concurrent %s edit without rolling back meters',
  async (edit) => {
    pendingRetry();
    const response = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn(() => response.promise);
    const done =
      edit === 'country'
        ? state().updateCountry(auth, 'CA', fetchImpl)
        : state().rerollCallsign(auth, fetchImpl);
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledOnce();
    await settleRetry();
    const metadata =
      edit === 'country'
        ? { countryCode: 'CA' }
        : { displayName: 'QuartzMiner-43', rerollCooldownSeconds: 60 };
    response.resolve(
      Response.json({ ok: true, profile: { ...profile, ...metadata, totalMeters: 765 } }),
    );
    await done;
    expect(state()).toMatchObject({
      profile: { ...metadata, totalMeters: 767 },
      totalContributedMeters: 767,
      profileLoading: false,
    });
  },
);

it('keeps a confirmed country edit when a delayed contribution carries the old flag', async () => {
  pendingRetry();
  const response = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const sync = state().syncContributions(auth, {
    storage,
    fetchImpl: async () => {
      started.resolve();
      return response.promise;
    },
  });
  await started.promise;
  await state().updateCountry(auth, 'CA', async () =>
    Response.json({ ok: true, profile: { ...profile, countryCode: 'CA', totalMeters: 765 } }),
  );
  response.resolve(
    Response.json({
      ok: true,
      submissionId: 'retry',
      acceptedRawPower: 2,
      acceptedDeltaMeters: 2,
      world: { total_depth_meters: 900 },
      player: { ...profile, totalMeters: 767 },
    }),
  );
  await sync;
  expect(state()).toMatchObject({
    profile: { countryCode: 'CA', totalMeters: 767 },
    totalContributedMeters: 767,
  });
});

it.each(['receipt', 'replay', 'country', 'reroll'])(
  'settles a delayed %s race once without replacing the newer 770 m snapshot',
  async (scenario) => {
    pendingRetry();
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const sent: unknown[] = [];
    const sync = state().syncContributions(auth, {
      storage,
      fetchImpl: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        started.resolve();
        return response.promise;
      },
    });
    await started.promise;
    const newer = {
      ...profile,
      countryCode: 'CA',
      displayName: 'QuartzMiner-43',
      totalMeters: 770,
    };
    const edit = async () => Response.json({ ok: true, profile: newer });
    if (scenario === 'country') await state().updateCountry(auth, 'CA', edit);
    else if (scenario === 'reroll') await state().rerollCallsign(auth, edit);
    else
      await state().loadProfile(auth, async () => Response.json({ exists: true, profile: newer }));
    expect(state()).toMatchObject({ profile: newer, totalContributedMeters: 770 });

    // A fractional in-flight earning must survive both settlement and persistence.
    store.setState({ pendingRawPower: 2.5 });
    response.resolve(
      Response.json({
        ok: true,
        alreadyApplied: scenario === 'replay',
        submissionId: 'retry',
        acceptedRawPower: 2,
        acceptedDeltaMeters: 2,
        world: { total_depth_meters: 900 },
        player: { ...profile, totalMeters: 767 },
      }),
    );
    await sync;
    const settled = {
      totalContributedMeters: 770,
      pendingRawPower: 0.5,
      unresolvedSubmission: null,
      confirmedGlobalDepthMeters: 900,
    };
    expect(state()).toMatchObject({
      ...settled,
      profile: newer,
      isSyncing: false,
      syncState: 'synced',
      lastAcceptedSummary: { acceptedDeltaMeters: 2, acceptedRawPower: 2 },
    });
    expect(sent).toEqual([{ submissionId: 'retry', rawPower: 2 }]);
    expect(loadGameSave(storage)).toMatchObject({ status: 'ok', state: settled });
    await state().loadProfile(auth, async () => snapshot(760));
    expect(state()).toMatchObject({ profile: { totalMeters: 760 }, totalContributedMeters: 760 });
  },
);

it.each(['country', 'reroll'])(
  'publishes both totals from a %s response at 770 m',
  async (edit) => {
    await state().loadProfile(auth, async () => snapshot(767));
    const updated = {
      ...profile,
      ...(edit === 'country' ? { countryCode: 'CA' } : { displayName: 'QuartzMiner-43' }),
      totalMeters: 770,
    };
    const fetchImpl = async () => Response.json({ ok: true, profile: updated });
    if (edit === 'country') await state().updateCountry(auth, 'CA', fetchImpl);
    else await state().rerollCallsign(auth, fetchImpl);
    expect(state()).toMatchObject({ profile: updated, totalContributedMeters: 770 });
  },
);

it.each(['read', 'country', 'reroll'])(
  'retains higher cross-device progress from a %s overlapping a retry',
  async (action) => {
    pendingRetry();
    const response = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn(() => response.promise);
    const done =
      action === 'read'
        ? state().loadProfile(auth, fetchImpl)
        : action === 'country'
          ? state().updateCountry(auth, 'CA', fetchImpl)
          : state().rerollCallsign(auth, fetchImpl);
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledOnce();
    await settleRetry();
    response.resolve(
      Response.json({ ok: true, exists: true, profile: { ...profile, totalMeters: 770 } }),
    );
    await done;
    expect(state()).toMatchObject({ profile: { totalMeters: 770 }, totalContributedMeters: 770 });
  },
);

it.each(['switch', 'transfer'])('ignores a retired edit after a %s', async (change) => {
  const response = Promise.withResolvers<Response>();
  const fetchImpl = vi.fn(() => response.promise);
  const edit = state().updateCountry(auth, 'CA', fetchImpl);
  await Promise.resolve();
  expect(fetchImpl).toHaveBeenCalledOnce();
  if (change === 'switch') state().retireIdentity();
  else state().setSecondaryTab(true);
  activate(change === 'switch' ? 'new' : 'old');
  await state().loadProfile(change === 'switch' ? other : auth, async () => snapshot(12));
  const current = state();
  response.resolve(
    Response.json({ ok: true, profile: { ...profile, countryCode: 'CA', totalMeters: 770 } }),
  );
  await edit;
  expect(state()).toBe(current);
  expect(state()).toMatchObject({ profile: { totalMeters: 12 }, totalContributedMeters: 12 });
});

it.each(['country', 'reroll'])(
  'rejects a malformed %s total before updating progress',
  async (edit) => {
    await state().loadProfile(auth, async () => snapshot(767));
    const fetchImpl = async () =>
      Response.json({ ok: true, profile: { ...profile, totalMeters: -1 } });
    if (edit === 'country') await state().updateCountry(auth, 'CA', fetchImpl);
    else await state().rerollCallsign(auth, fetchImpl);
    expect(state()).toMatchObject({ profile: { totalMeters: 767 }, totalContributedMeters: 767 });
    expect(state().profileError).toBeTruthy();
  },
);

function optionalReceipt(replay: boolean, omit = false) {
  return Response.json({
    ok: true,
    submissionId: 'retry',
    acceptedRawPower: 2,
    acceptedDeltaMeters: 2,
    alreadyApplied: replay,
    world: { total_depth_meters: 900 },
    ...(omit ? {} : { player: null }),
  });
}

it.each(['ordinary', 'delayed read', 'replay', 'omitted', 'omitted replay'])(
  'settles a snapshotless %s once and persists the reconciled lifetime',
  async (scenario) => {
    pendingRetry();
    await state().loadProfile(auth, async () => snapshot(765));
    const read = scenario === 'delayed read' ? delayedProfile() : null;
    await read?.started;
    const replay = scenario.includes('replay');
    const started = Promise.withResolvers<void>();
    const receipt = Promise.withResolvers<Response>();
    const sent: unknown[] = [];
    const refresh = vi.fn(async () => snapshot(767));
    const sync = state().syncContributions(auth, {
      storage,
      fetchImpl: async (url, init) => {
        if (url === '/api/profile') return refresh();
        sent.push(JSON.parse(String(init?.body)));
        started.resolve();
        return receipt.promise;
      },
    });
    await started.promise;
    if (replay) await state().loadProfile(auth, async () => snapshot(767));
    store.setState({ pendingRawPower: 2.5 });
    receipt.resolve(optionalReceipt(replay, scenario.startsWith('omitted')));
    await sync;
    read?.release(snapshot(765));
    await read?.done;

    expect(sent).toEqual([{ submissionId: 'retry', rawPower: 2 }]);
    expect(refresh).toHaveBeenCalledTimes(replay ? 1 : 0);
    const settled = {
      totalContributedMeters: 767,
      pendingRawPower: 0.5,
      unresolvedSubmission: null,
    };
    expect(state()).toMatchObject({
      ...settled,
      profile: { ...profile, totalMeters: 767 },
      syncState: 'synced',
      lastAcceptedSummary: { acceptedDeltaMeters: 2, acceptedRawPower: 2 },
    });
    const save = loadGameSave(storage);
    expect(save).toMatchObject({ status: 'ok', state: settled });
    state().retireIdentity();
    activate('old', save);
    expect(state()).toMatchObject({ ...settled, profile: null });
    await state().loadProfile(auth, async () => snapshot(760));
    expect(state()).toMatchObject({ profile: { totalMeters: 760 }, totalContributedMeters: 760 });
  },
);

it('does not invent a profile before the first real snapshot arrives', async () => {
  pendingRetry();
  const read = delayedProfile();
  await read.started;
  await state().syncContributions(auth, { storage, fetchImpl: async () => optionalReceipt(false) });
  expect(state()).toMatchObject({ profile: null, profileUid: null, totalContributedMeters: 767 });
  read.release(snapshot(765));
  await read.done;
  expect(state()).toMatchObject({ profile: { totalMeters: 767 }, totalContributedMeters: 767 });
});

it.each(['country', 'reroll'])(
  'keeps the %s edit across a snapshotless receipt',
  async (action) => {
    pendingRetry();
    await state().loadProfile(auth, async () => snapshot(765));
    const edit = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn(() => edit.promise);
    const done =
      action === 'country'
        ? state().updateCountry(auth, 'CA', fetchImpl)
        : state().rerollCallsign(auth, fetchImpl);
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledOnce();
    await state().syncContributions(auth, {
      storage,
      fetchImpl: async () => optionalReceipt(false),
    });
    const metadata =
      action === 'country'
        ? { countryCode: 'CA' }
        : { displayName: 'QuartzMiner-43', rerollCooldownSeconds: 60 };
    edit.resolve(
      Response.json({ ok: true, profile: { ...profile, ...metadata, totalMeters: 765 } }),
    );
    await done;
    expect(state()).toMatchObject({
      profile: { ...metadata, totalMeters: 767 },
      totalContributedMeters: 767,
    });
  },
);

it.each(['refresh', 'offline', 'switch', 'transfer', 'correction'])(
  'settles before resolving an ambiguous replay and guards the optional read during %s',
  async (scenario) => {
    pendingRetry();
    await state().loadProfile(auth, async () => snapshot(765));
    const started = Promise.withResolvers<void>();
    const read = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      if (url === '/api/dig') return optionalReceipt(true);
      started.resolve();
      return read.promise;
    });
    const sync = state().syncContributions(auth, { storage, fetchImpl });
    await started.promise;
    expect(state()).toMatchObject({
      isSyncing: false,
      unresolvedSubmission: null,
      pendingRawPower: 0,
    });
    expect(loadGameSave(storage)).toMatchObject({
      state: { unresolvedSubmission: null, pendingRawPower: 0, totalContributedMeters: 765 },
    });
    if (scenario === 'switch' || scenario === 'transfer') {
      if (scenario === 'switch') state().retireIdentity();
      else state().setSecondaryTab(true);
      activate(scenario === 'switch' ? 'new' : 'old');
      await state().loadProfile(scenario === 'switch' ? other : auth, async () => snapshot(12));
    } else if (scenario === 'correction') {
      await state().loadProfile(auth, async () => snapshot(760));
    }
    const current = state();
    const savedBefore = loadGameSave(storage);
    read.resolve(scenario === 'offline' ? new Response(null, { status: 503 }) : snapshot(767));
    await sync;
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['/api/dig', '/api/profile']);
    if (scenario === 'refresh') {
      expect(state()).toMatchObject({ profile: { totalMeters: 767 }, totalContributedMeters: 767 });
      expect(loadGameSave(storage)).toMatchObject({ state: { totalContributedMeters: 767 } });
    } else {
      expect(state()).toBe(current);
      expect(loadGameSave(storage)).toEqual(savedBefore);
    }
  },
);
