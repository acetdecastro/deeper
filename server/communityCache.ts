export interface PublicLeaderboardEntry {
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  totalMeters: number;
}

export interface LeaderboardSnapshot {
  leaderboard: PublicLeaderboardEntry[];
  totalUniqueDiggers: number;
  updatedAt: string;
}

export interface PublicActivityEvent {
  eventId: string;
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  deltaMeters: number;
  createdAt: string;
}

export interface ActivitySnapshot {
  recentActivity: PublicActivityEvent[];
  updatedAt: string;
}

export const LEADERBOARD_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const ACTIVITY_CACHE_TTL_MS = 60 * 1000; // 60 seconds
const MAX_ACTIVITY_EVENTS = 10;
const MAX_APPEARANCE_OVERRIDES = 500;

interface CacheBox<T> {
  data: T;
  fetchedAt: number;
  hydrated: boolean;
}

interface AppearanceOverride {
  displayName: string;
  countryCode: string | null;
  updatedAtMs: number;
}

let leaderboardCache: CacheBox<LeaderboardSnapshot> | null = null;
let leaderboardPending: Promise<LeaderboardSnapshot> | null = null;

let activityCache: CacheBox<ActivitySnapshot> | null = null;
let activityPending: Promise<ActivitySnapshot> | null = null;

const appearanceOverrides = new Map<string, AppearanceOverride>();

function pruneAppearanceOverrides(nowMs: number): void {
  const cutoff = nowMs - LEADERBOARD_CACHE_TTL_MS;
  for (const [id, override] of appearanceOverrides) {
    if (override.updatedAtMs < cutoff) {
      appearanceOverrides.delete(id);
    }
  }
  while (appearanceOverrides.size > MAX_APPEARANCE_OVERRIDES) {
    const oldestKey = appearanceOverrides.keys().next().value;
    if (!oldestKey) break;
    appearanceOverrides.delete(oldestKey);
  }
}

function applyAppearanceOverridesToLeaderboard(
  entries: PublicLeaderboardEntry[],
  refreshStartedAt: number,
): PublicLeaderboardEntry[] {
  if (appearanceOverrides.size === 0) return entries;
  return entries.map((entry) => {
    const override = appearanceOverrides.get(entry.publicPlayerId);
    if (override && override.updatedAtMs >= refreshStartedAt) {
      return {
        ...entry,
        displayName: override.displayName,
        countryCode: override.countryCode,
      };
    }
    return entry;
  });
}

function applyAppearanceOverridesToActivity(
  events: PublicActivityEvent[],
  refreshStartedAt: number,
): PublicActivityEvent[] {
  if (appearanceOverrides.size === 0) return events;
  return events.map((ev) => {
    const override = appearanceOverrides.get(ev.publicPlayerId);
    if (override && override.updatedAtMs >= refreshStartedAt) {
      return {
        ...ev,
        displayName: override.displayName,
        countryCode: override.countryCode,
      };
    }
    return ev;
  });
}

function mergeActivityEvents(
  incoming: PublicActivityEvent[],
  existing: PublicActivityEvent[],
): PublicActivityEvent[] {
  const byId = new Map<string, PublicActivityEvent>();
  for (const ev of existing) {
    byId.set(ev.eventId, ev);
  }
  for (const ev of incoming) {
    byId.set(ev.eventId, ev);
  }
  return Array.from(byId.values())
    .sort((a, b) => {
      const timeDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return b.eventId.localeCompare(a.eventId);
    })
    .slice(0, MAX_ACTIVITY_EVENTS);
}

/**
 * Lazy 15-minute leaderboard + total unique diggers cache.
 * Zero background timers, shared in-flight promise deduplication,
 * appearance-override race protection, and safe stale fallback on errors.
 */
export async function getCachedLeaderboard(
  fetcher: () => Promise<LeaderboardSnapshot>,
  nowMs: number = Date.now(),
): Promise<{ data: LeaderboardSnapshot; stale: boolean }> {
  if (
    leaderboardCache &&
    leaderboardCache.hydrated &&
    nowMs - leaderboardCache.fetchedAt < LEADERBOARD_CACHE_TTL_MS
  ) {
    return { data: leaderboardCache.data, stale: false };
  }

  if (leaderboardPending) {
    try {
      const data = await leaderboardPending;
      return { data, stale: false };
    } catch (err) {
      if (leaderboardCache) {
        return { data: leaderboardCache.data, stale: true };
      }
      throw err;
    }
  }

  const started = epoch;
  const refreshStartedAt = nowMs;
  leaderboardPending = fetcher()
    .then((incoming) => {
      if (started !== epoch) throw new Error('Retired world snapshot');
      const protectedEntries = applyAppearanceOverridesToLeaderboard(
        incoming.leaderboard,
        refreshStartedAt,
      );
      const snapshot: LeaderboardSnapshot = {
        ...incoming,
        leaderboard: protectedEntries,
      };
      if (!leaderboardCache || refreshStartedAt >= leaderboardCache.fetchedAt) {
        leaderboardCache = {
          data: snapshot,
          fetchedAt: refreshStartedAt,
          hydrated: true,
        };
      }
      return leaderboardCache.data;
    })
    .finally(() => {
      if (started === epoch) leaderboardPending = null;
    });

  try {
    const data = await leaderboardPending;
    return { data, stale: false };
  } catch (err) {
    if (leaderboardCache) {
      return { data: leaderboardCache.data, stale: true };
    }
    throw err;
  }
}

/**
 * Lazy 60-second recent activity cache.
 * Distinguishes cold-start in-memory events (hydrated: false) from a fully
 * hydrated DB snapshot so historical contributions are never hidden on cold start.
 */
export async function getCachedRecentActivity(
  fetcher: () => Promise<PublicActivityEvent[]>,
  nowMs: number = Date.now(),
): Promise<{ data: ActivitySnapshot; stale: boolean }> {
  if (
    activityCache &&
    activityCache.hydrated &&
    nowMs - activityCache.fetchedAt < ACTIVITY_CACHE_TTL_MS
  ) {
    return { data: activityCache.data, stale: false };
  }

  if (activityPending) {
    try {
      const data = await activityPending;
      return { data, stale: false };
    } catch (err) {
      if (activityCache) {
        return { data: activityCache.data, stale: true };
      }
      throw err;
    }
  }

  const started = epoch;
  const refreshStartedAt = nowMs;
  activityPending = fetcher()
    .then((incoming) => {
      if (started !== epoch) throw new Error('Retired world snapshot');
      const merged = mergeActivityEvents(
        incoming,
        activityCache?.data.recentActivity ?? [],
      );
      const protectedEvents = applyAppearanceOverridesToActivity(
        merged,
        refreshStartedAt,
      );
      const snapshot: ActivitySnapshot = {
        recentActivity: protectedEvents,
        updatedAt: new Date(refreshStartedAt).toISOString(),
      };
      activityCache = {
        data: snapshot,
        fetchedAt: refreshStartedAt,
        hydrated: true,
      };
      return snapshot;
    })
    .finally(() => {
      if (started === epoch) activityPending = null;
    });

  try {
    const data = await activityPending;
    return { data, stale: false };
  } catch (err) {
    if (activityCache) {
      return { data: activityCache.data, stale: true };
    }
    throw err;
  }
}

/**
 * Immediately prepends a newly accepted contribution to the bounded recent
 * activity cache without marking a cold-start cache as hydrated from PostgreSQL.
 */
export function recordRecentActivityEvent(
  event: PublicActivityEvent,
  nowMs: number = Date.now(),
): void {
  const existing = activityCache?.data.recentActivity ?? [];
  const merged = mergeActivityEvents([event], existing);
  activityCache = {
    data: {
      recentActivity: merged,
      updatedAt: new Date(nowMs).toISOString(),
    },
    fetchedAt: activityCache ? activityCache.fetchedAt : 0,
    hydrated: activityCache ? activityCache.hydrated : false,
  };
}

/**
 * Updates display name / country code in cached activity & leaderboard entries
 * and records a timestamped override so older in-flight DB refreshes cannot
 * restore stale profile fields.
 */
export function updateCachedPlayerAppearance(
  publicPlayerId: string,
  displayName: string,
  countryCode: string | null,
  nowMs: number = Date.now(),
): void {
  appearanceOverrides.set(publicPlayerId, {
    displayName,
    countryCode,
    updatedAtMs: nowMs,
  });
  pruneAppearanceOverrides(nowMs);

  if (activityCache) {
    activityCache = {
      ...activityCache,
      data: {
        ...activityCache.data,
        recentActivity: activityCache.data.recentActivity.map((ev) =>
          ev.publicPlayerId === publicPlayerId
            ? { ...ev, displayName, countryCode }
            : ev,
        ),
      },
    };
  }
  if (leaderboardCache) {
    leaderboardCache = {
      ...leaderboardCache,
      data: {
        ...leaderboardCache.data,
        leaderboard: leaderboardCache.data.leaderboard.map((entry) =>
          entry.publicPlayerId === publicPlayerId
            ? { ...entry, displayName, countryCode }
            : entry,
        ),
      },
    };
  }
}

let epoch = 0;
export const resetCommunityCachesForTests = resetCommunityCaches;
export function resetCommunityCaches(): void {
  epoch++;
  leaderboardCache = null;
  leaderboardPending = null;
  activityCache = null;
  activityPending = null;
  appearanceOverrides.clear();
}
