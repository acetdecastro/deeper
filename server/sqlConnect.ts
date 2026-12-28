import { GoogleAuth } from 'google-auth-library';
import { PROJECT_ID } from './auth.js';

export interface WorldState {
  id: string;
  total_depth_meters: number;
  updated_at: string;
}

export interface RecordDigResult {
  world: WorldState;
  acceptedRawPower: number;
  acceptedDeltaMeters: number;
  alreadyApplied: boolean;
}

export class DuplicateSubmissionError extends Error {
  readonly submissionId: string;

  constructor(submissionId: string) {
    super(`Conflicting duplicate submissionId: ${submissionId}`);
    this.name = 'DuplicateSubmissionError';
    this.submissionId = submissionId;
  }
}

export class ExcavationCompleteError extends Error {
  constructor() {
    super('Global excavation has already reached 6,371,000 meters');
    this.name = 'ExcavationCompleteError';
  }
}

export class SqlConnectError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = 'SqlConnectError';
    this.status = status;
    this.body = body;
  }
}

const SQL_LOCATION = process.env.SQL_CONNECT_LOCATION || 'asia-southeast1';
const SQL_SERVICE_ID = process.env.SQL_CONNECT_SERVICE_ID || 'deeper';

const POSTGREST_BASE =
  `https://firebasedataconnect.googleapis.com/v1/projects/${PROJECT_ID}` +
  `/locations/${SQL_LOCATION}/services/${SQL_SERVICE_ID}/postgrest`;

const googleAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

async function getAccessToken(): Promise<string> {
  const client = await googleAuth.getClient();
  const tokenResponse = await client.getAccessToken();
  const token =
    typeof tokenResponse === 'string' ? tokenResponse : tokenResponse?.token;
  if (!token) {
    throw new Error('Failed to acquire Google Cloud OAuth access token via ADC');
  }
  return token;
}

async function postgrestFetch(
  relativePath: string,
  init: RequestInit = {},
): Promise<Response> {
  const accessToken = await getAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  headers.set('X-Goog-User-Project', PROJECT_ID);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`${POSTGREST_BASE}/${relativePath}`, {
    ...init,
    headers,
  });
}

interface RawWorldRow {
  id?: string;
  total_depth_meters: string | number;
  updated_at: string;
}

interface RawRecordDigRow {
  total_depth_meters: string | number;
  updated_at: string;
  accepted_delta_meters: string | number;
  already_applied: boolean;
}

interface RawRecordDigPowerRow {
  total_depth_meters: string | number;
  updated_at: string;
  accepted_raw_power: string | number;
  accepted_delta_meters: string | number;
  already_applied: boolean;
}

export async function fetchWorldState(): Promise<WorldState> {
  const res = await postgrestFetch(
    'world_state?id=eq.earth&select=id,total_depth_meters,updated_at',
    { method: 'GET' },
  );

  const text = await res.text();
  if (!res.ok) {
    throw new SqlConnectError(
      `SQL Connect read failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawWorldRow[];
  const row = rows[0];
  if (!row) {
    throw new SqlConnectError('world_state row "earth" not found', 404, text);
  }

  return {
    id: row.id ?? 'earth',
    total_depth_meters: Number(row.total_depth_meters),
    updated_at: row.updated_at,
  };
}

export async function recordDigRaw(
  submissionId: string,
  playerUid: string,
  rawPower: number,
): Promise<RecordDigResult> {
  const res = await postgrestFetch('rpc/record_dig_raw', {
    method: 'POST',
    body: JSON.stringify({
      p_submission_id: submissionId,
      p_player_uid: playerUid,
      p_raw_power: rawPower,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    if (text.includes('EXCAVATION_COMPLETE') || text.includes('"P0001"')) {
      throw new ExcavationCompleteError();
    }
    if (res.status === 409 || text.includes('"23505"')) {
      throw new DuplicateSubmissionError(submissionId);
    }
    throw new SqlConnectError(
      `SQL Connect write failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawRecordDigPowerRow[];
  const row = Array.isArray(rows)
    ? rows[0]
    : (rows as unknown as RawRecordDigPowerRow);
  if (!row) {
    throw new SqlConnectError('record_dig_raw returned no row', 500, text);
  }

  return {
    world: {
      id: 'earth',
      total_depth_meters: Number(row.total_depth_meters),
      updated_at: row.updated_at,
    },
    acceptedRawPower: Number(row.accepted_raw_power),
    acceptedDeltaMeters: Number(row.accepted_delta_meters),
    alreadyApplied: Boolean(row.already_applied),
  };
}

/**
 * Narrow reconciliation path for unresolved Phase 1 submissions that used
 * deltaMeters before Phase 2A rawPower accounting was introduced.
 */
export async function recordDigLegacy(
  submissionId: string,
  playerUid: string,
  deltaMeters: number,
): Promise<RecordDigResult> {
  const res = await postgrestFetch('rpc/record_dig', {
    method: 'POST',
    body: JSON.stringify({
      p_submission_id: submissionId,
      p_player_uid: playerUid,
      p_delta_meters: deltaMeters,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    if (text.includes('EXCAVATION_COMPLETE') || text.includes('"P0001"')) {
      throw new ExcavationCompleteError();
    }
    if (res.status === 409 || text.includes('"23505"')) {
      throw new DuplicateSubmissionError(submissionId);
    }
    throw new SqlConnectError(
      `SQL Connect legacy write failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawRecordDigRow[];
  const row = Array.isArray(rows)
    ? rows[0]
    : (rows as unknown as RawRecordDigRow);
  if (!row) {
    throw new SqlConnectError('record_dig returned no row', 500, text);
  }

  const acceptedMeters = Number(row.accepted_delta_meters);
  return {
    world: {
      id: 'earth',
      total_depth_meters: Number(row.total_depth_meters),
      updated_at: row.updated_at,
    },
    acceptedRawPower: acceptedMeters,
    acceptedDeltaMeters: acceptedMeters,
    alreadyApplied: Boolean(row.already_applied),
  };
}
