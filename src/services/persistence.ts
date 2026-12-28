import {
  EARTH_TOTAL_DEPTH_METERS,
  MAX_SYNC_BATCH_METERS,
  UPGRADES,
  roundFixed,
} from '../game/config';
import { clampLevel } from '../game/economy/upgrades';
import { clampGlobalDepth } from '../game/progression/layers';
import type { PendingSubmission, PlayerProgressState } from '../game/types';

export const SAVE_STORAGE_KEY = 'deeper:save:v1';
export const CORRUPTED_SAVE_BACKUP_KEY = 'deeper:save:v1:corrupted_backup';
export const SAVE_SCHEMA_VERSION = 1 as const;

export interface SavePayloadV1 {
  version: typeof SAVE_SCHEMA_VERSION;
  ore: number;
  pendingMeters: number;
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
  | { status: 'ok'; state: PlayerProgressState }
  | { status: 'invalid'; reason: string; raw: string }
  | { status: 'storage_error'; reason: string };

export interface SaveWriteResult {
  ok: boolean;
  error?: string;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parsePendingSubmission(raw: unknown): PendingSubmission | null | 'invalid' {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'object') {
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
    candidate.deltaMeters > MAX_SYNC_BATCH_METERS
  ) {
    return 'invalid';
  }
  const createdAt = isFiniteNonNegative(candidate.createdAt)
    ? Math.floor(candidate.createdAt)
    : 0;

  return {
    submissionId: candidate.submissionId.trim(),
    deltaMeters: candidate.deltaMeters,
    createdAt,
  };
}

export function serializeSave(state: PlayerProgressState): SavePayloadV1 {
  return {
    version: SAVE_SCHEMA_VERSION,
    ore: roundFixed(Math.max(0, Number.isFinite(state.ore) ? state.ore : 0)),
    pendingMeters: roundFixed(
      Math.max(0, Number.isFinite(state.pendingMeters) ? state.pendingMeters : 0),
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
          deltaMeters: Math.floor(state.unresolvedSubmission.deltaMeters),
          createdAt: Math.floor(state.unresolvedSubmission.createdAt),
        }
      : null,
    playerUid: typeof state.playerUid === 'string' ? state.playerUid : null,
  };
}

export function parseAndValidateSave(raw: string): LoadSaveResult {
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
      reason: 'Save contains invalid or negative numeric fields',
      raw,
    };
  }

  const pendingSub = parsePendingSubmission(obj.unresolvedSubmission);
  if (pendingSub === 'invalid') {
    return {
      status: 'invalid',
      reason: 'Save contains invalid unresolvedSubmission data',
      raw,
    };
  }

  const state: PlayerProgressState = {
    ore: roundFixed(obj.ore),
    pendingMeters: roundFixed(obj.pendingMeters),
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

  return { status: 'ok', state };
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
    const raw = target.getItem(SAVE_STORAGE_KEY);
    if (raw === null) {
      return { status: 'missing' };
    }
    const result = parseAndValidateSave(raw);
    if (result.status === 'invalid') {
      // Preserve corrupted/unsupported save under a backup key instead of silently destroying it
      try {
        target.setItem(CORRUPTED_SAVE_BACKUP_KEY, raw);
      } catch {
        // Ignore backup write failures
      }
    }
    return result;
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
      channel.onmessage = (event: MessageEvent<{ type?: string; tabId?: string }>) => {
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
