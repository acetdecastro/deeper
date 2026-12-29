import { generation } from './generation';
import { admission } from './admission';
import type { PendingSubmissionKind } from '../game/types';

export interface WorldApiResponse {
  id: string;
  total_depth_meters: number;
  updated_at: string;
  cache?: string;
}

export interface ConfirmedPlayerSnapshot {
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  totalMeters: number;
}

export type DigSubmitResult =
  | {
      status: 'ok';
      submissionId: string;
      acceptedRawPower: number;
      rejectedRawPower: number;
      acceptedDeltaMeters: number;
      alreadyApplied: boolean;
      world: WorldApiResponse;
      player: ConfirmedPlayerSnapshot | null;
    }
  | { status: 'excavation_complete'; message: string }
  | { status: 'conflict'; message: string }
  | { status: 'bad_request'; message: string }
  | { status: 'rate_limited'; retryAfterMs: number | null; message: string }
  | { status: 'unauthorized'; message: string }
  | { status: 'invalid_ack'; message: string }
  | { status: 'error'; retryable: true; message: string };

export type FetchLike = typeof fetch;

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diff = parsedDate - Date.now();
    return diff > 0 ? diff : null;
  }
  return null;
}

function parseOptionalPlayer(raw: unknown): ConfirmedPlayerSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.publicPlayerId !== 'string' ||
    typeof obj.displayName !== 'string' ||
    typeof obj.totalMeters !== 'number' ||
    !Number.isFinite(obj.totalMeters)
  ) {
    return null;
  }
  return {
    publicPlayerId: obj.publicPlayerId,
    displayName: obj.displayName,
    countryCode: typeof obj.countryCode === 'string' ? obj.countryCode : null,
    totalMeters: Math.max(0, Math.floor(obj.totalMeters)),
  };
}

export async function fetchWorldFromServer(
  fetchImpl: FetchLike = fetch,
): Promise<WorldApiResponse> {
  const res = await fetchImpl('/api/world', admission.enabled ? {method:'GET',cache:'no-store',headers:{'X-Deeper-Generation':String(generation)}} : { method: 'GET' });
  if (!res.ok) {
    throw new Error(`World read failed (${res.status})`);
  }
  const data = (await res.json()) as Partial<WorldApiResponse>;
  if (
    typeof data.total_depth_meters !== 'number' ||
    !Number.isFinite(data.total_depth_meters) ||
    data.total_depth_meters < 0
  ) {
    throw new Error('Invalid world response payload');
  }
  return {
    id: data.id ?? 'earth',
    total_depth_meters: data.total_depth_meters,
    updated_at: data.updated_at ?? new Date().toISOString(),
    cache: data.cache,
  };
}

export interface SubmitDigBatchParams {
  submissionId: string;
  kind: PendingSubmissionKind;
  amount: number;
  idToken: string;
  fetchImpl?: FetchLike;
  keepalive?: boolean;
  signal?: AbortSignal;
}

export async function submitDigBatch({
  submissionId,
  kind,
  amount,
  idToken,
  fetchImpl = fetch,
  keepalive = false,
  signal,
}: SubmitDigBatchParams): Promise<DigSubmitResult> {
  const requestBody =
    kind === 'rawPower'
      ? { submissionId, rawPower: amount }
      : { submissionId, deltaMeters: amount };

  try {
    const res = await admission.write(fetchImpl, '/api/dig', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(requestBody),
      ...(keepalive ? { keepalive: true } : {}),
    });

    const payload = (await res.json().catch(() => null)) as {
      ok?: unknown;
      submissionId?: unknown;
      error?: unknown;
      code?: unknown;
      acceptedRawPower?: unknown;
      rejectedRawPower?: unknown;
      acceptedDeltaMeters?: unknown;
      alreadyApplied?: unknown;
      world?: Partial<WorldApiResponse>;
      player?: unknown;
    } | null;

    if (res.ok) {
      // Pre-2C servers leave all unspent power pending.
      const rejected = payload?.rejectedRawPower === undefined ? 0 : payload.rejectedRawPower;
      if (
        !payload ||
        payload.ok !== true ||
        payload.submissionId !== submissionId ||
        typeof payload.acceptedRawPower !== 'number' ||
        !Number.isInteger(payload.acceptedRawPower) ||
        payload.acceptedRawPower < 0 ||
        typeof rejected !== 'number' ||
        !Number.isInteger(rejected) ||
        rejected < 0 ||
        payload.acceptedRawPower + rejected > amount ||
        typeof payload.acceptedDeltaMeters !== 'number' ||
        !Number.isInteger(payload.acceptedDeltaMeters) ||
        payload.acceptedDeltaMeters < 0 ||
        !payload.world ||
        typeof payload.world.total_depth_meters !== 'number' ||
        !Number.isFinite(payload.world.total_depth_meters) ||
        payload.world.total_depth_meters < 0
      ) {
        return {
          status: 'invalid_ack',
          message: 'Server returned an incomplete contribution acknowledgment.',
        };
      }

      return {
        status: 'ok',
        submissionId: payload.submissionId,
        acceptedRawPower: payload.acceptedRawPower,
        rejectedRawPower: rejected,
        acceptedDeltaMeters: payload.acceptedDeltaMeters,
        alreadyApplied: Boolean(payload.alreadyApplied),
        world: {
          id: payload.world.id ?? 'earth',
          total_depth_meters: payload.world.total_depth_meters,
          updated_at: payload.world.updated_at ?? new Date().toISOString(),
        },
        player: parseOptionalPlayer(payload.player),
      };
    }

    const errMessage =
      typeof payload?.error === 'string' && payload.error.trim().length > 0
        ? payload.error
        : `Sync failed (${res.status})`;

    if (res.status === 401) {
      return {
        status: 'unauthorized',
        message: errMessage,
      };
    }

    if (res.status === 400) {
      return {
        status: 'bad_request',
        message: errMessage,
      };
    }

    if (res.status === 429 || payload?.code === 'RATE_LIMITED') {
      return {
        status: 'rate_limited',
        retryAfterMs: parseRetryAfterMs(res.headers.get('Retry-After')),
        message: errMessage,
      };
    }

    if (res.status === 409 && payload?.code === 'EXCAVATION_COMPLETE') {
      return {
        status: 'excavation_complete',
        message: errMessage,
      };
    }

    if (res.status === 409) {
      return {
        status: 'conflict',
        message: errMessage,
      };
    }

    return {
      status: 'error',
      retryable: true,
      message: errMessage,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Network error during sync';
    return {
      status: 'error',
      retryable: true,
      message,
    };
  }
}
