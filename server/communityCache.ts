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

interface CacheBox<T> {
  data: T;
  fetchedAt: number;
}

let leaderboardCache: CacheBox<LeaderboardSnapshot> | null = null;
let leaderboardPending: Promise<LeaderboardSnapshot> | null = null;

let activityCache: CacheBox<ActivitySnapshot> | null = null;
let activityPending: Promise<ActivitySnapshot> | null = null;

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
 * and safe stale snapshot fallback on temporary upstream failures.
 */
export async function getCachedLeaderboard(
  fetcher: () => Promise<LeaderboardSnapshot>,
  nowMs: number = Date.now(),
): Promise<{ data: LeaderboardSnapshot; stale: boolean }> {
  if (
    leaderboardCache &&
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

  const refreshStartedAt = nowMs;
  leaderboardPending = fetcher()
    .then((incoming) => {
      // Do not overwrite a newer snapshot if another refresh already landed
      if (!leaderboardCache || refreshStartedAt >= leaderboardCache.fetchedAt) {
        leaderboardCache = { data: incoming, fetchedAt: refreshStartedAt };
      }
      return leaderboardCache.data;
    })
    .finally(() => {
      leaderboardPending = null;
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
 * Merges incoming DB events with any newer in-memory events appended from
 * POST /api/dig so stale refreshes never drop newly accepted contributions.
 */
export async function getCachedRecentActivity(
  fetcher: () => Promise<PublicActivityEvent[]>,
  nowMs: number = Date.now(),
): Promise<{ data: ActivitySnapshot; stale: boolean }> {
  if (activityCache && nowMs - activityCache.fetchedAt < ACTIVITY_CACHE_TTL_MS) {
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

  activityPending = fetcher()
    .then((incoming) => {
      const merged = mergeActivityEvents(
        incoming,
        activityCache?.data.recentActivity ?? [],
      );
      const snapshot: ActivitySnapshot = {
        recentActivity: merged,
        updatedAt: new Date(nowMs).toISOString(),
      };
      activityCache = { data: snapshot, fetchedAt: nowMs };
      return snapshot;
    })
    .finally(() => {
      activityPending = null;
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
 * activity cache without rebuilding the 15-minute leaderboard cache.
 */
export function recordRecentActivityEvent(event: PublicActivityEvent): void {
  const existing = activityCache?.data.recentActivity ?? [];
  const merged = mergeActivityEvents([event], existing);
  activityCache = {
    data: {
      recentActivity: merged,
      updatedAt: new Date().toISOString(),
    },
    fetchedAt: activityCache ? activityCache.fetchedAt : Date.now(),
  };
}

/**
 * Updates display name / country code in cached activity & leaderboard entries
 * when a player edits their profile (avoids extra DB queries).
 */
export function updateCachedPlayerAppearance(
  publicPlayerId: string,
  displayName: string,
  countryCode: string | null,
): void {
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

export function resetCommunityCachesForTests(): void {
  leaderboardCache = null;
  leaderboardPending = null;
  activityCache = null;
  activityPending = null;
}
