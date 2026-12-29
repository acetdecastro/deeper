import type { WorldState } from './sqlConnect.js';

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  data: WorldState;
  fetchedAt: number;
}

export type CacheStatus = 'hit' | 'miss' | 'deduped';

let cached: CacheEntry | null = null;
let pending: Promise<WorldState> | null = null;

/**
 * Updates cached world state monotonically so an in-flight GET /api/world
 * refresh can never overwrite a higher total_depth_meters already confirmed
 * by a concurrent POST /api/dig request.
 */
function mergeWorldState(incoming: WorldState): WorldState {
  if (cached && cached.data.total_depth_meters > incoming.total_depth_meters) {
    return cached.data;
  }
  cached = { data: incoming, fetchedAt: Date.now() };
  return incoming;
}

/**
 * Lazy, request-driven in-memory cache (60s TTL) with concurrent request
 * deduplication. Intentionally uses no background timers/setInterval so Cloud
 * SQL can scale to zero when idle.
 */
export async function getCachedWorldState(
  fetcher: () => Promise<WorldState>,
): Promise<{ data: WorldState; cacheStatus: CacheStatus }> {
  const now = Date.now();
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return { data: cached.data, cacheStatus: 'hit' };
  }

  if (pending) {
    const data = await pending;
    return { data, cacheStatus: 'deduped' };
  }

  const started = epoch;
  pending = fetcher()
    .then((data) => started === epoch ? mergeWorldState(data) : data)
    .finally(() => {
      if (started === epoch) pending = null;
    });

  const data = await pending;
  return { data, cacheStatus: 'miss' };
}

export function setCachedWorldState(data: WorldState): void {
  mergeWorldState(data);
}

let epoch = 0;
export const resetWorldStateCacheForTests = resetWorldStateCache;
export function resetWorldStateCache(): void {
  epoch++;
  cached = null;
  pending = null;
}
