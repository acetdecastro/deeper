import { GoogleAuth } from 'google-auth-library';
import { localPostgrest, PROJECT_ID } from './auth.js';
import { decodeLegacyDigError, decodeSettlementError } from './settlementError.js';
import type {
  LeaderboardSnapshot,
  PublicActivityEvent,
  PublicLeaderboardEntry,
} from './communityCache.js';

export interface WorldState {
  id: string;
  total_depth_meters: number;
  updated_at: string;
}

export interface PlayerProfile {
  publicPlayerId: string;
  displayName: string;
  countryCode: string | null;
  totalMeters: number;
  rerollCooldownSeconds: number;
}

export interface RecordDigResult {
  world: WorldState;
  acceptedRawPower: number;
  rejectedRawPower: number;
  acceptedDeltaMeters: number;
  alreadyApplied: boolean;
  event: PublicActivityEvent | null;
  player: Omit<PlayerProfile, 'rerollCooldownSeconds'> | null;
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

export class LegacyPathDisabledError extends Error {
  constructor() {
    super('Legacy deltaMeters submissions are restricted to reconciling existing historical submissions');
    this.name = 'LegacyPathDisabledError';
  }
}

export class RerollCooldownError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(`Callsign reroll is on cooldown for ${retryAfterSeconds}s`);
    this.name = 'RerollCooldownError';
    this.retryAfterSeconds = retryAfterSeconds;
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

const POSTGREST_BASE = localPostgrest ??
  `https://firebasedataconnect.googleapis.com/v1/projects/${PROJECT_ID}` +
  `/locations/${SQL_LOCATION}/services/${SQL_SERVICE_ID}/postgrest`;

const googleAuth = localPostgrest ? null : new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

async function getAccessToken(): Promise<string> {
  if (!googleAuth) throw new Error('ADC disabled locally');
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
  const headers = new Headers(init.headers);
  if (!localPostgrest) {
    headers.set('Authorization', `Bearer ${await getAccessToken()}`);
    headers.set('X-Goog-User-Project', PROJECT_ID);
  }
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`${POSTGREST_BASE}/${relativePath}`, {
    ...init,
    ...(localPostgrest && { redirect: 'error' }),
    headers,
  });
}

interface RawWorldRow {
  id?: string;
  total_depth_meters: string | number;
  updated_at: string;
}

interface RawRecordDigPowerRow {
  total_depth_meters: string | number;
  updated_at: string;
  accepted_raw_power?: string | number;
  rejected_raw_power?: string | number;
  accepted_delta_meters: string | number;
  already_applied: boolean;
  event_id: string | null;
  event_created_at: string | null;
  public_player_id: string | null;
  display_name: string | null;
  country_code: string | null;
  player_total_meters: string | number | null;
}

interface RawProfileRow {
  public_player_id: string;
  display_name: string;
  country_code: string | null;
  total_meters: string | number;
  reroll_cooldown_seconds: number;
}

interface RawLeaderboardRow {
  public_player_id: string;
  display_name: string;
  country_code: string | null;
  total_meters: string | number;
  total_unique_diggers: string | number;
}

interface RawActivityRow {
  event_id: string;
  public_player_id: string;
  display_name: string;
  country_code: string | null;
  delta_meters: string | number;
  created_at: string;
}

function parseRecordDigRow(
  row: RawRecordDigPowerRow,
  isLegacy: boolean,
): RecordDigResult {
  const acceptedMeters = Number(row.accepted_delta_meters);
  const acceptedPower = isLegacy
    ? acceptedMeters
    : Number(row.accepted_raw_power ?? 0);

  const player =
    row.public_player_id && row.display_name
      ? {
          publicPlayerId: row.public_player_id,
          displayName: row.display_name,
          countryCode: row.country_code ?? null,
          totalMeters: Number(row.player_total_meters ?? 0),
        }
      : null;

  const event =
    row.event_id &&
    row.event_created_at &&
    player &&
    acceptedMeters > 0
      ? {
          eventId: row.event_id,
          publicPlayerId: player.publicPlayerId,
          displayName: player.displayName,
          countryCode: player.countryCode,
          deltaMeters: acceptedMeters,
          createdAt: row.event_created_at,
        }
      : null;

  return {
    world: {
      id: 'earth',
      total_depth_meters: Number(row.total_depth_meters),
      updated_at: row.updated_at,
    },
    acceptedRawPower: acceptedPower,
    rejectedRawPower: Number(row.rejected_raw_power ?? 0),
    acceptedDeltaMeters: acceptedMeters,
    alreadyApplied: Boolean(row.already_applied),
    event,
    player,
  };
}

function mapProfileRow(row: RawProfileRow): PlayerProfile {
  return {
    publicPlayerId: row.public_player_id,
    displayName: row.display_name,
    countryCode: row.country_code ?? null,
    totalMeters: Number(row.total_meters),
    rerollCooldownSeconds: Math.max(0, Number(row.reroll_cooldown_seconds ?? 0)),
  };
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

export async function playtestGeneration(): Promise<number> {
  const res = await postgrestFetch('rpc/playtest_generation', {
    method: 'POST', body: '{}', signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error('Generation unavailable');
  const value = await res.json();
  if (!Number.isInteger(value) || value < 1 || value > 2147483647) throw new Error('Invalid generation');
  return value;
}

export async function playtestLease(args: {
  p_uid: string;
  p_action: 'acquire' | 'renew' | 'release';
  p_session: string;
  p_previous: string | null;
  p_limit: number;
  p_round: number;
}): Promise<unknown> {
  const res = await postgrestFetch('rpc/playtest_lease', {
    method: 'POST',
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error('Admission unavailable');
  return res.json();
}

// The guarded wrappers check the authenticated owner and lock the lease
// through the mutation. Never fall back to an unguarded write on failure.
function writeRpc(
  name: 'record_dig_raw' | 'record_dig' | 'reroll_player_callsign' | 'update_player_country',
  args: Record<string, unknown>,
  session: { id: string; round: number } | undefined,
) {
  const guarded = session !== undefined;
  return postgrestFetch('rpc/' + (guarded ? 'playtest_' : '') + name, {
    method: 'POST',
    body: JSON.stringify(guarded ? { ...args, p_session: session.id, p_round: session.round } : args),
  });
}

export async function recordDigRaw(
  submissionId: string,
  playerUid: string,
  rawPower: number,
  verifiedAuthTime: number,
  session: { id: string; round: number } | undefined,
): Promise<RecordDigResult> {
  const res = await writeRpc('record_dig_raw', {
    p_submission_id: submissionId,
    p_player_uid: playerUid,
    p_raw_power: rawPower,
    p_auth_time: verifiedAuthTime,
  }, session);

  const text = await res.text();
  if (!res.ok) {
    const code = decodeLegacyDigError(text);
    if (code === 'P0001') {
      throw new ExcavationCompleteError();
    }
    if (code === '23505') {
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

  return parseRecordDigRow(row, false);
}

export async function recordDigLegacy(
  submissionId: string,
  playerUid: string,
  deltaMeters: number,
  session: { id: string; round: number } | undefined,
): Promise<RecordDigResult> {
  const res = await writeRpc('record_dig', {
    p_submission_id: submissionId,
    p_player_uid: playerUid,
    p_delta_meters: deltaMeters,
  }, session);

  const text = await res.text();
  if (!res.ok) {
    const code = decodeLegacyDigError(text);
    if (code === 'P0003') {
      throw new LegacyPathDisabledError();
    }
    if (code === 'P0001') {
      throw new ExcavationCompleteError();
    }
    if (code === '23505') {
      throw new DuplicateSubmissionError(submissionId);
    }
    throw new SqlConnectError(
      `SQL Connect legacy write failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawRecordDigPowerRow[];
  const row = Array.isArray(rows)
    ? rows[0]
    : (rows as unknown as RawRecordDigPowerRow);
  if (!row) {
    throw new SqlConnectError('record_dig returned no row', 500, text);
  }

  return parseRecordDigRow(row, true);
}

export async function getPlayerProfile(
  playerUid: string,
): Promise<PlayerProfile | null> {
  const res = await postgrestFetch('rpc/get_player_profile', {
    method: 'POST',
    body: JSON.stringify({ p_player_uid: playerUid }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new SqlConnectError(
      `SQL Connect profile read failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawProfileRow[];
  const row = Array.isArray(rows) ? rows[0] : (rows as unknown as RawProfileRow);
  return row ? mapProfileRow(row) : null;
}

export async function rerollPlayerCallsign(
  playerUid: string,
  session: { id: string; round: number } | undefined,
): Promise<PlayerProfile> {
  const res = await writeRpc('reroll_player_callsign', {
    p_player_uid: playerUid,
  }, session);

  const text = await res.text();
  if (!res.ok) {
    const error = decodeSettlementError(text);
    if (error?.code === 'P0004') throw new RerollCooldownError(error.seconds);
    throw new SqlConnectError(
      `SQL Connect callsign reroll failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawProfileRow[];
  const row = Array.isArray(rows) ? rows[0] : (rows as unknown as RawProfileRow);
  if (!row) {
    throw new SqlConnectError('reroll_player_callsign returned no row', 500, text);
  }

  return mapProfileRow(row);
}

export async function updatePlayerCountry(
  playerUid: string,
  countryCode: string | null,
  session: { id: string; round: number } | undefined,
): Promise<PlayerProfile> {
  const res = await writeRpc('update_player_country', {
    p_player_uid: playerUid,
    p_country_code: countryCode,
  }, session);

  const text = await res.text();
  if (!res.ok) {
    throw new SqlConnectError(
      `SQL Connect country update failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawProfileRow[];
  const row = Array.isArray(rows) ? rows[0] : (rows as unknown as RawProfileRow);
  if (!row) {
    throw new SqlConnectError('update_player_country returned no row', 500, text);
  }

  return mapProfileRow(row);
}

export async function fetchCommunityLeaderboard(): Promise<LeaderboardSnapshot> {
  const res = await postgrestFetch('rpc/get_community_leaderboard', {
    method: 'POST',
    body: JSON.stringify({}),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new SqlConnectError(
      `SQL Connect leaderboard read failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawLeaderboardRow[];
  const leaderboard: PublicLeaderboardEntry[] = rows.map((r) => ({
    publicPlayerId: r.public_player_id,
    displayName: r.display_name,
    countryCode: r.country_code ?? null,
    totalMeters: Number(r.total_meters),
  }));
  const totalUniqueDiggers =
    rows.length > 0 ? Number(rows[0].total_unique_diggers) : 0;

  return {
    leaderboard,
    totalUniqueDiggers,
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchRecentActivity(): Promise<PublicActivityEvent[]> {
  const res = await postgrestFetch('rpc/get_recent_activity', {
    method: 'POST',
    body: JSON.stringify({}),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new SqlConnectError(
      `SQL Connect recent activity read failed (${res.status})`,
      res.status,
      text,
    );
  }

  const rows = JSON.parse(text) as RawActivityRow[];
  return rows.map((r) => ({
    eventId: r.event_id,
    publicPlayerId: r.public_player_id,
    displayName: r.display_name,
    countryCode: r.country_code ?? null,
    deltaMeters: Number(r.delta_meters),
    createdAt: r.created_at,
  }));
}

export async function expeditionRpc(
  name: 'settle_v1' | 'edit_v1' | 'read_v1',
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await postgrestFetch('rpc/' + name, { method: 'POST', body: JSON.stringify(args) });
  if (!res.ok) throw new SqlConnectError('Expedition RPC failed', res.status, await res.text());
  return res.json();
}
