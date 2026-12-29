import { generation } from './generation';
import { admission } from './admission';
import type { FetchLike } from './sync';

export interface MinerProfile {
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  totalMeters: number;
  rerollCooldownSeconds: number;
}

export interface LeaderboardEntry {
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  totalMeters: number;
}

export interface ActivityEvent {
  eventId: string;
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  deltaMeters: number;
  createdAt: string;
}

export interface CommunityFullResponse {
  leaderboard: LeaderboardEntry[];
  totalUniqueDiggers: number;
  recentActivity: ActivityEvent[];
  leaderboardUpdatedAt: string;
  activityUpdatedAt: string;
  stale: boolean;
}

export interface CommunityActivityResponse {
  recentActivity: ActivityEvent[];
  activityUpdatedAt: string;
  stale: boolean;
}

export type ProfileUpdateResult =
  | { status: 'ok'; profile: MinerProfile }
  | { status: 'cooldown'; retryAfterSeconds: number; message: string }
  | { status: 'error'; message: string };

function validProfile(value: unknown): value is MinerProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const p = value as Partial<MinerProfile>;
  return (
    typeof p.publicPlayerId === 'string' && p.publicPlayerId.trim().length > 0 &&
    typeof p.displayName === 'string' && p.displayName.trim().length > 0 &&
    (p.countryCode === null || (typeof p.countryCode === 'string' && /^[A-Z]{2}$/.test(p.countryCode))) &&
    typeof p.totalMeters === 'number' && Number.isSafeInteger(p.totalMeters) && p.totalMeters >= 0 &&
    typeof p.rerollCooldownSeconds === 'number' && Number.isSafeInteger(p.rerollCooldownSeconds) &&
    p.rerollCooldownSeconds >= 0
  );
}

export async function fetchProfile(
  idToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<MinerProfile | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl('/api/profile', {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: controller.signal,
    });
    if (res.status !== 200) throw new Error(`Profile read failed (${res.status})`);
    const data: unknown = await res.json();
    controller.signal.throwIfAborted();
    // Only this explicit negative response permits replacing a guest identity.
    if (data && typeof data === 'object' && 'exists' in data && 'profile' in data) {
      if (data.exists === false && data.profile === null && Object.keys(data).length === 2) return null;
      if (data.exists === true && validProfile(data.profile)) return data.profile;
    }
    throw new Error('Invalid miner profile response');
  } finally {
    clearTimeout(timer);
  }
}

export async function postRerollCallsign(
  idToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<ProfileUpdateResult> {
  try {
    const res = await admission.write(fetchImpl, '/api/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'reroll' }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: MinerProfile;
      error?: string;
      retryAfterSeconds?: number;
    };

    if (res.ok && payload.ok && validProfile(payload.profile)) {
      return { status: 'ok', profile: payload.profile };
    }
    if (res.status === 429) {
      const headerSec = Number(res.headers.get('Retry-After'));
      const retryAfterSeconds =
        typeof payload.retryAfterSeconds === 'number' && payload.retryAfterSeconds > 0
          ? payload.retryAfterSeconds
          : Number.isFinite(headerSec) && headerSec > 0
            ? Math.ceil(headerSec)
            : 60;
      return {
        status: 'cooldown',
        retryAfterSeconds,
        message:
          payload.error ?? `Please wait ${retryAfterSeconds}s before rerolling.`,
      };
    }
    return {
      status: 'error',
      message: payload.error ?? `Could not reroll callsign (${res.status})`,
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function postUpdateCountry(
  idToken: string,
  countryCode: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<ProfileUpdateResult> {
  try {
    const res = await admission.write(fetchImpl, '/api/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'set_country', countryCode }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: MinerProfile;
      error?: string;
    };

    if (res.ok && payload.ok && validProfile(payload.profile)) {
      return { status: 'ok', profile: payload.profile };
    }
    return {
      status: 'error',
      message: payload.error ?? `Could not update country (${res.status})`,
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function fetchCommunityActivity(
  fetchImpl: FetchLike = fetch,
): Promise<CommunityActivityResponse> {
  const res = await fetchImpl('/api/community?view=activity', admission.enabled ? {method:'GET',cache:'no-store',headers:{'X-Deeper-Generation':String(generation)}} : { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Activity read failed (${res.status})`);
  }
  const data = (await res.json()) as Partial<CommunityActivityResponse>;
  return {
    recentActivity: Array.isArray(data.recentActivity) ? data.recentActivity : [],
    activityUpdatedAt: data.activityUpdatedAt ?? new Date().toISOString(),
    stale: Boolean(data.stale),
  };
}

export async function fetchCommunityFull(
  fetchImpl: FetchLike = fetch,
): Promise<CommunityFullResponse> {
  const res = await fetchImpl('/api/community', admission.enabled ? {method:'GET',cache:'no-store',headers:{'X-Deeper-Generation':String(generation)}} : { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Community read failed (${res.status})`);
  }
  const data = (await res.json()) as Partial<CommunityFullResponse>;
  return {
    leaderboard: Array.isArray(data.leaderboard) ? data.leaderboard : [],
    totalUniqueDiggers:
      typeof data.totalUniqueDiggers === 'number' &&
      Number.isFinite(data.totalUniqueDiggers)
        ? data.totalUniqueDiggers
        : 0,
    recentActivity: Array.isArray(data.recentActivity) ? data.recentActivity : [],
    leaderboardUpdatedAt: data.leaderboardUpdatedAt ?? new Date().toISOString(),
    activityUpdatedAt: data.activityUpdatedAt ?? new Date().toISOString(),
    stale: Boolean(data.stale),
  };
}
