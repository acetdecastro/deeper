import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedWorldState,
  resetWorldStateCacheForTests,
  setCachedWorldState,
} from '../server/worldCache.js';
import {
  EARTH_TOTAL_DEPTH_METERS,
  MAX_SYNC_BATCH_METERS,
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
  calculateSyncBatchMeters,
  createInitialPlayerState,
  reconcileOfflineState,
} from '../src/game/engine/simulation';
import { getLayerForDepth } from '../src/game/progression/layers';
import {
  CORRUPTED_SAVE_BACKUP_KEY,
  SAVE_STORAGE_KEY,
  loadGameSave,
  parseAndValidateSave,
  serializeSave,
  writeGameSave,
} from '../src/services/persistence';
import type { FetchLike } from '../src/services/sync';
import { useGameStore } from '../src/stores/gameStore';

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

describe('Test Group A — Equipment and economy', () => {
  it('sets correct initial player statistics and equipment prices', () => {
    const initial = createInitialPlayerState(1_700_000_000_000);
    const stats = getDerivedStats(initial);

    expect(initial.ore).toBe(0);
    expect(initial.pendingMeters).toBe(0);
    expect(initial.totalContributedMeters).toBe(0);
    expect(initial.drillLevel).toBe(0);
    expect(initial.droneLevel).toBe(0);
    expect(initial.capacitorLevel).toBe(0);

    expect(stats.orePerTap).toBe(1);
    expect(stats.digPowerPerTap).toBe(1);
    expect(stats.orePerSecond).toBe(0);
    expect(stats.digPowerPerSecond).toBe(0);
    expect(stats.maxOfflineHours).toBe(2);
    expect(stats.maxOfflineSeconds).toBe(7200);

    expect(getUpgradeCost('drill', 0)).toBe(15);
    expect(getUpgradeCost('drone', 0)).toBe(50);
    expect(getUpgradeCost('capacitor', 0)).toBe(250);
  });

  it('scales upgrade costs exponentially using Math.floor(baseCost * 1.15^level)', () => {
    expect(getUpgradeCost('drill', 0)).toBe(15);
    expect(getUpgradeCost('drill', 1)).toBe(Math.floor(15 * Math.pow(1.15, 1)));
    expect(getUpgradeCost('drill', 10)).toBe(Math.floor(15 * Math.pow(1.15, 10)));
    expect(getUpgradeCost('drone', 5)).toBe(Math.floor(50 * Math.pow(1.15, 5)));
    expect(getUpgradeCost('capacitor', 4)).toBe(
      Math.floor(250 * Math.pow(1.15, 4)),
    );
  });

  it('allows purchases with sufficient ore, deducts ore once, and rejects insufficient ore', () => {
    const state = { ...createInitialPlayerState(1000), ore: 14 };
    expect(canPurchaseUpgrade(state, 'drill')).toBe(false);
    const rejected = purchaseUpgradeState(state, 'drill');
    expect(rejected.purchased).toBe(false);
    expect(rejected.nextState.ore).toBe(14);
    expect(rejected.nextState.drillLevel).toBe(0);

    const affordable = { ...state, ore: 20 };
    expect(canPurchaseUpgrade(affordable, 'drill')).toBe(true);
    const bought = purchaseUpgradeState(affordable, 'drill');
    expect(bought.purchased).toBe(true);
    expect(bought.cost).toBe(15);
    expect(bought.nextState.ore).toBe(5);
    expect(bought.nextState.drillLevel).toBe(1);
    // Original state must remain unmutated
    expect(affordable.ore).toBe(20);
    expect(affordable.drillLevel).toBe(0);
  });

  it('enforces equipment maximum levels and derived stats for drill, drone, and capacitor', () => {
    expect(getUpgradeCost('drill', UPGRADES.drill.maxLevel)).toBeNull();
    expect(getUpgradeCost('drone', UPGRADES.drone.maxLevel)).toBeNull();
    expect(getUpgradeCost('capacitor', UPGRADES.capacitor.maxLevel)).toBeNull();

    const maxedState = {
      ...createInitialPlayerState(1000),
      ore: 999_999_999,
      drillLevel: 100,
      droneLevel: 100,
      capacitorLevel: 5,
    };

    expect(purchaseUpgradeState(maxedState, 'drill').purchased).toBe(false);
    expect(purchaseUpgradeState(maxedState, 'drone').purchased).toBe(false);
    expect(purchaseUpgradeState(maxedState, 'capacitor').purchased).toBe(false);

    const stats = getDerivedStats(maxedState);
    expect(stats.orePerTap).toBe(101);
    expect(stats.digPowerPerTap).toBe(101);
    expect(stats.orePerSecond).toBe(100);
    expect(stats.digPowerPerSecond).toBe(100);
    expect(stats.maxOfflineHours).toBe(12);

    // Capacitor progression: +2h per level, capped at 12h
    for (let lvl = 0; lvl <= 5; lvl++) {
      expect(
        getDerivedStats({ drillLevel: 0, droneLevel: 0, capacitorLevel: lvl })
          .maxOfflineHours,
      ).toBe(2 + lvl * 2);
    }
    expect(
      getDerivedStats({ drillLevel: 0, droneLevel: 0, capacitorLevel: 99 })
        .maxOfflineHours,
    ).toBe(12);
  });
});

describe('Test Group B — Geological progression', () => {
  it('resolves exact layer boundaries and resistance values deterministically', () => {
    const at0 = getLayerForDepth(0);
    expect(at0.id).toBe('crust');
    expect(at0.resistance).toBe(1);
    expect(at0.progressPercent).toBe(0);
    expect(at0.remainingMeters).toBe(35_000);
    expect(at0.isComplete).toBe(false);

    const at34999 = getLayerForDepth(34_999);
    expect(at34999.id).toBe('crust');
    expect(at34999.resistance).toBe(1);
    expect(at34999.remainingMeters).toBe(1);

    const at35000 = getLayerForDepth(35_000);
    expect(at35000.id).toBe('mantle');
    expect(at35000.resistance).toBe(10);
    expect(at35000.progressPercent).toBe(0);
    expect(at35000.remainingMeters).toBe(2_865_000);

    const at2899999 = getLayerForDepth(2_899_999);
    expect(at2899999.id).toBe('mantle');
    expect(at2899999.resistance).toBe(10);
    expect(at2899999.remainingMeters).toBe(1);

    const at2900000 = getLayerForDepth(2_900_000);
    expect(at2900000.id).toBe('core');
    expect(at2900000.resistance).toBe(100);
    expect(at2900000.progressPercent).toBe(0);
    expect(at2900000.remainingMeters).toBe(3_471_000);

    const atMax = getLayerForDepth(EARTH_TOTAL_DEPTH_METERS);
    expect(atMax.id).toBe('core');
    expect(atMax.resistance).toBe(100);
    expect(atMax.progressPercent).toBe(100);
    expect(atMax.remainingMeters).toBe(0);
    expect(atMax.isComplete).toBe(true);
  });

  it('safely clamps negative, excessive, and non-finite depths', () => {
    expect(getLayerForDepth(-500).clampedDepthMeters).toBe(0);
    expect(getLayerForDepth(-500).id).toBe('crust');
    expect(getLayerForDepth(Number.NaN).clampedDepthMeters).toBe(0);
    expect(getLayerForDepth(Number.POSITIVE_INFINITY).clampedDepthMeters).toBe(0);

    const over = getLayerForDepth(99_999_999);
    expect(over.clampedDepthMeters).toBe(EARTH_TOTAL_DEPTH_METERS);
    expect(over.isComplete).toBe(true);
    expect(over.progressPercent).toBe(100);
    expect(over.remainingMeters).toBe(0);
  });

  it('never reduces personal ore earnings under Mantle or Core resistance', () => {
    const player = { ...createInitialPlayerState(1000), drillLevel: 9 }; // 10 ore/tap, 10 power/tap

    const crust = applyManualDig(player, 0);
    expect(crust.oreEarned).toBe(10);
    expect(crust.metersDug).toBe(10);

    const mantle = applyManualDig(player, 35_000);
    expect(mantle.oreEarned).toBe(10);
    expect(mantle.metersDug).toBe(1);

    const core = applyManualDig(player, 2_900_000);
    expect(core.oreEarned).toBe(10);
    expect(core.metersDug).toBe(0.1);
  });
});

describe('Test Group C — Simulation', () => {
  it('generates zero passive production at drone level 0', () => {
    const initial = createInitialPlayerState(1000);
    const ticked = applyPassiveTick(initial, 10, 0);
    expect(ticked.oreEarned).toBe(0);
    expect(ticked.metersDug).toBe(0);
    expect(ticked.nextState.ore).toBe(0);
    expect(ticked.nextState.pendingMeters).toBe(0);
  });

  it('produces identical results for five 200ms ticks and one 1-second tick including Core fractional values', () => {
    const base = { ...createInitialPlayerState(1000), droneLevel: 1 };

    // Crust (1x), Mantle (10x), and Core (100x)
    for (const depth of [0, 35_000, 2_900_000]) {
      let multi = base;
      for (let i = 0; i < 5; i++) {
        multi = applyPassiveTick(multi, 0.2, depth).nextState;
      }
      const single = applyPassiveTick(base, 1.0, depth).nextState;

      expect(multi.ore).toBe(single.ore);
      expect(multi.pendingMeters).toBe(single.pendingMeters);
    }

    // Small Core-layer contributions (droneLevel 1, 200ms tick -> 0.002m) are preserved
    const coreTick = applyPassiveTick(base, 0.2, 2_900_000);
    expect(coreTick.metersDug).toBe(0.002);
    expect(coreTick.nextState.pendingMeters).toBe(0.002);
  });

  it('rejects negative and non-finite tick durations without corrupting state', () => {
    const base = { ...createInitialPlayerState(1000), droneLevel: 5, ore: 10 };
    expect(applyPassiveTick(base, -5, 0).nextState.ore).toBe(10);
    expect(applyPassiveTick(base, Number.NaN, 0).nextState.ore).toBe(10);
    expect(applyPassiveTick(base, Number.POSITIVE_INFINITY, 0).nextState.ore).toBe(10);
  });
});

describe('Test Group D — Offline earnings', () => {
  it('calculates normal, zero, negative, and capped offline earnings across resistances', () => {
    // 100s at 3 ore/s, 3 power/s, Mantle (10x)
    const normal = calculateOfflineEarnings(0, 100_000, 3, 3, 7200, 10);
    expect(normal.elapsedSeconds).toBe(100);
    expect(normal.oreEarned).toBe(300);
    expect(normal.metersDug).toBe(30);
    expect(normal.capped).toBe(false);

    // Zero elapsed
    const zero = calculateOfflineEarnings(5000, 5000, 3, 3, 7200, 1);
    expect(zero.elapsedSeconds).toBe(0);
    expect(zero.oreEarned).toBe(0);
    expect(zero.metersDug).toBe(0);

    // Negative elapsed (clock skew)
    const negative = calculateOfflineEarnings(10_000, 5_000, 3, 3, 7200, 1);
    expect(negative.elapsedSeconds).toBe(0);
    expect(negative.oreEarned).toBe(0);
    expect(negative.metersDug).toBe(0);

    // Capped at 2 hours (7200s) when away for 3 hours (10800s)
    const capped = calculateOfflineEarnings(0, 10_800_000, 1, 1, 7200, 10);
    expect(capped.elapsedSeconds).toBe(10_800);
    expect(capped.effectiveSeconds).toBe(7200);
    expect(capped.oreEarned).toBe(7200);
    expect(capped.metersDug).toBe(720);
    expect(capped.capped).toBe(true);

    // No drone -> zero earnings
    const noDrone = calculateOfflineEarnings(0, 3_600_000, 0, 0, 7200, 1);
    expect(noDrone.oreEarned).toBe(0);
    expect(noDrone.metersDug).toBe(0);
  });

  it('reconciles short absences without banner, shows banner >60s, and never duplicates rewards', () => {
    const start = {
      ...createInitialPlayerState(1_000_000),
      droneLevel: 2,
    };

    // 30s absence: earns resources, no Welcome Back banner
    const shortReturn = reconcileOfflineState(start, 1_030_000, 0);
    expect(shortReturn.nextState.ore).toBe(60);
    expect(shortReturn.nextState.pendingMeters).toBe(60);
    expect(shortReturn.summary).toBeNull();

    // Exact 60s absence: still no banner (strictly > 60s)
    const exact60 = reconcileOfflineState(start, 1_060_000, 0);
    expect(exact60.summary).toBeNull();

    // 61s absence: earns resources AND shows Welcome Back banner
    const over60 = reconcileOfflineState(start, 1_061_000, 0);
    expect(over60.nextState.ore).toBe(122);
    expect(over60.summary).not.toBeNull();
    expect(over60.summary?.oreEarned).toBe(122);

    // Repeated reconciliation at the same timestamp awards nothing extra
    const repeated = reconcileOfflineState(over60.nextState, 1_061_000, 0);
    expect(repeated.nextState.ore).toBe(122);
    expect(repeated.earnings.oreEarned).toBe(0);
    expect(repeated.summary).toBeNull();
  });
});

describe('Test Group E — Persistence, synchronization, and cache guard', () => {
  beforeEach(() => {
    resetWorldStateCacheForTests();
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
    });
  });

  it('serializes and restores fractional values and handles invalid saves safely', () => {
    const storage = createMemoryStorage();
    const state = {
      ...createInitialPlayerState(1_700_000_000_000),
      ore: 42.6,
      pendingMeters: 125.75,
      totalContributedMeters: 300,
      confirmedGlobalDepthMeters: 50_000,
      drillLevel: 3,
      droneLevel: 2,
      capacitorLevel: 1,
    };

    expect(writeGameSave(state, storage).ok).toBe(true);
    const loaded = loadGameSave(storage);
    expect(loaded.status).toBe('ok');
    if (loaded.status === 'ok') {
      expect(loaded.state.ore).toBe(42.6);
      expect(loaded.state.pendingMeters).toBe(125.75);
      expect(loaded.state.drillLevel).toBe(3);
      expect(loaded.state.droneLevel).toBe(2);
      expect(loaded.state.capacitorLevel).toBe(1);
    }

    // Verify no derived fields or credentials are serialized
    const serialized = serializeSave(state);
    expect('orePerTap' in serialized).toBe(false);
    expect('idToken' in serialized).toBe(false);

    // Invalid JSON / unsupported version / negative numbers
    expect(parseAndValidateSave('{bad json').status).toBe('invalid');
    expect(parseAndValidateSave(JSON.stringify({ version: 99 })).status).toBe(
      'invalid',
    );
    expect(
      parseAndValidateSave(JSON.stringify({ ...serialized, ore: -5 })).status,
    ).toBe('invalid');

    // Corrupted save is backed up rather than silently wiped
    storage.setItem(SAVE_STORAGE_KEY, '{corrupt');
    const badLoad = loadGameSave(storage);
    expect(badLoad.status).toBe('invalid');
    expect(storage.getItem(CORRUPTED_SAVE_BACKUP_KEY)).toBe('{corrupt');
  });

  it('prevents sync below 1 whole meter and caps large batches at MAX_SYNC_BATCH_METERS', () => {
    expect(calculateSyncBatchMeters(0.99, 0)).toBe(0);
    expect(calculateSyncBatchMeters(25_450.75, 0)).toBe(MAX_SYNC_BATCH_METERS);
    expect(
      calculateSyncBatchMeters(500, EARTH_TOTAL_DEPTH_METERS - 10),
    ).toBe(10);
    expect(calculateSyncBatchMeters(500, EARTH_TOTAL_DEPTH_METERS)).toBe(0);
  });

  it('preserves fractional meters and in-flight digs during successful sync', async () => {
    const storage = createMemoryStorage();
    useGameStore.getState().hydrateGame(1_000_000, storage);
    useGameStore.setState({ pendingMeters: 125.75, confirmedGlobalDepthMeters: 500 });

    const mockFetch: FetchLike = vi.fn(async (_input, init) => {
      // Simulate player digging +10m while HTTP request is in flight!
      useGameStore.setState((s) => ({ pendingMeters: s.pendingMeters + 10 }));
      const body = JSON.parse(String(init?.body)) as {
        submissionId: string;
        deltaMeters: number;
      };
      expect(body.deltaMeters).toBe(125);
      return new Response(
        JSON.stringify({
          ok: true,
          submissionId: body.submissionId,
          acceptedDeltaMeters: 125,
          alreadyApplied: false,
          world: {
            id: 'earth',
            total_depth_meters: 625,
            updated_at: '2026-12-28T11:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await useGameStore.getState().syncContributions(async () => 'fake-token', {
      fetchImpl: mockFetch,
      storage,
      generateId: () => 'sub-flight-1',
    });

    const after = useGameStore.getState();
    expect(after.pendingMeters).toBe(10.75);
    expect(after.totalContributedMeters).toBe(125);
    expect(after.confirmedGlobalDepthMeters).toBe(625);
    expect(after.unresolvedSubmission).toBeNull();
  });

  it('preserves pending meters and reuses original submissionId on retry without double-crediting', async () => {
    const storage = createMemoryStorage();
    useGameStore.getState().hydrateGame(1_000_000, storage);
    useGameStore.setState({ pendingMeters: 25.5, confirmedGlobalDepthMeters: 100 });

    const seenIds: string[] = [];
    let attempt = 0;

    const mockFetch: FetchLike = vi.fn(async (_input, init) => {
      attempt += 1;
      const body = JSON.parse(String(init?.body)) as {
        submissionId: string;
        deltaMeters: number;
      };
      seenIds.push(body.submissionId);

      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'Temporary outage' }), {
          status: 503,
        });
      }

      // Second attempt: server confirms the original submission (idempotent retry)
      return new Response(
        JSON.stringify({
          ok: true,
          submissionId: body.submissionId,
          acceptedDeltaMeters: 25,
          alreadyApplied: true,
          world: {
            id: 'earth',
            total_depth_meters: 125,
            updated_at: '2026-12-28T11:05:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const idGen = vi.fn(() => `gen-id-${seenIds.length + 1}`);

    // 1st attempt fails
    await useGameStore.getState().syncContributions(async () => 'tok', {
      fetchImpl: mockFetch,
      storage,
      generateId: idGen,
    });
    expect(useGameStore.getState().pendingMeters).toBe(25.5);
    expect(useGameStore.getState().totalContributedMeters).toBe(0);
    expect(useGameStore.getState().unresolvedSubmission?.submissionId).toBe(
      'gen-id-1',
    );
    expect(useGameStore.getState().syncState).toBe('retry_available');

    // 2nd attempt retries with the EXACT SAME submissionId
    await useGameStore.getState().syncContributions(async () => 'tok', {
      fetchImpl: mockFetch,
      storage,
      generateId: idGen,
    });

    expect(seenIds).toEqual(['gen-id-1', 'gen-id-1']);
    expect(idGen).toHaveBeenCalledTimes(1);
    expect(useGameStore.getState().pendingMeters).toBe(0.5);
    expect(useGameStore.getState().totalContributedMeters).toBe(25);
    expect(useGameStore.getState().unresolvedSubmission).toBeNull();
  });

  it('prevents an in-flight GET /api/world refresh from overwriting a higher depth from POST /api/dig', async () => {
    let resolveSlowFetch!: (val: {
      id: string;
      total_depth_meters: number;
      updated_at: string;
    }) => void;

    const slowFetch = new Promise<{
      id: string;
      total_depth_meters: number;
      updated_at: string;
    }>((resolve) => {
      resolveSlowFetch = resolve;
    });

    const getPromise = getCachedWorldState(() => slowFetch);

    // While GET is in-flight, POST /api/dig confirms a higher depth (50)
    setCachedWorldState({
      id: 'earth',
      total_depth_meters: 50,
      updated_at: '2026-12-28T11:10:00Z',
    });

    // Now the stale GET resolves with older depth (10)
    resolveSlowFetch({
      id: 'earth',
      total_depth_meters: 10,
      updated_at: '2026-12-28T11:09:59Z',
    });

    const getResult = await getPromise;
    expect(getResult.data.total_depth_meters).toBe(50);

    // Subsequent cache hit must also retain 50
    const nextHit = await getCachedWorldState(async () => ({
      id: 'earth',
      total_depth_meters: 1,
      updated_at: '2026-12-28T11:00:00Z',
    }));
    expect(nextHit.cacheStatus).toBe('hit');
    expect(nextHit.data.total_depth_meters).toBe(50);
  });
});
