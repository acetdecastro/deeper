import { create } from 'zustand';
import {
  AUTO_SYNC_INTERVAL_MS,
  EARTH_TOTAL_DEPTH_METERS,
  MANUAL_SYNC_COOLDOWN_MS,
  MAX_SEQUENTIAL_SYNC_BATCHES,
  SEQUENTIAL_BATCH_DELAY_MS,
} from '../game/config';
import { purchaseUpgradeState } from '../game/economy/upgrades';
import {
  applyManualDig,
  applyPassiveTick,
  applyRawPowerSyncConfirmation,
  calculateRetryDelayMs,
  calculateSyncBatchRawPower,
  createInitialPlayerState,
  reconcileOfflineState,
} from '../game/engine/simulation';
import { clampGlobalDepth, getLayerForDepth } from '../game/progression/layers';
import type {
  OfflineSummary,
  PendingSubmission,
  PlayerProgressState,
  UpgradeId,
} from '../game/types';
import { loadGameSave, writeGameSave } from '../services/persistence';
import { submitDigBatch, type FetchLike } from '../services/sync';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline';
export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'retry_available'
  | 'conflict'
  | 'identity_mismatch'
  | 'complete';

export type SyncTrigger =
  | 'manual'
  | 'first_session'
  | 'auto'
  | 'offline_return'
  | 'background'
  | 'network_recovery';

export interface AuthContext {
  uid: string;
  idToken: string;
}

export type GetAuthContextFn = (forceRefresh?: boolean) => Promise<AuthContext>;

export interface SyncContributionsOptions {
  trigger?: SyncTrigger;
  fetchImpl?: FetchLike;
  storage?: Storage | null;
  nowMs?: number;
  generateId?: () => string;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  maxBatches?: number;
}

export interface LastAcceptedSummary {
  acceptedDeltaMeters: number;
  acceptedRawPower: number;
  at: number;
}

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

  // Automated synchronization scheduling & retry state (transient, not persisted)
  firstSessionSyncDone: boolean;
  nextAutoSyncAt: number | null;
  manualCooldownUntil: number;
  retryAttempt: number;
  nextRetryAt: number | null;
  lastAcceptedSummary: LastAcceptedSummary | null;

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
    getAuthContext: GetAuthContextFn,
    options?: SyncContributionsOptions,
  ) => Promise<void>;
}

function extractProgress(state: GameStoreState): PlayerProgressState {
  return {
    ore: state.ore,
    pendingRawPower: state.pendingRawPower,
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

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  firstSessionSyncDone: false,
  nextAutoSyncAt: null,
  manualCooldownUntil: 0,
  retryAttempt: 0,
  nextRetryAt: null,
  lastAcceptedSummary: null,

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
      nextState.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS &&
      !nextState.unresolvedSubmission;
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
        ? 'Pending contribution ready to retry.'
        : null,
      nextAutoSyncAt: nowMs + AUTO_SYNC_INTERVAL_MS,
      retryAttempt: 0,
      nextRetryAt: null,
    });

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
    const { nextState } = applyManualDig(progress);
    set({
      ore: nextState.ore,
      pendingRawPower: nextState.pendingRawPower,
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
    const { nextState, oreEarned, rawPowerEarned } = applyPassiveTick(
      progress,
      elapsedSeconds,
    );

    const safeNow = Math.max(current.lastAccountedAt, Math.floor(nowMs));
    if (oreEarned > 0 || rawPowerEarned > 0) {
      set({
        ore: nextState.ore,
        pendingRawPower: nextState.pendingRawPower,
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
      pendingRawPower: nextState.pendingRawPower,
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
    const isComplete =
      nextDepth >= EARTH_TOTAL_DEPTH_METERS && !current.unresolvedSubmission;

    set({
      confirmedGlobalDepthMeters: nextDepth,
      worldUpdatedAt: updatedAt ?? current.worldUpdatedAt,
      syncState: isComplete ? 'complete' : current.syncState,
      dirty:
        nextDepth !== current.confirmedGlobalDepthMeters ? true : current.dirty,
    });
  },

  syncContributions: async (getAuthContext, options = {}) => {
    const {
      trigger = 'manual',
      fetchImpl = fetch,
      storage,
      nowMs = Date.now(),
      generateId = defaultGenerateId,
      randomFn = Math.random,
      sleepFn = defaultSleep,
      maxBatches = trigger === 'background' ? 1 : MAX_SEQUENTIAL_SYNC_BATCHES,
    } = options;

    const initial = get();
    if (initial.isSyncing || initial.isSecondaryTab) {
      return;
    }

    // Respect manual cooldown after successful sync
    if (trigger === 'manual' && nowMs < initial.manualCooldownUntil) {
      return;
    }

    // Respect backoff timer for automatic/recovery triggers
    if (
      trigger !== 'manual' &&
      initial.nextRetryAt !== null &&
      nowMs < initial.nextRetryAt
    ) {
      return;
    }

    // Do not auto-retry permanently conflicted or identity-mismatched submissions
    if (
      trigger !== 'manual' &&
      (initial.syncState === 'conflict' ||
        initial.syncState === 'identity_mismatch')
    ) {
      return;
    }

    // Stop new submissions when complete, EXCEPT reconcile any existing unresolvedSubmission first!
    if (
      initial.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS &&
      !initial.unresolvedSubmission
    ) {
      set({
        syncState: 'complete',
        syncMessage: 'Global excavation has reached 6,371 km.',
      });
      return;
    }

    // Check eligibility before fetching auth token
    if (!initial.unresolvedSubmission) {
      const eligible = calculateSyncBatchRawPower(
        initial.pendingRawPower,
        initial.confirmedGlobalDepthMeters,
      );
      if (eligible < 1) {
        return;
      }
    }

    set({ isSyncing: true, syncState: 'syncing' });

    let authCtx: AuthContext;
    try {
      authCtx = await getAuthContext(false);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to obtain auth token';
      const delay = calculateRetryDelayMs(get().retryAttempt, randomFn);
      set({
        isSyncing: false,
        syncState: 'retry_available',
        syncMessage: `Auth unavailable: ${msg}`,
        retryAttempt: get().retryAttempt + 1,
        nextRetryAt: nowMs + delay,
      });
      return;
    }

    let totalAcceptedMetersInRun = 0;
    let totalAcceptedPowerInRun = 0;
    let batchesSent = 0;

    try {
      while (batchesSent < Math.max(1, maxBatches)) {
        const current = get();
        if (current.isSecondaryTab) break;

        let submission: PendingSubmission | null = current.unresolvedSubmission;
        let isNewSubmission = false;

        if (submission) {
          // Verify identity binding so we never replay another UID's submission
          if (submission.playerUid && submission.playerUid !== authCtx.uid) {
            set({
              isSyncing: false,
              syncState: 'identity_mismatch',
              syncMessage:
                'Saved pending contribution belongs to a different anonymous session. Preserved safely without replaying.',
            });
            return;
          }
          // Bind empty playerUid (from migrated Phase 1 save without saved UID)
          if (!submission.playerUid) {
            submission = { ...submission, playerUid: authCtx.uid };
            set({ unresolvedSubmission: submission });
            const bindSave = writeGameSave(extractProgress(get()), storage);
            if (!bindSave.ok) {
              set({
                isSyncing: false,
                syncState: 'retry_available',
                saveError: `Could not persist pending submission (${bindSave.error ?? 'storage error'}). Sync paused.`,
                syncMessage: 'Local save failed before sync. Progress preserved.',
              });
              return;
            }
          }
        } else {
          if (current.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS) {
            set({
              syncState: 'complete',
              syncMessage: 'Global excavation has reached 6,371 km.',
            });
            break;
          }

          const batchPower = calculateSyncBatchRawPower(
            current.pendingRawPower,
            current.confirmedGlobalDepthMeters,
          );
          if (batchPower < 1) {
            break;
          }

          submission = {
            submissionId: generateId(),
            kind: 'rawPower',
            amount: batchPower,
            playerUid: authCtx.uid,
            createdAt: Math.floor(nowMs),
          };
          isNewSubmission = true;

          // Verify pre-submission persistence SUCCEEDS before sending network request!
          const candidateProgress: PlayerProgressState = {
            ...extractProgress(current),
            unresolvedSubmission: submission,
            playerUid: authCtx.uid,
          };
          const preSave = writeGameSave(candidateProgress, storage);
          if (!preSave.ok) {
            set({
              isSyncing: false,
              syncState: 'retry_available',
              saveError: `Could not save before syncing (${preSave.error ?? 'storage error'}). Request aborted to protect progress.`,
              syncMessage: 'Local save failed before sync. Progress preserved.',
            });
            return;
          }

          set({
            unresolvedSubmission: submission,
            playerUid: authCtx.uid,
            syncMessage: 'Syncing contribution...',
          });
        }

        let result = await submitDigBatch({
          submissionId: submission.submissionId,
          kind: submission.kind,
          amount: submission.amount,
          idToken: authCtx.idToken,
          fetchImpl,
          keepalive: trigger === 'background',
        });

        // Controlled single token refresh on HTTP 401 without switching identities
        if (result.status === 'unauthorized') {
          try {
            const refreshed = await getAuthContext(true);
            if (refreshed.uid !== submission.playerUid) {
              set({
                isSyncing: false,
                syncState: 'identity_mismatch',
                syncMessage:
                  'Session identity changed during token refresh. Pending contribution preserved without replaying.',
              });
              return;
            }
            authCtx = refreshed;
            result = await submitDigBatch({
              submissionId: submission.submissionId,
              kind: submission.kind,
              amount: submission.amount,
              idToken: authCtx.idToken,
              fetchImpl,
              keepalive: trigger === 'background',
            });
          } catch {
            // Fall through to retryable error handling below
          }
        }

        if (result.status === 'ok') {
          const latest = get();
          const confirmed = applyRawPowerSyncConfirmation(
            extractProgress(latest),
            result.acceptedRawPower,
            result.acceptedDeltaMeters,
            result.world.total_depth_meters,
          );

          totalAcceptedMetersInRun += result.acceptedDeltaMeters;
          totalAcceptedPowerInRun += result.acceptedRawPower;
          batchesSent += 1;

          const isComplete =
            confirmed.confirmedGlobalDepthMeters >= EARTH_TOTAL_DEPTH_METERS;
          const finishNow = Date.now();
          const effectiveNow = Math.max(nowMs, finishNow);

          const layerAfter = getLayerForDepth(
            confirmed.confirmedGlobalDepthMeters,
          );
          const syncMessage =
            totalAcceptedMetersInRun > 0
              ? `+${totalAcceptedMetersInRun.toLocaleString()} m contributed to Earth!`
              : `Need at least ${layerAfter.resistance} raw power for 1 m in ${layerAfter.name}. Progress preserved.`;

          set({
            pendingRawPower: confirmed.pendingRawPower,
            totalContributedMeters: confirmed.totalContributedMeters,
            confirmedGlobalDepthMeters: confirmed.confirmedGlobalDepthMeters,
            unresolvedSubmission: null,
            worldUpdatedAt: result.world.updated_at,
            connectionStatus: 'connected',
            syncState: isComplete ? 'complete' : 'synced',
            syncMessage,
            dirty: false,
            retryAttempt: 0,
            nextRetryAt: null,
            firstSessionSyncDone: true,
            nextAutoSyncAt: effectiveNow + AUTO_SYNC_INTERVAL_MS,
            manualCooldownUntil:
              totalAcceptedMetersInRun > 0
                ? effectiveNow + MANUAL_SYNC_COOLDOWN_MS
                : latest.manualCooldownUntil,
            lastAcceptedSummary:
              totalAcceptedMetersInRun > 0
                ? {
                    acceptedDeltaMeters: totalAcceptedMetersInRun,
                    acceptedRawPower: totalAcceptedPowerInRun,
                    at: effectiveNow,
                  }
                : latest.lastAcceptedSummary,
          });

          const postSave = writeGameSave(extractProgress(get()), storage);
          if (!postSave.ok) {
            set({
              saveError: `Synced, but local save failed (${postSave.error ?? 'storage error'}).`,
            });
          }

          // Stop sequential batching if nothing was accepted (resistance increased) or complete
          if (result.acceptedDeltaMeters <= 0 || isComplete) {
            break;
          }

          // Check if another full batch remains for bounded sequential syncing
          const remainingEligible = calculateSyncBatchRawPower(
            get().pendingRawPower,
            get().confirmedGlobalDepthMeters,
          );
          if (remainingEligible < 1 || batchesSent >= maxBatches) {
            break;
          }

          if (SEQUENTIAL_BATCH_DELAY_MS > 0) {
            await sleepFn(SEQUENTIAL_BATCH_DELAY_MS);
          }
          continue;
        }

        if (result.status === 'excavation_complete') {
          set({
            confirmedGlobalDepthMeters: EARTH_TOTAL_DEPTH_METERS,
            unresolvedSubmission: null,
            isSyncing: false,
            syncState: 'complete',
            syncMessage: result.message,
            retryAttempt: 0,
            nextRetryAt: null,
            dirty: false,
          });
          writeGameSave(extractProgress(get()), storage);
          return;
        }

        if (result.status === 'conflict') {
          // Preserve unresolvedSubmission for safe reconciliation; never auto-replace submissionId
          set({
            isSyncing: false,
            syncState: 'conflict',
            syncMessage:
              'Submission ID conflicted on server. Pending contribution preserved for safe reconciliation.',
            nextRetryAt: null,
          });
          return;
        }

        if (result.status === 'bad_request') {
          // Permanently invalid payload: do not auto-retry in a loop
          if (isNewSubmission) {
            set({ unresolvedSubmission: null });
            writeGameSave(extractProgress(get()), storage);
          }
          set({
            isSyncing: false,
            syncState: 'retry_available',
            syncMessage: `Sync rejected: ${result.message}`,
            nextRetryAt: null,
          });
          return;
        }

        // Retryable errors: network, 5xx, invalid_ack, 429, 401 after refresh
        const attempt = get().retryAttempt;
        const backoffDelay =
          result.status === 'rate_limited' && result.retryAfterMs !== null
            ? result.retryAfterMs
            : calculateRetryDelayMs(attempt, randomFn);

        set({
          isSyncing: false,
          connectionStatus:
            result.status === 'error' ? 'offline' : get().connectionStatus,
          syncState: 'retry_available',
          syncMessage: `${result.message} Retrying in ${Math.ceil(backoffDelay / 1000)}s.`,
          retryAttempt: attempt + 1,
          nextRetryAt: nowMs + backoffDelay,
        });
        return;
      }
    } finally {
      if (get().isSyncing) {
        set({ isSyncing: false });
      }
    }
  },
}));
