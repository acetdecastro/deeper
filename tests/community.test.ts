import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVITY_CACHE_TTL_MS,
  LEADERBOARD_CACHE_TTL_MS,
  getCachedLeaderboard,
  getCachedRecentActivity,
  recordRecentActivityEvent,
  resetCommunityCachesForTests,
  updateCachedPlayerAppearance,
  type LeaderboardSnapshot,
  type PublicActivityEvent,
} from '../server/communityCache.js';
import { normalizeValidatedCountryCode } from '../server/countries.js';
import { countryCodeToFlag } from '../src/game/countries';
import {
  applyPassiveTick,
  calculateOfflineEarnings,
  createInitialPlayerState,
} from '../src/game/engine/simulation';
import {
  formatContributionPercent,
  formatEarthCompletionPercent,
  formatRelativeTime,
} from '../src/game/format';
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

const defaultAuth = (uid = 'uid-test', idToken = 'tok-test'): (() => Promise<AuthContext>) =>
  async () => ({ uid, idToken });

describe('Restored Engine Regressions — Zero drone & invalid durations', () => {
  it('generates zero passive production when droneLevel is 0', () => {
    const initial = createInitialPlayerState(1000);
    const res = applyPassiveTick(initial, 60);
    expect(res.oreEarned).toBe(0);
    expect(res.rawPowerEarned).toBe(0);
    expect(res.nextState.ore).toBe(0);
    expect(res.nextState.pendingRawPower).toBe(0);
  });

  it('safely ignores negative, zero, NaN, and Infinity tick durations', () => {
    const base = { ...createInitialPlayerState(1000), droneLevel: 5, ore: 10 };
    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = applyPassiveTick(base, bad);
      expect(res.oreEarned).toBe(0);
      expect(res.rawPowerEarned).toBe(0);
      expect(res.nextState.ore).toBe(10);
    }
  });

  it('safely handles invalid offline timestamps and resistance values', () => {
    const nanTime = calculateOfflineEarnings(Number.NaN, 5000, 2, 2, 7200, 1);
    expect(nanTime.oreEarned).toBe(0);
    expect(nanTime.rawPowerEarned).toBe(0);

    const zeroRes = calculateOfflineEarnings(0, 10_000, 2, 2, 7200, 0);
    expect(zeroRes.oreEarned).toBe(0);
    expect(zeroRes.rawPowerEarned).toBe(0);

    const noDrone = calculateOfflineEarnings(0, 3_600_000, 0, 0, 7200, 1);
    expect(noDrone.oreEarned).toBe(0);
    expect(noDrone.rawPowerEarned).toBe(0);
  });
});

describe('Pre-Flight Fixes — Permanent 400 handling & manual Retry-After respect', () => {
  beforeEach(() => {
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
      profile: null,
      profileLoaded: false,
      profileLoading: false,
      profileError: null,
      rerollCooldownUntil: 0,
      leaderboard: [],
      totalUniqueDiggers: 0,
      recentActivity: [],
      leaderboardUpdatedAt: null,
      activityUpdatedAt: null,
      communityLastFetchedAt: null,
      activityLastFetchedAt: null,
      communityLoading: false,
      activityLoading: false,
      communityError: null,
    });
  });

  it('stops automatic retries after HTTP 400 while preserving pendingRawPower', async () => {
    const storage = createMemoryStorage();
    useGameStore.setState({ pendingRawPower: 40, confirmedGlobalDepthMeters: 0 });

    const mockFetch: FetchLike = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Invalid contribution payload' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'auto',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_000_000,
    });

    expect(useGameStore.getState().syncState).toBe('permanent_error');
    expect(useGameStore.getState().pendingRawPower).toBe(40);
    expect(useGameStore.getState().unresolvedSubmission).toBeNull();

    // Subsequent automatic triggers must NOT loop against HTTP 400
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'auto',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_500_000,
    });
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'network_recovery',
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_600_000,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('enforces server Retry-After header on manual Sync Now after HTTP 429', async () => {
    const storage = createMemoryStorage();
    useGameStore.setState({ pendingRawPower: 20, confirmedGlobalDepthMeters: 0 });

    const mockFetch: FetchLike = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Too many requests', code: 'RATE_LIMITED' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': '45',
        },
      }),
    );

    const t0 = 2_000_000;
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual',
      fetchImpl: mockFetch,
      storage,
      nowMs: t0,
    });

    expect(useGameStore.getState().manualCooldownUntil).toBe(t0 + 45_000);

    // Manual attempt 20s later must be blocked by Retry-After
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual',
      fetchImpl: mockFetch,
      storage,
      nowMs: t0 + 20_000,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Manual attempt after 45s is allowed
    await useGameStore.getState().syncContributions(defaultAuth(), {
      trigger: 'manual',
      fetchImpl: mockFetch,
      storage,
      nowMs: t0 + 45_000,
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});

describe('Phase 2B — Countries, Formatting, and Public Privacy', () => {
  it('validates ISO 3166-1 alpha-2 country codes, clearing, and flag rendering', () => {
    expect(normalizeValidatedCountryCode('ph')).toBe('PH');
    expect(normalizeValidatedCountryCode(' US ')).toBe('US');
    expect(normalizeValidatedCountryCode(null)).toBeNull();
    expect(normalizeValidatedCountryCode('')).toBeNull();
    expect(normalizeValidatedCountryCode('ZZ')).toBe('invalid');
    expect(normalizeValidatedCountryCode('Philippines')).toBe('invalid');

    expect(countryCodeToFlag('PH')).toBe('🇵🇭');
    expect(countryCodeToFlag('JP')).toBe('🇯🇵');
    expect(countryCodeToFlag(null)).toBe('');
  });

  it('formats personal contribution percentage and earth completion safely', () => {
    expect(formatContributionPercent(0, 0)).toBe('0%');
    expect(formatContributionPercent(100, 0)).toBe('0%');
    expect(formatContributionPercent(0, 10_000)).toBe('0%');
    expect(formatContributionPercent(1, 100_000)).toBe('<0.01%');
    expect(formatContributionPercent(250, 1000)).toBe('25.00%');

    expect(formatEarthCompletionPercent(0)).toBe('0%');
    expect(formatEarthCompletionPercent(100)).toBe('<0.01%');
    expect(formatEarthCompletionPercent(6_371_000)).toBe('100.00%');

    expect(formatRelativeTime('2026-12-28T12:00:00Z', Date.parse('2026-12-28T12:00:05Z'))).toBe('just now');
    expect(formatRelativeTime('2026-12-28T12:00:00Z', Date.parse('2026-12-28T12:02:00Z'))).toBe('2m ago');
  });
});

describe('Phase 2B — Community Lazy Caches (Leaderboard 15m + Activity 60s)', () => {
  beforeEach(() => {
    resetCommunityCachesForTests();
  });

  it('deduplicates concurrent leaderboard refreshes, respects 15m TTL, and serves stale on upstream error', async () => {
    let calls = 0;
    const fetcher = vi.fn(async (): Promise<LeaderboardSnapshot> => {
      calls += 1;
      if (calls === 2) {
        throw new Error('Upstream unavailable');
      }
      return {
        leaderboard: [
          {
            publicPlayerId: 'pub-1',
            displayName: 'CopperMole-42',
            countryCode: 'PH',
            totalMeters: 500,
          },
        ],
        totalUniqueDiggers: 1,
        updatedAt: '2026-12-28T12:00:00Z',
      };
    });

    const t0 = 1_000_000;
    const [a, b] = await Promise.all([
      getCachedLeaderboard(fetcher, t0),
      getCachedLeaderboard(fetcher, t0),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(a.stale).toBe(false);
    expect(b.data.leaderboard[0].displayName).toBe('CopperMole-42');

    // Within 15m TTL -> cached hit
    const hit = await getCachedLeaderboard(fetcher, t0 + 60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(hit.stale).toBe(false);

    // After 15m TTL when upstream fails -> returns safe stale snapshot
    const stale = await getCachedLeaderboard(
      fetcher,
      t0 + LEADERBOARD_CACHE_TTL_MS + 1000,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(stale.stale).toBe(true);
    expect(stale.data.leaderboard[0].displayName).toBe('CopperMole-42');
  });

  it('maintains bounded 10-event activity list, deduplicates by eventId, and preserves newly appended digs', async () => {
    const baseEvents: PublicActivityEvent[] = Array.from({ length: 12 }, (_, i) => ({
      eventId: `ev-${String(i).padStart(2, '0')}`,
      publicPlayerId: `pub-${i}`,
      displayName: `IronOtter-${10 + i}`,
      countryCode: null,
      deltaMeters: 10 + i,
      createdAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    }));

    const t0 = 2_000_000;
    const first = await getCachedRecentActivity(async () => baseEvents, t0);
    expect(first.data.recentActivity).toHaveLength(10);
    expect(first.data.recentActivity[0].eventId).toBe('ev-11');

    // Append a brand-new accepted dig immediately
    recordRecentActivityEvent({
      eventId: 'ev-new',
      publicPlayerId: 'pub-1',
      displayName: 'CopperMole-42',
      countryCode: 'PH',
      deltaMeters: 128,
      createdAt: new Date(1_700_000_100_000).toISOString(),
    });

    // Stale DB refresh after 60s without ev-new must not drop ev-new
    const afterRefresh = await getCachedRecentActivity(
      async () => baseEvents,
      t0 + ACTIVITY_CACHE_TTL_MS + 1000,
    );
    expect(afterRefresh.data.recentActivity).toHaveLength(10);
    expect(afterRefresh.data.recentActivity[0].eventId).toBe('ev-new');

    // Profile appearance update propagates without extra DB query
    updateCachedPlayerAppearance('pub-1', 'QuartzDuck-18', 'JP');
    const updated = await getCachedRecentActivity(
      async () => baseEvents,
      t0 + ACTIVITY_CACHE_TTL_MS + 2000,
    );
    expect(updated.data.recentActivity[0].displayName).toBe('QuartzDuck-18');
    expect(updated.data.recentActivity[0].countryCode).toBe('JP');

    // Ensure no private fields exist on public objects
    const serialized = JSON.stringify(updated.data.recentActivity[0]);
    expect(serialized).not.toContain('player_uid');
    expect(serialized).not.toContain('submissionId');
  });
});

describe('Phase 2B — Profile Reroll Cooldown & Country Store Actions', () => {
  beforeEach(() => {
    useGameStore.setState({
      profile: null,
      profileLoaded: false,
      profileLoading: false,
      profileError: null,
      rerollCooldownUntil: 0,
    });
  });

  it('handles callsign reroll 60s server cooldown and country updates', async () => {
    const mockFetch: FetchLike = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        action: string;
        countryCode?: string | null;
      };
      if (body.action === 'reroll') {
        return new Response(
          JSON.stringify({
            ok: true,
            profile: {
              publicPlayerId: 'pub-self',
              displayName: 'RustyFox-07',
              countryCode: null,
              totalMeters: 50,
              rerollCooldownSeconds: 60,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          profile: {
            publicPlayerId: 'pub-self',
            displayName: 'RustyFox-07',
            countryCode: body.countryCode ?? null,
            totalMeters: 50,
            rerollCooldownSeconds: 55,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const t0 = 5_000_000;
    await useGameStore.getState().rerollCallsign(defaultAuth(), mockFetch, t0);
    expect(useGameStore.getState().profile?.displayName).toBe('RustyFox-07');
    expect(useGameStore.getState().rerollCooldownUntil).toBe(t0 + 60_000);

    // Reroll within 60s cooldown is blocked client-side too
    await useGameStore.getState().rerollCallsign(defaultAuth(), mockFetch, t0 + 10_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Country update preserves identity & score
    await useGameStore.getState().updateCountry(defaultAuth(), 'PH', mockFetch);
    expect(useGameStore.getState().profile?.countryCode).toBe('PH');
    expect(useGameStore.getState().profile?.publicPlayerId).toBe('pub-self');
    expect(useGameStore.getState().profile?.totalMeters).toBe(50);

    // Clearing country works
    await useGameStore.getState().updateCountry(defaultAuth(), null, mockFetch);
    expect(useGameStore.getState().profile?.countryCode).toBeNull();
  });
});
