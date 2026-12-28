import {
  EARTH_TOTAL_DEPTH_METERS,
  MAX_LEGACY_SYNC_METERS,
  MAX_SYNC_RAW_POWER,
  UPGRADES,
  roundFixed,
} from '../game/config';
import { clampLevel } from '../game/economy/upgrades';
import { clampGlobalDepth, getLayerForDepth } from '../game/progression/layers';
import type {
  PendingSubmission,
  PendingSubmissionKind,
  PlayerProgressState,
} from '../game/types';

export const SAVE_STORAGE_KEY = 'deeper:save:v2';
export const LEGACY_SAVE_STORAGE_KEY_V1 = 'deeper:save:v1';
export const CORRUPTED_SAVE_BACKUP_KEY = 'deeper:save:v2:corrupted_backup';
export const SAVE_SCHEMA_VERSION = 2 as const;
export const LEGACY_SAVE_SCHEMA_VERSION_V1 = 1 as const;

export interface SavePayloadV2 {
  version: typeof SAVE_SCHEMA_VERSION;
  ore: number;
  pendingRawPower: number;
  totalContributedMeters: number;
  confirmedGlobalDepthMeters: number;
  drillLevel: number;
  droneLevel: number;
  capacitorLevel: number;
  lastAccountedAt: number;
  unresolvedSubmission: PendingSubmission | null;
  playerUid: string | null;
}

export type LoadSaveResult =
  | { status: 'missing' }
  | {
      status: 'ok';
      state: PlayerProgressState;
      migratedFromV1: boolean;
      migrationNote?: string;
    }
  | { status: 'invalid'; reason: string; raw: string }
  | { status: 'storage_error'; reason: string };

export interface SaveWriteResult {
  ok: boolean;
  error?: string;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parsePendingSubmissionV2(raw: unknown): PendingSubmission | null | 'invalid' {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return 'invalid';
  }
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.submissionId !== 'string' ||
    candidate.submissionId.trim().length === 0 ||
    candidate.submissionId.length > 128
  ) {
    return 'invalid';
  }

  const kind: PendingSubmissionKind | null =
    candidate.kind === 'rawPower' || candidate.kind === 'legacyDeltaMeters'
      ? candidate.kind
      : null;
  if (!kind) {
    return 'invalid';
  }

  const maxAmount =
    kind === 'rawPower' ? MAX_SYNC_RAW_POWER : MAX_LEGACY_SYNC_METERS;
  if (
    typeof candidate.amount !== 'number' ||
    !Number.isInteger(candidate.amount) ||
    candidate.amount < 1 ||
    candidate.amount > maxAmount
  ) {
    return 'invalid';
  }

  const playerUid =
    typeof candidate.playerUid === 'string' ? candidate.playerUid : '';
  const createdAt = isFiniteNonNegative(candidate.createdAt)
    ? Math.floor(candidate.createdAt)
    : 0;

  return {
    submissionId: candidate.submissionId.trim(),
    kind,
    amount: candidate.amount,
    playerUid,
    createdAt,
  };
}

function parsePendingSubmissionV1(
  raw: unknown,
  fallbackUid: string,
): PendingSubmission | null | 'invalid' {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return 'invalid';
  }
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.submissionId !== 'string' ||
    candidate.submissionId.trim().length === 0 ||
    candidate.submissionId.length > 128
  ) {
    return 'invalid';
  }
  if (
    typeof candidate.deltaMeters !== 'number' ||
    !Number.isInteger(candidate.deltaMeters) ||
    candidate.deltaMeters < 1 ||
    candidate.deltaMeters > MAX_LEGACY_SYNC_METERS
  ) {
    return 'invalid';
  }
  const createdAt = isFiniteNonNegative(candidate.createdAt)
    ? Math.floor(candidate.createdAt)
    : 0;

  return {
    submissionId: candidate.submissionId.trim(),
    kind: 'legacyDeltaMeters',
    amount: candidate.deltaMeters,
    playerUid: fallbackUid,
    createdAt,
  };
}

export function serializeSave(state: PlayerProgressState): SavePayloadV2 {
  return {
    version: SAVE_SCHEMA_VERSION,
    ore: roundFixed(Math.max(0, Number.isFinite(state.ore) ? state.ore : 0)),
    pendingRawPower: roundFixed(
      Math.max(
        0,
        Number.isFinite(state.pendingRawPower) ? state.pendingRawPower : 0,
      ),
    ),
    totalContributedMeters: Math.max(
      0,
      Math.floor(
        Number.isFinite(state.totalContributedMeters)
          ? state.totalContributedMeters
          : 0,
      ),
    ),
    confirmedGlobalDepthMeters: Math.floor(
      clampGlobalDepth(state.confirmedGlobalDepthMeters),
    ),
    drillLevel: clampLevel(state.drillLevel, UPGRADES.drill.maxLevel),
    droneLevel: clampLevel(state.droneLevel, UPGRADES.drone.maxLevel),
    capacitorLevel: clampLevel(state.capacitorLevel, UPGRADES.capacitor.maxLevel),
    lastAccountedAt: isFiniteNonNegative(state.lastAccountedAt)
      ? Math.floor(state.lastAccountedAt)
      : 0,
    unresolvedSubmission: state.unresolvedSubmission
      ? {
          submissionId: state.unresolvedSubmission.submissionId,
          kind: state.unresolvedSubmission.kind,
          amount: Math.floor(state.unresolvedSubmission.amount),
          playerUid: state.unresolvedSubmission.playerUid,
          createdAt: Math.floor(state.unresolvedSubmission.createdAt),
        }
      : null,
    playerUid: typeof state.playerUid === 'string' ? state.playerUid : null,
  };
}

export function parseAndValidateSaveV2(raw: string): LoadSaveResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'invalid', reason: 'Malformed JSON in saved data', raw };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'invalid', reason: 'Save payload is not an object', raw };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== SAVE_SCHEMA_VERSION) {
    return {
      status: 'invalid',
      reason: `Unsupported save schema version: ${String(obj.version)}`,
      raw,
    };
  }

  if (
    !isFiniteNonNegative(obj.ore) ||
    !isFiniteNonNegative(obj.pendingRawPower) ||
    !isFiniteNonNegative(obj.totalContributedMeters) ||
    !isFiniteNonNegative(obj.confirmedGlobalDepthMeters) ||
    !isFiniteNonNegative(obj.drillLevel) ||
    !isFiniteNonNegative(obj.droneLevel) ||
    !isFiniteNonNegative(obj.capacitorLevel) ||
    !isFiniteNonNegative(obj.lastAccountedAt)
  ) {
    return {
      status: 'invalid',
      reason: 'Save contains invalid or negative numeric fields',
      raw,
    };
  }

  const pendingSub = parsePendingSubmissionV2(obj.unresolvedSubmission);
  if (pendingSub === 'invalid') {
    return {
      status: 'invalid',
      reason: 'Save contains invalid unresolvedSubmission data',
      raw,
    };
  }

  const state: PlayerProgressState = {
    ore: roundFixed(obj.ore),
    pendingRawPower: roundFixed(obj.pendingRawPower),
    totalContributedMeters: Math.floor(obj.totalContributedMeters),
    confirmedGlobalDepthMeters: Math.min(
      EARTH_TOTAL_DEPTH_METERS,
      Math.floor(obj.confirmedGlobalDepthMeters),
    ),
    drillLevel: clampLevel(obj.drillLevel, UPGRADES.drill.maxLevel),
    droneLevel: clampLevel(obj.droneLevel, UPGRADES.drone.maxLevel),
    capacitorLevel: clampLevel(obj.capacitorLevel, UPGRADES.capacitor.maxLevel),
    lastAccountedAt: Math.floor(obj.lastAccountedAt),
    unresolvedSubmission: pendingSub,
    playerUid: typeof obj.playerUid === 'string' ? obj.playerUid : null,
  };

  return { status: 'ok', state, migratedFromV1: false };
}

/**
 * Lightweight one-time migration from Phase 1 save schema (deeper:save:v1)
 * into Phase 2A schema (deeper:save:v2).
 * - Crust (1x): pendingRawPower = pendingMeters (exact).
 * - Mantle/Core (>1x): pendingRawPower = pendingMeters * savedLayerResistance
 *   (approximate conversion using saved layer resistance).
 * - Preserves any unresolved Phase 1 submission as kind='legacyDeltaMeters'.
 */
export function migrateSaveV1ToV2(raw: string): LoadSaveResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'invalid', reason: 'Malformed JSON in Phase 1 save', raw };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'invalid', reason: 'Phase 1 save payload is not an object', raw };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== LEGACY_SAVE_SCHEMA_VERSION_V1) {
    return {
      status: 'invalid',
      reason: `Expected Phase 1 save version 1, got ${String(obj.version)}`,
      raw,
    };
  }

  if (
    !isFiniteNonNegative(obj.ore) ||
    !isFiniteNonNegative(obj.pendingMeters) ||
    !isFiniteNonNegative(obj.totalContributedMeters) ||
    !isFiniteNonNegative(obj.confirmedGlobalDepthMeters) ||
    !isFiniteNonNegative(obj.drillLevel) ||
    !isFiniteNonNegative(obj.droneLevel) ||
    !isFiniteNonNegative(obj.capacitorLevel) ||
    !isFiniteNonNegative(obj.lastAccountedAt)
  ) {
    return {
      status: 'invalid',
      reason: 'Phase 1 save contains invalid or negative numeric fields',
      raw,
    };
  }

  const playerUid = typeof obj.playerUid === 'string' ? obj.playerUid : null;
  const legacySub = parsePendingSubmissionV1(
    obj.unresolvedSubmission,
    playerUid ?? '',
  );
  if (legacySub === 'invalid') {
    return {
      status: 'invalid',
      reason: 'Phase 1 save contains invalid unresolvedSubmission',
      raw,
    };
  }

  const confirmedDepth = Math.min(
    EARTH_TOTAL_DEPTH_METERS,
    Math.floor(obj.confirmedGlobalDepthMeters),
  );
  const savedLayer = getLayerForDepth(confirmedDepth);
  const convertedRawPower =
    savedLayer.resistance === 1
      ? roundFixed(obj.pendingMeters)
      : roundFixed(obj.pendingMeters * savedLayer.resistance);

  const state: PlayerProgressState = {
    ore: roundFixed(obj.ore),
    pendingRawPower: convertedRawPower,
    totalContributedMeters: Math.floor(obj.totalContributedMeters),
    confirmedGlobalDepthMeters: confirmedDepth,
    drillLevel: clampLevel(obj.drillLevel, UPGRADES.drill.maxLevel),
    droneLevel: clampLevel(obj.droneLevel, UPGRADES.drone.maxLevel),
    capacitorLevel: clampLevel(obj.capacitorLevel, UPGRADES.capacitor.maxLevel),
    lastAccountedAt: Math.floor(obj.lastAccountedAt),
    unresolvedSubmission: legacySub,
    playerUid,
  };

  return {
    status: 'ok',
    state,
    migratedFromV1: true,
    migrationNote:
      savedLayer.resistance === 1
        ? 'Migrated from v1 (Crust 1x exact)'
        : `Migrated from v1 (${savedLayer.name} ${savedLayer.resistance}x approximation)`,
  };
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadGameSave(storage?: Storage | null): LoadSaveResult {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return { status: 'storage_error', reason: 'localStorage is unavailable' };
  }

  try {
    const rawV2 = target.getItem(SAVE_STORAGE_KEY);
    if (rawV2 !== null) {
      const result = parseAndValidateSaveV2(rawV2);
      if (result.status === 'invalid') {
        try {
          target.setItem(CORRUPTED_SAVE_BACKUP_KEY, rawV2);
        } catch {
          // Ignore backup failures
        }
      }
      return result;
    }

    // One-time migration from Phase 1 save (deeper:save:v1)
    const rawV1 = target.getItem(LEGACY_SAVE_STORAGE_KEY_V1);
    if (rawV1 !== null) {
      const migrated = migrateSaveV1ToV2(rawV1);
      if (migrated.status === 'invalid') {
        try {
          target.setItem(CORRUPTED_SAVE_BACKUP_KEY, rawV1);
        } catch {
          // Ignore backup failures
        }
      }
      return migrated;
    }

    return { status: 'missing' };
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'Unable to read localStorage';
    return { status: 'storage_error', reason };
  }
}

export function writeGameSave(
  state: PlayerProgressState,
  storage?: Storage | null,
): SaveWriteResult {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return { ok: false, error: 'localStorage is unavailable' };
  }

  try {
    const payload = serializeSave(state);
    target.setItem(SAVE_STORAGE_KEY, JSON.stringify(payload));
    return { ok: true };
  } catch (err) {
    const error =
      err instanceof Error ? err.message : 'Unable to write to localStorage';
    return { ok: false, error };
  }
}

/**
 * Simple browser-native single-active-tab coordinator to prevent multiple open
 * tabs from duplicating passive earnings or submitting the same pending balance.
 */
const ACTIVE_TAB_KEY = 'deeper:active_tab';
const TAB_CHANNEL_NAME = 'deeper:tab_lock';

export interface ActiveTabController {
  claimLeadership: () => void;
  cleanup: () => void;
}

export function createActiveTabController(
  onLeadershipLost: () => void,
): ActiveTabController {
  const tabId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(TAB_CHANNEL_NAME);
      channel.onmessage = (
        event: MessageEvent<{ type?: string; tabId?: string }>,
      ) => {
        if (event.data?.type === 'claim' && event.data.tabId !== tabId) {
          onLeadershipLost();
        }
      };
    } catch {
      channel = null;
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === ACTIVE_TAB_KEY && event.newValue && event.newValue !== tabId) {
      onLeadershipLost();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }

  const claimLeadership = () => {
    try {
      window.localStorage?.setItem(ACTIVE_TAB_KEY, tabId);
    } catch {
      // Ignore storage access errors
    }
    try {
      channel?.postMessage({ type: 'claim', tabId });
    } catch {
      // Ignore channel errors
    }
  };

  const cleanup = () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
    try {
      channel?.close();
    } catch {
      // Ignore close errors
    }
  };

  return { claimLeadership, cleanup };
}
