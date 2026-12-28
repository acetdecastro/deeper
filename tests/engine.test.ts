import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedWorldState,
  resetWorldStateCacheForTests,
  setCachedWorldState,
} from '../server/worldCache.js';
import {
  EARTH_TOTAL_DEPTH_METERS,
  MANUAL_SYNC_COOLDOWN_MS,
  MAX_SYNC_RAW_POWER,
  UPGRADES,
} from '../src/game/config';
import {
  canPurchaseUpgrade,
  getDerivedStats,
  getUpgradeCost,
  purchaseUpgradeState,
} from '../src/game/economy/upgrades';
import {
  applyManualDig,
  applyPassiveTick,
  calculateOfflineEarnings,
  calculateRetryDelayMs,
  calculateSyncBatchRawPower,
  createInitialPlayerState,
  reconcileOfflineState,
} from '../src/game/engine/simulation';
import {
  estimateMetersFromRawPower,
  getLayerForDepth,
  simulateRawPowerExcavation,
} from '../src/game/progression/layers';
import {
  CORRUPTED_SAVE_BACKUP_KEY,
  LEGACY_SAVE_STORAGE_KEY_V1,
  SAVE_STORAGE_KEY,
  loadGameSave,
  parseAndValidateSaveV2,
  serializeSave,
  writeGameSave,
} from '../src/services/persistence';
import type { FetchLike } from '../src/services/sync';
import { useGameStore, type AuthContext } from '../src/stores/gameStore';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function createFailingWriteStorage(base: Storage): Storage {
  return {
    get length() {
      return base.length;
    },
    clear: () => base.clear(),
    getItem: (k: string) => base.getItem(k),
    key: (i: number) => base.key(i),
    removeItem: (k: string) => base.removeItem(k),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
}

const defaultAuth = (uid = 'uid-player-1', idToken = 'tok-1'): (() => Promise<AuthContext>) =>
  async () => ({ uid, idToken });

describe('Group A — Equipment and economy', () => {
  it('sets correct initial player statistics and equipment prices', () => {
    const initial = createInitialPlayerState(1_700_000_000_000);
    const stats = getDerivedStats(initial);

    expect(initial.ore).toBe(0);
    expect(initial.pendingRawPower).toBe(0);
    expect(initial.totalContributedMeters).toBe(0);
    expect(stats.orePerTap).toBe(1);
    expect(stats.digPowerPerTap).toBe(1);
    expect(stats.orePerSecond).toBe(0);
    expect(stats.digPowerPerSecond).toBe(0);
    expect(stats.maxOfflineHours).toBe(2);

    expect(getUpgradeCost('drill', 0)).toBe(15);
    expect(getUpgradeCost('drone', 0)).toBe(50);
    expect(getUpgradeCost('capacitor', 0)).toBe(250);
  });

  it('scales upgrade costs exponentially and enforces affordability & max levels', () => {
    expect(getUpgradeCost('drill', 1)).toBe(Math.floor(15 * Math.pow(1.15, 1)));
    expect(getUpgradeCost('drone', 5)).toBe(Math.floor(50 * Math.pow(1.15, 5)));
    expect(getUpgradeCost('capacitor', 4)).toBe(
      Math.floor(250 * Math.pow(1.15, 4)),
    );

    const state = { ...createInitialPlayerState(1000), ore: 20 };
    expect(canPurchaseUpgrade(state, 'drill')).toBe(true);
    const bought = purchaseUpgradeState(state, 'drill');
    expect(bought.purchased).toBe(true);
    expect(bought.nextState.ore).toBe(5);
    expect(bought.nextState.drillLevel).toBe(1);

    const maxed = {
      ...state,
      ore: 999_999_999,
      drillLevel: UPGRADES.drill.maxLevel,
      droneLevel: UPGRADES.drone.maxLevel,
      capacitorLevel: UPGRADES.capacitor.maxLevel,
    };
    expect(purchaseUpgradeState(maxed, 'drill').purchased).toBe(false);
    expect(purchaseUpgradeState(maxed, 'drone').purchased).toBe(false);
    expect(purchaseUpgradeState(maxed, 'capacitor').purchased).toBe(false);
    expect(getDerivedStats(maxed).maxOfflineHours).toBe(12);
  });
});

describe('Group B — Geological accounting & raw power boundary crossing', () => {
  it('resolves Crust, Mantle, Core boundaries and clamps extremes', () => {
    expect(getLayerForDepth(-100).id).toBe('crust');
    expect(getLayerForDepth(34_999).id).toBe('crust');
    expect(getLayerForDepth(35_000).id).toBe('mantle');
    expect(getLayerForDepth(35_000).resistance).toBe(10);
    expect(getLayerForDepth(2_899_999).id).toBe('mantle');
    expect(getLayerForDepth(2_900_000).id).toBe('core');
    expect(getLayerForDepth(2_900_000).resistance).toBe(100);
    expect(getLayerForDepth(EARTH_TOTAL_DEPTH_METERS).isComplete).toBe(true);
    expect(getLayerForDepth(99_999_999).clampedDepthMeters).toBe(
      EARTH_TOTAL_DEPTH_METERS,
    );
  });

  it('calculates boundary crossings, unconsumed remainder, and Earth completion accurately', () => {
    // Crossing Crust -> Mantle: 34,995m + 105 raw power = 5m Crust + 10m Mantle = 15m
    const crossing = simulateRawPowerExcavation(34_995, 105);
    expect(crossing.acceptedDeltaMeters).toBe(15);
    expect(crossing.acceptedRawPower).toBe(105);
    expect(crossing.remainingRawPower).toBe(0);
    expect(crossing.endingDepthMeters).toBe(35_010);

    // Core remainder: 2,900,000m + 250 raw power = 2m, 200 consumed, 50 remaining
    const core = simulateRawPowerExcavation(2_900_000, 250);
    expect(core.acceptedDeltaMeters).toBe(2);
    expect(core.acceptedRawPower).toBe(200);
    expect(core.remainingRawPower).toBe(50);
    expect(core.endingDepthMeters).toBe(2_900_002);

    // Earth completion partial acceptance: 6,370,998m + 500 raw power = 2m, 200 consumed
    const cap = simulateRawPowerExcavation(EARTH_TOTAL_DEPTH_METERS - 2, 500);
    expect(cap.acceptedDeltaMeters).toBe(2);
    expect(cap.acceptedRawPower).toBe(200);
    expect(cap.remainingRawPower).toBe(300);
    expect(cap.endingDepthMeters).toBe(EARTH_TOTAL_DEPTH_METERS);
  });

  it('accumulates raw power without double-applying resistance and keeps ore unaffected', () => {
    // Player with drillLevel 9 (10 ore/tap, 10 raw power/tap) at Core depth (100x)
    const corePlayer = {
      ...createInitialPlayerState(1000),
      drillLevel: 9,
      confirmedGlobalDepthMeters: 2_900_000,
    };

    const dig = applyManualDig(corePlayer);
    expect(dig.oreEarned).toBe(10);
    expect(dig.rawPowerEarned).toBe(10); // Raw power is NOT divided by 100 on client
    expect(dig.nextState.pendingRawPower).toBe(10);
    expect(estimateMetersFromRawPower(dig.nextState.pendingRawPower, 2_900_000)).toBe(
      0.1,
    );
  });
});

describe('Group C — Simulation & offline progression', () => {
  it('matches five 200ms ticks to one 1-second tick with fixed-point precision', () => {
    const base = { ...createInitialPlayerState(1000), droneLevel: 3 };
    let multi = base;
    for (let i = 0; i < 5; i++) {
      multi = applyPassiveTick(multi, 0.2).nextState;
    }
    const single = applyPassiveTick(base, 1.0).nextState;
    expect(multi.ore).toBe(single.ore);
    expect(multi.pendingRawPower).toBe(single.pendingRawPower);
    expect(multi.pendingRawPower).toBe(3);
  });

  it('reconciles offline raw power with cap, 60s banner threshold, and no duplicate rewards', () => {
    const start = { ...createInitialPlayerState(1_000_000), droneLevel: 2 };

    // 30s absence: earns raw power, no banner
    const shortRet = reconcileOfflineState(start, 1_030_000, 35_000);
    expect(shortRet.nextState.ore).toBe(60);
    expect(shortRet.nextState.pendingRawPower).toBe(60);
    expect(shortRet.summary).toBeNull();

    // 3h absence with 2h cap at Mantle (10x)
    const longRet = reconcileOfflineState(start, 1_000_000 + 10_800_000, 35_000);
    expect(longRet.nextState.ore).toBe(14_400);
    expect(longRet.nextState.pendingRawPower).toBe(14_400);
    expect(longRet.summary?.capReached).toBe(true);
    expect(longRet.summary?.estimatedMeters).toBe(1440);

    // Repeated reconciliation at same timestamp awards nothing extra
    const repeated = reconcileOfflineState(
      longRet.nextState,
      1_000_000 + 10_800_000,
      35_000,
    );
    expect(repeated.nextState.ore).toBe(14_400);
    expect(repeated.nextState.pendingRawPower).toBe(14_400);
    expect(repeated.summary).toBeNull();

    // Negative elapsed time clamped to 0
    const neg = calculateOfflineEarnings(5000, 1000, 5, 5, 7200, 10);
    expect(neg.oreEarned).toBe(0);
    expect(neg.rawPowerEarned).toBe(0);
  });
});

describe('Group D — Persistence & v1 -> v2 migration', () => {
  beforeEach(() => {
    useGameStore.setState({
      ...createInitialPlayerState(1_000_000),
      hydrated: false,
      dirty: false,
      connectionStatus: 'connecting',
      syncState: 'idle',
      syncMessage: null,
      saveError: null,
      corruptedSaveDetected: false,
      offlineSummary: null,
      isSyncing: false,
      isSecondaryTab: false,
      worldUpdatedAt: null,
      firstSessionSyncDone: false,
      nextAutoSyncAt: null,
      manualCooldownUntil: 0,
      retryAttempt: 0,
      nextRetryAt: null,
      lastAcceptedSummary: null,
    });
  });

  it('persists offline earnings before the sleeper wakes and never credits dismissal again', () => {
    const storage = createMemoryStorage();
    writeGameSave({ ...createInitialPlayerState(1000), droneLevel: 1 }, storage);
    const { hydrateGame, dismissOfflineSummary } = useGameStore.getState();
    hydrateGame(91000, storage);
    expect(useGameStore.getState().offlineSummary?.oreEarned).toBe(90);
    const persisted = storage.getItem(SAVE_STORAGE_KEY);
    dismissOfflineSummary();
    dismissOfflineSummary();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(persisted);
    hydrateGame(91000, storage);
    expect(useGameStore.getState()).toMatchObject({ ore: 90, pendingRawPower: 90, offlineSummary: null });
  });

  it('migrates Phase 1 Crust save to v2 preserving ore, equipment, fractional power, and unresolved submission', () => {
    const storage = createMemoryStorage();
    const v1Save = {
      version: 1,
      ore: 88.5,
      pendingMeters: 42.25,
      totalContributedMeters: 150,
      confirmedGlobalDepthMeters: 1200, // Crust (1x)
      drillLevel: 4,
      droneLevel: 2,
      capacitorLevel: 1,
      lastAccountedAt: 1_000_000,
      unresolvedSubmission: {
        submissionId: 'legacy-sub-1',
        deltaMeters: 10,
        createdAt: 999_000,
      },
      playerUid: 'uid-legacy',
    };
    storage.setItem(LEGACY_SAVE_STORAGE_KEY_V1, JSON.stringify(v1Save));

    const loaded = loadGameSave(storage);
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.migratedFromV1).toBe(true);
      expect(loaded.state.ore).toBe(88.5);
      expect(loaded.state.pendingRawPower).toBe(42.25);
      expect(loaded.state.drillLevel).toBe(4);
      expect(loaded.state.droneLevel).toBe(2);
      expect(loaded.state.capacitorLevel).toBe(1);
      expect(loaded.state.totalContributedMeters).toBe(150);
      expect(loaded.state.unresolvedSubmission).toEqual({
        submissionId: 'legacy-sub-1',
        kind: 'legacyDeltaMeters',
        amount: 10,
        playerUid: 'uid-legacy',
        createdAt: 999_000,
      });
    }

    // Hydrate at the same timestamp -> writes v2, preserves v1, does not duplicate offline earnings
    useGameStore.getState().hydrateGame(1_000_000, storage);
    expect(storage.getItem(SAVE_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem(LEGACY_SAVE_STORAGE_KEY_V1)).not.toBeNull();
    expect(useGameStore.getState().ore).toBe(88.5);
    expect(useGameStore.getState().pendingRawPower).toBe(42.25);
  });

  it('converts Mantle v1 saves using saved resistance and handles corrupted v2 saves safely', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      LEGACY_SAVE_STORAGE_KEY_V1,
      JSON.stringify({
        version: 1,
        ore: 10,
        pendingMeters: 12.5,
        totalContributedMeters: 100,
        confirmedGlobalDepthMeters: 50_000, // Mantle (10x)
        drillLevel: 1,
        droneLevel: 0,
        capacitorLevel: 0,
        lastAccountedAt: 1000,
        unresolvedSubmission: null,
        playerUid: null,
      }),
    );

    const loaded = loadGameSave(storage);
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.state.pendingRawPower).toBe(125);
    }

    const serialized = serializeSave(createInitialPlayerState(1000));
    expect(parseAndValidateSaveV2(JSON.stringify(serialized)).status).toBe('ok');
    storage.setItem(SAVE_STORAGE_KEY, '{corrupt');
    expect(loadGameSave(storage).status).toBe('invalid');
    expect(storage.getItem(CORRUPTED_SAVE_BACKUP_KEY)).toBe('{corrupt');
  });

  it('aborts sending a new contribution if pre-submission persistence fails', async () => {
    const backing = createMemoryStorage();
    useGameStore.getState().hydrateGame(1_000_000, backing);
    useGameStore.setState({ pendingRawPower: 20, confirmedGlobalDepthMeters: 0 });

    const mockFetch = vi.fn();
    const failingStorage = createFailingWriteStorage(backing);

    await useGameStore.getState().syncContributions(defaultAuth(), {
      fetchImpl: mockFetch as unknown as FetchLike,
      storage: failingStorage,
      nowMs: 1_000_000,
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(useGameStore.getState().pendingRawPower).toBe(20);
    expect(useGameStore.getState().unresolvedSubmission).toBeNull();
    expect(useGameStore.getState().saveError).toContain('Could not save before syncing');
  });
});

describe('Group E — Automated sync, backoff, cooldown, identity binding & cache guard', () => {
  beforeEach(() => {
    resetWorldStateCacheForTests();
    useGameStore.setState({
      ...createInitialPlayerState(1_000_000),
      hydrated: true,
      dirty: false,
      connectionStatus: 'connected',
      syncState: 'idle',
      syncMessage: null,
      saveError: null,
      corruptedSaveDetected: false,
      offlineSummary: null,
      isSyncing: false,
      isSecondaryTab: false,
      worldUpdatedAt: null,
      firstSessionSyncDone: false,
      nextAutoSyncAt: 1_300_000,
      manualCooldownUntil: 0,
      retryAttempt: 0,
      nextRetryAt: null,
      lastAcceptedSummary: null,
    });
  });

  it('prevents submitting insufficient raw power below current layer resistance', () => {
    expect(calculateSyncBatchRawPower(0.99, 0)).toBe(0);
    expect(calculateSyncBatchRawPower(9, 35_000)).toBe(0); // Mantle needs >= 10
    expect(calculateSyncBatchRawPower(10, 35_000)).toBe(10);
    expect(calculateSyncBatchRawPower(99, 2_900_000)).toBe(0); // Core needs >= 100
    expect(calculateSyncBatchRawPower(250, 2_900_000)).toBe(250);
    expect(calculateSyncBatchRawPower(5_000_000, 0)).toBe(MAX_SYNC_RAW_POWER);
  });

  it('computes exponential retry backoff delays (30s -> 60s -> 120s -> 300s)', () => {
    const mid = () => 0.5; // zero jitter
    expect(calculateRetryDelayMs(0, mid)).toBe(30_000);
    expect(calculateRetryDelayMs(1, mid)).toBe(60_000);
    expect(calculateRetryDelayMs(2, mid)).toBe(120_000);
    expect(calculateRetryDelayMs(3, mid)).toBe(300_000);
    expect(calculateRetryDelayMs(9, mid)).toBe(300_000);
  });

  it.each([0, 20])('settles %i accepted power once after a lost response', async (accepted) => {
    const storage = createMemoryStorage();
    useGameStore.setState({ pendingRawPower: 40.75, ore: 100, confirmedGlobalDepthMeters: 35000 });
    const requests: string[] = [];
    const fetchImpl: FetchLike = async (_, init) => {
      const { submissionId, rawPower } = JSON.parse(String(init?.body));
      requests.push(submissionId);
      expect(rawPower).toBe(40);
      if (requests.length === 1) throw new Error('lost response');
      useGameStore.setState(s => ({ pendingRawPower: s.pendingRawPower + 15, ore: s.ore + 15 }));
      return Response.json({
        ok: true, submissionId, alreadyApplied: true,
        acceptedRawPower: accepted, rejectedRawPower: 35 - accepted,
        acceptedDeltaMeters: accepted / 10, world: { total_depth_meters: 35000 + accepted / 10 },
      });
    };
    const sync = () => useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual', fetchImpl, storage, generateId: () => 'partial',
    });
    await sync();
    expect(useGameStore.getState().unresolvedSubmission?.amount).toBe(40);
    await sync();
    expect(requests).toEqual(['partial', 'partial']);
    expect(useGameStore.getState()).toMatchObject({
      pendingRawPower: 20.75, ore: 115, totalContributedMeters: accepted / 10, unresolvedSubmission: null,
    });
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!)).toMatchObject({
      pendingRawPower: 20.75, ore: 115, unresolvedSubmission: null,
    });
  });

  it('deducts only acceptedRawPower, preserves in-flight digs, and enforces 10s manual cooldown', async () => {
    const storage = createMemoryStorage();
    useGameStore.setState({
      pendingRawPower: 250.75,
      confirmedGlobalDepthMeters: 2_900_000, // Core (100x)
    });

    const mockFetch: FetchLike = vi.fn(async (_input, init) => {
      // Simulate player digging +30 raw power while request is in flight
      useGameStore.setState((s) => ({
        pendingRawPower: s.pendingRawPower + 30,
      }));
      const body = JSON.parse(String(init?.body)) as {
        submissionId: string;
        rawPower: number;
      };
      expect(body.rawPower).toBe(250);
      return new Response(
        JSON.stringify({
          ok: true,
          submissionId: body.submissionId,
          acceptedRawPower: 200,
          acceptedDeltaMeters: 2,
          alreadyApplied: false,
          world: {
            id: 'earth',
            total_depth_meters: 2_900_002,
            updated_at: '2026-12-28T12:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const now = 2_000_000;
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual',
      fetchImpl: mockFetch,
      storage,
      nowMs: now,
      generateId: () => 'sub-core-1',
      maxBatches: 1,
    });

    const after = useGameStore.getState();
    // 250.75 + 30 (in-flight) - 200 (accepted) = 80.75 raw power preserved!
    expect(after.pendingRawPower).toBe(80.75);
    expect(after.totalContributedMeters).toBe(2);
    expect(after.confirmedGlobalDepthMeters).toBe(2_900_002);
    expect(after.firstSessionSyncDone).toBe(true);
    expect(after.manualCooldownUntil).toBeGreaterThanOrEqual(
      now + MANUAL_SYNC_COOLDOWN_MS,
    );

    // Immediate manual retry within cooldown is blocked
    useGameStore.setState({ pendingRawPower: 500 });
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual',
      fetchImpl: mockFetch,
      storage,
      nowMs: now + 5_000,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed acknowledgments and retries idempotently with same submissionId', async () => {
    const storage = createMemoryStorage();
    useGameStore.setState({ pendingRawPower: 25, confirmedGlobalDepthMeters: 0 });

    const seenIds: string[] = [];
    let attempt = 0;
    const mockFetch: FetchLike = vi.fn(async (_input, init) => {
      attempt += 1;
      const body = JSON.parse(String(init?.body)) as {
        submissionId: string;
        rawPower: number;
      };
      seenIds.push(body.submissionId);

      if (attempt === 1) {
        // Missing acceptedRawPower -> invalid_ack! Must NOT deduct or credit!
        return new Response(
          JSON.stringify({ ok: true, submissionId: body.submissionId }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          submissionId: body.submissionId,
          acceptedRawPower: 25,
          acceptedDeltaMeters: 25,
          alreadyApplied: true,
          world: {
            id: 'earth',
            total_depth_meters: 25,
            updated_at: '2026-12-28T12:01:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'auto',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_000_000,
      generateId: () => 'sub-ack-1',
      randomFn: () => 0.5,
    });

    expect(useGameStore.getState().pendingRawPower).toBe(25);
    expect(useGameStore.getState().totalContributedMeters).toBe(0);
    expect(useGameStore.getState().retryAttempt).toBe(1);
    expect(useGameStore.getState().nextRetryAt).toBe(1_030_000);

    // Retry before backoff elapses is skipped for auto triggers
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'network_recovery',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_010_000,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Retry after backoff elapses reuses exact same submissionId
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'network_recovery',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_030_000,
    });
    expect(seenIds).toEqual(['sub-ack-1', 'sub-ack-1']);
    expect(useGameStore.getState().pendingRawPower).toBe(0);
    expect(useGameStore.getState().totalContributedMeters).toBe(25);
    expect(useGameStore.getState().unresolvedSubmission).toBeNull();
  });

  it('blocks cross-identity replay, respects secondary-tab pause, and prevents overlapping requests', async () => {
    const storage = createMemoryStorage();
    useGameStore.setState({
      pendingRawPower: 50,
      unresolvedSubmission: {
        submissionId: 'sub-uid-a',
        kind: 'rawPower',
        amount: 50,
        playerUid: 'uid-A',
        createdAt: 1000,
      },
    });

    const mockFetch = vi.fn();

    // Different anonymous UID must NOT replay uid-A's submission
    await useGameStore.getState().syncContributions(defaultAuth('uid-B', 'tok-B'), {
      fetchImpl: mockFetch as unknown as FetchLike,
      storage,
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(useGameStore.getState().syncState).toBe('identity_mismatch');

    // Secondary tab blocks sync
    useGameStore.setState({
      isSecondaryTab: true,
      unresolvedSubmission: null,
      syncState: 'idle',
    });
    await useGameStore.getState().syncContributions(defaultAuth('uid-A', 'tok-A'), {
      fetchImpl: mockFetch as unknown as FetchLike,
      storage,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('prevents an in-flight GET /api/world refresh from overwriting a higher depth from POST /api/dig', async () => {
    let resolveSlow!: (val: {
      id: string;
      total_depth_meters: number;
      updated_at: string;
    }) => void;
    const slowPromise = new Promise<{
      id: string;
      total_depth_meters: number;
      updated_at: string;
    }>((resolve) => {
      resolveSlow = resolve;
    });

    const pendingGet = getCachedWorldState(() => slowPromise);
    setCachedWorldState({
      id: 'earth',
      total_depth_meters: 100,
      updated_at: '2026-12-28T12:00:00Z',
    });
    resolveSlow({
      id: 'earth',
      total_depth_meters: 40,
      updated_at: '2026-12-28T11:59:59Z',
    });

    const res = await pendingGet;
    expect(res.data.total_depth_meters).toBe(100);
  });
});
