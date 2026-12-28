export interface WorldApiResponse {
  id: string;
  total_depth_meters: number;
  updated_at: string;
  cache?: string;
}

export type DigSubmitResult =
  | {
      status: 'ok';
      acceptedDeltaMeters: number;
      alreadyApplied: boolean;
      world: WorldApiResponse;
    }
  | { status: 'excavation_complete'; message: string }
  | { status: 'conflict'; message: string }
  | { status: 'rate_limited'; message: string }
  | { status: 'unauthorized'; message: string }
  | { status: 'error'; retryable: true; message: string };

export type FetchLike = typeof fetch;

export async function fetchWorldFromServer(
  fetchImpl: FetchLike = fetch,
): Promise<WorldApiResponse> {
  const res = await fetchImpl('/api/world', { method: 'GET' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`World read failed (${res.status}): ${text.slice(0, 120)}`);
  }
  const data = (await res.json()) as Partial<WorldApiResponse>;
  if (
    typeof data.total_depth_meters !== 'number' ||
    !Number.isFinite(data.total_depth_meters)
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
  deltaMeters: number;
  idToken: string;
  fetchImpl?: FetchLike;
}

export async function submitDigBatch({
  submissionId,
  deltaMeters,
  idToken,
  fetchImpl = fetch,
}: SubmitDigBatchParams): Promise<DigSubmitResult> {
  try {
    const res = await fetchImpl('/api/dig', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        submissionId,
        deltaMeters,
      }),
    });

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      code?: string;
      acceptedDeltaMeters?: number;
      alreadyApplied?: boolean;
      world?: WorldApiResponse;
    };

    if (res.ok && payload.ok && payload.world) {
      const accepted =
        typeof payload.acceptedDeltaMeters === 'number' &&
        Number.isFinite(payload.acceptedDeltaMeters)
          ? payload.acceptedDeltaMeters
          : deltaMeters;
      return {
        status: 'ok',
        acceptedDeltaMeters: accepted,
        alreadyApplied: Boolean(payload.alreadyApplied),
        world: payload.world,
      };
    }

    if (res.status === 401) {
      return {
        status: 'unauthorized',
        message: payload.error ?? 'Authentication expired. Please retry.',
      };
    }

    if (res.status === 429 || payload.code === 'RATE_LIMITED') {
      return {
        status: 'rate_limited',
        message: payload.error ?? 'Rate limited. Please wait a moment and retry.',
      };
    }

    if (res.status === 409 && payload.code === 'EXCAVATION_COMPLETE') {
      return {
        status: 'excavation_complete',
        message: payload.error ?? 'Global excavation is complete!',
      };
    }

    if (res.status === 409) {
      return {
        status: 'conflict',
        message:
          payload.error ?? 'Submission ID conflicted with an existing record.',
      };
    }

    return {
      status: 'error',
      retryable: true,
      message: payload.error ?? `Sync failed (${res.status})`,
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
