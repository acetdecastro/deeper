import { create } from 'zustand';
import { EARTH_TOTAL_DEPTH_METERS } from '../game/config';
import { purchaseUpgradeState } from '../game/economy/upgrades';
import {
  applyManualDig,
  applyPassiveTick,
  applySyncConfirmation,
  calculateSyncBatchMeters,
  createInitialPlayerState,
  reconcileOfflineState,
} from '../game/engine/simulation';
import { clampGlobalDepth } from '../game/progression/layers';
import type {
  OfflineSummary,
  PendingSubmission,
  PlayerProgressState,
  UpgradeId,
} from '../game/types';
import {
  loadGameSave,
  writeGameSave,
} from '../services/persistence';
import {
  submitDigBatch,
  type FetchLike,
} from '../services/sync';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline';
export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'retry_available'
  | 'complete';

export interface GameStoreState extends PlayerProgressState {
  hydrated: boolean;
  dirty: boolean;
  connectionStatus: ConnectionStatus;
  syncState: SyncState;
  syncMessage: string | null;
  saveError: string | null;
  corruptedSaveDetected: boolean;
  offlineSummary: OfflineSummary | null;
  isSyncing: boolean;
  isSecondaryTab: boolean;
  worldUpdatedAt: string | null;

  // Actions
  hydrateGame: (nowMs?: number, storage?: Storage | null) => void;
  dig: () => void;
  purchaseUpgrade: (upgradeId: UpgradeId, storage?: Storage | null) => boolean;
  tick: (elapsedSeconds: number, nowMs?: number) => void;
  reconcileOfflineProgress: (nowMs?: number, storage?: Storage | null) => void;
  dismissOfflineSummary: () => void;
  saveGame: (storage?: Storage | null) => boolean;
  setPlayerUid: (uid: string | null) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setSecondaryTab: (isSecondary: boolean) => void;
  updateGlobalDepth: (depthMeters: number, updatedAt?: string) => void;
  syncContributions: (
    getIdToken: () => Promise<string>,
    options?: {
      fetchImpl?: FetchLike;
      storage?: Storage | null;
      nowMs?: number;
      generateId?: () => string;
    },
  ) => Promise<void>;
}

function extractProgress(state: GameStoreState): PlayerProgressState {
  return {
    ore: state.ore,
    pendingMeters: state.pendingMeters,
    totalContributedMeters: state.totalContributedMeters,
    confirmedGlobalDepthMeters: state.confirmedGlobalDepthMeters,
    drillLevel: state.drillLevel,
    droneLevel: state.droneLevel,
    capacitorLevel: state.capacitorLevel,
    lastAccountedAt: state.lastAccountedAt,
    unresolvedSubmission: state.unresolvedSubmission,
    playerUid: state.playerUid,
  };
}

function defaultGenerateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  ...createInitialPlayerState(Date.now()),
  hydrated: false,
  dirty: false,
  connectionStatus: 'connecting',
  syncState: 'idle',
  syncMessage: null,
  saveError: null,
  corruptedSaveDetected: false,
  offlineSummary: null,
  isSyncing: false,
  isSecondaryTab: false,
  worldUpdatedAt: null,

  hydrateGame: (nowMs = Date.now(), storage) => {
    const loaded = loadGameSave(storage);
    let baseState: PlayerProgressState;
    let saveError: string | null = null;
    let corruptedSaveDetected = false;

    if (loaded.status === 'ok') {
      baseState = loaded.state;
    } else if (loaded.status === 'missing') {
      baseState = createInitialPlayerState(nowMs);
    } else if (loaded.status === 'invalid') {
      baseState = createInitialPlayerState(nowMs);
      corruptedSaveDetected = true;
      saveError = `Saved data could not be loaded (${loaded.reason}). A backup was preserved and a fresh session started in memory.`;
    } else {
      baseState = createInitialPlayerState(nowMs);
      saveError = `Local save unavailable (${loaded.reason}). Progress will stay in memory until storage is available.`;
    }

    const { nextState, summary } = reconcileOfflineState(
      baseState,
      nowMs,
      baseState.confirmedGlobalDepthMeters,
    );

    const isComplete =
      nextState.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS;
    const initialSyncState: SyncState = isComplete
      ? 'complete'
      : nextState.unresolvedSubmission
        ? 'retry_available'
        : 'idle';

    set({
      ...nextState,
      hydrated: true,
      dirty: false,
      offlineSummary: summary,
      saveError,
      corruptedSaveDetected,
      syncState: initialSyncState,
      syncMessage: nextState.unresolvedSubmission
        ? `Pending retry for ${nextState.unresolvedSubmission.deltaMeters.toLocaleString()} m`
        : null,
    });

    // Avoid overwriting a corrupted save immediately; otherwise persist reconciled timestamp/state
    if (!corruptedSaveDetected) {
      const writeResult = writeGameSave(nextState, storage);
      if (!writeResult.ok) {
        set({
          saveError: `Could not persist progress (${writeResult.error ?? 'storage error'}). Gameplay continues in memory.`,
        });
      }
    }
  },

  dig: () => {
    const current = get();
    if (current.isSecondaryTab) return;
    const progress = extractProgress(current);
    const { nextState } = applyManualDig(
      progress,
      current.confirmedGlobalDepthMeters,
    );
    set({
      ore: nextState.ore,
      pendingMeters: nextState.pendingMeters,
      dirty: true,
      corruptedSaveDetected: false,
    });
  },

  purchaseUpgrade: (upgradeId, storage) => {
    const current = get();
    if (current.isSecondaryTab) return false;
    const progress = extractProgress(current);
    const result = purchaseUpgradeState(progress, upgradeId);
    if (!result.purchased) {
      return false;
    }

    set({
      ore: result.nextState.ore,
      drillLevel: result.nextState.drillLevel,
      droneLevel: result.nextState.droneLevel,
      capacitorLevel: result.nextState.capacitorLevel,
      dirty: false,
      corruptedSaveDetected: false,
    });

    const writeResult = writeGameSave(extractProgress(get()), storage);
    if (!writeResult.ok) {
      set({
        saveError: `Save failed after purchase (${writeResult.error ?? 'storage error'}).`,
      });
    } else if (get().saveError) {
      set({ saveError: null });
    }
    return true;
  },

  tick: (elapsedSeconds, nowMs = Date.now()) => {
    const current = get();
    if (current.isSecondaryTab) return;
    if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return;

    const progress = extractProgress(current);
    const { nextState, oreEarned, metersDug } = applyPassiveTick(
      progress,
      elapsedSeconds,
      current.confirmedGlobalDepthMeters,
    );

    const safeNow = Math.max(current.lastAccountedAt, Math.floor(nowMs));
    if (oreEarned > 0 || metersDug > 0) {
      set({
        ore: nextState.ore,
        pendingMeters: nextState.pendingMeters,
        lastAccountedAt: safeNow,
        dirty: true,
      });
    } else if (safeNow > current.lastAccountedAt) {
      set({ lastAccountedAt: safeNow });
    }
  },

  reconcileOfflineProgress: (nowMs = Date.now(), storage) => {
    const current = get();
    if (current.isSecondaryTab) return;

    const progress = extractProgress(current);
    const { nextState, summary } = reconcileOfflineState(
      progress,
      nowMs,
      current.confirmedGlobalDepthMeters,
    );

    set({
      ore: nextState.ore,
      pendingMeters: nextState.pendingMeters,
      lastAccountedAt: nextState.lastAccountedAt,
      dirty: false,
      offlineSummary: summary ?? current.offlineSummary,
    });

    const writeResult = writeGameSave(extractProgress(get()), storage);
    if (!writeResult.ok) {
      set({
        saveError: `Could not persist offline earnings (${writeResult.error ?? 'storage error'}).`,
      });
    }
  },

  dismissOfflineSummary: () => {
    set({ offlineSummary: null });
  },

  saveGame: (storage) => {
    const current = get();
    if (!current.hydrated || current.isSecondaryTab) return false;
    const writeResult = writeGameSave(extractProgress(current), storage);
    if (!writeResult.ok) {
      set({
        saveError: `Could not save progress (${writeResult.error ?? 'storage error'}).`,
      });
      return false;
    }
    set({ dirty: false, saveError: null });
    return true;
  },

  setPlayerUid: (uid) => {
    if (get().playerUid !== uid) {
      set({ playerUid: uid, dirty: true });
    }
  },

  setConnectionStatus: (status) => {
    if (get().connectionStatus !== status) {
      set({ connectionStatus: status });
    }
  },

  setSecondaryTab: (isSecondary) => {
    set({ isSecondaryTab: isSecondary });
  },

  updateGlobalDepth: (depthMeters, updatedAt) => {
    const clamped = clampGlobalDepth(depthMeters);
    const current = get();
    const nextDepth = Math.max(current.confirmedGlobalDepthMeters, clamped);
    const isComplete = nextDepth >= EARTH_TOTAL_DEPTH_METERS;

    set({
      confirmedGlobalDepthMeters: nextDepth,
      worldUpdatedAt: updatedAt ?? current.worldUpdatedAt,
      syncState: isComplete ? 'complete' : current.syncState,
      dirty: nextDepth !== current.confirmedGlobalDepthMeters ? true : current.dirty,
    });
  },

  syncContributions: async (getIdToken, options = {}) => {
    const {
      fetchImpl = fetch,
      storage,
      nowMs = Date.now(),
      generateId = defaultGenerateId,
    } = options;

    const current = get();
    if (current.isSyncing || current.isSecondaryTab) {
      return;
    }

    if (current.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS) {
      set({
        syncState: 'complete',
        syncMessage: 'Global excavation has reached 6,371 km.',
      });
      return;
    }

    // Reuse unresolved submission ID and exact payload on retry
    let submission: PendingSubmission | null = current.unresolvedSubmission;
    if (!submission) {
      const batchMeters = calculateSyncBatchMeters(
        current.pendingMeters,
        current.confirmedGlobalDepthMeters,
      );
      if (batchMeters < 1) {
        return;
      }
      submission = {
        submissionId: generateId(),
        deltaMeters: batchMeters,
        createdAt: Math.floor(nowMs),
      };
    }

    // Persist unresolved submission BEFORE sending network request
    set({
      unresolvedSubmission: submission,
      isSyncing: true,
      syncState: 'syncing',
      syncMessage: `Submitting ${submission.deltaMeters.toLocaleString()} m...`,
    });
    writeGameSave(extractProgress(get()), storage);

    let idToken: string;
    try {
      idToken = await getIdToken();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to obtain auth token';
      set({
        isSyncing: false,
        syncState: 'retry_available',
        syncMessage: `Auth unavailable: ${msg}`,
      });
      return;
    }

    const result = await submitDigBatch({
      submissionId: submission.submissionId,
      deltaMeters: submission.deltaMeters,
      idToken,
      fetchImpl,
    });

    if (result.status === 'ok') {
      // Read latest state so meters earned while request was in flight are preserved!
      const latest = get();
      const confirmedState = applySyncConfirmation(
        extractProgress(latest),
        result.acceptedDeltaMeters,
        result.world.total_depth_meters,
      );
      const isComplete =
        confirmedState.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS;

      set({
        pendingMeters: confirmedState.pendingMeters,
        totalContributedMeters: confirmedState.totalContributedMeters,
        confirmedGlobalDepthMeters: confirmedState.confirmedGlobalDepthMeters,
        unresolvedSubmission: null,
        worldUpdatedAt: result.world.updated_at,
        connectionStatus: 'connected',
        isSyncing: false,
        syncState: isComplete ? 'complete' : 'synced',
        syncMessage: result.alreadyApplied
          ? `Confirmed previous batch of ${result.acceptedDeltaMeters.toLocaleString()} m.`
          : `Synced +${result.acceptedDeltaMeters.toLocaleString()} m to Earth!`,
        dirty: false,
      });

      const writeResult = writeGameSave(extractProgress(get()), storage);
      if (!writeResult.ok) {
        set({
          saveError: `Synced, but local save failed (${writeResult.error ?? 'storage error'}).`,
        });
      }
      return;
    }

    if (result.status === 'excavation_complete') {
      set({
        confirmedGlobalDepthMeters: EARTH_TOTAL_DEPTH_METERS,
        unresolvedSubmission: null,
        isSyncing: false,
        syncState: 'complete',
        syncMessage: result.message,
        dirty: false,
      });
      writeGameSave(extractProgress(get()), storage);
      return;
    }

    if (result.status === 'conflict') {
      // Conflicting payload for this submissionId: clear the bad ID, preserve pendingMeters!
      set({
        unresolvedSubmission: null,
        isSyncing: false,
        syncState: 'retry_available',
        syncMessage: `${result.message} Your pending meters were preserved.`,
      });
      writeGameSave(extractProgress(get()), storage);
      return;
    }

    // Retryable failure (network, 5xx, 429, 401): keep unresolvedSubmission + pendingMeters intact
    set({
      isSyncing: false,
      connectionStatus: result.status === 'error' ? 'offline' : get().connectionStatus,
      syncState: 'retry_available',
      syncMessage: `${result.message} Click Sync Now to retry safely.`,
    });
  },
}));
