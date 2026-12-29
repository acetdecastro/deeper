import { admission, playtestEnabled, PLAYTEST_LIMIT } from '../services/admission';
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
import { createDigLimiter } from '../game/manualDig';
import { clampGlobalDepth, getLayerForDepth } from '../game/progression/layers';
import type {
  OfflineSummary,
  PendingSubmission,
  PlayerProgressState,
  UpgradeId,
} from '../game/types';
import {
  fetchCommunityActivity,
  fetchCommunityFull,
  fetchProfile,
  postRerollCallsign,
  postUpdateCountry,
  type ActivityEvent,
  type LeaderboardEntry,
  type MinerProfile,
} from '../services/community';
import type { LoadSaveResult } from '../services/persistence';
import { createSaveVisibility } from '../services/saveVisibility';
import { submitDigBatch, type DigSubmitResult, type FetchLike } from '../services/sync';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline';
export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'retry_available'
  | 'permanent_error'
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

const depthLimit = playtestEnabled ? PLAYTEST_LIMIT : EARTH_TOTAL_DEPTH_METERS;
const completeMessage = playtestEnabled ? 'The Core awaits.' : 'Global excavation has reached 6,371 km.';

function playBlocked(state: GameStoreState) {
  return state.isSecondaryTab || !admission.canPlay(state.playerUid) ||
    (playtestEnabled && state.confirmedGlobalDepthMeters >= depthLimit);
}

export interface AuthContext {
  uid: string;
  idToken: string;
}

export type GetAuthContextFn = (
  forceRefresh?: boolean,
  signal?: AbortSignal,
) => Promise<AuthContext>;

type SettledBatch = Pick<Extract<DigSubmitResult, { status: 'ok' }>,
  'submissionId' | 'acceptedRawPower' | 'acceptedDeltaMeters' | 'alreadyApplied'>;

export interface SyncContributionsOptions {
  // One optional observer per eligible operation. Never expose player data.
  observe?: (trigger: SyncTrigger) =>
    ((result: { receipts: readonly SettledBatch[]; failed: boolean }) => void) | undefined;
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

const CLIENT_ACTIVITY_FRESH_MS = 55_000;
const CLIENT_COMMUNITY_FRESH_MS = 55_000;

export interface GameStoreState extends PlayerProgressState {
  hydrated: boolean;
  identityRetired: boolean;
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

  // Phase 2B transient profile & community state (never persisted in localStorage)
  profile: MinerProfile | null;
  profileUid: string | null;
  profileLoaded: boolean;
  profileLoading: boolean;
  profileError: string | null;
  rerollCooldownUntil: number;
  profileMutationVersion: number;

  leaderboard: LeaderboardEntry[];
  totalUniqueDiggers: number;
  recentActivity: ActivityEvent[];
  leaderboardUpdatedAt: string | null;
  activityUpdatedAt: string | null;
  communityLastFetchedAt: number | null;
  activityLastFetchedAt: number | null;
  communityLoading: boolean;
  activityLoading: boolean;
  communityError: string | null;

  // Actions
  saveVisibility: ReturnType<typeof createSaveVisibility>;
  hydrateGame: (
    nowMs?: number,
    storage?: Storage | null,
    confirmedLegacy?: boolean,
    override?: LoadSaveResult,
  ) => boolean;
  dig: () => number;
  purchaseUpgrade: (upgradeId: UpgradeId, storage?: Storage | null) => boolean;
  tick: (elapsedSeconds: number, nowMs?: number) => void;
  reconcileOfflineProgress: (nowMs?: number, storage?: Storage | null) => void;
  dismissOfflineSummary: () => void;
  saveGame: (storage?: Storage | null) => boolean;
  setPlayerUid: (uid: string | null) => void;
  retireIdentity: () => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setSecondaryTab: (isSecondary: boolean) => void;
  updateGlobalDepth: (depthMeters: number, updatedAt?: string) => void;
  cancelSyncForHandoff: () => void;
  syncContributions: (
    getAuthContext: GetAuthContextFn,
    options?: SyncContributionsOptions,
  ) => Promise<void>;

  // Phase 2B actions
  loadProfile: (
    getAuthContext: GetAuthContextFn,
    fetchImpl?: FetchLike,
  ) => Promise<void>;
  rerollCallsign: (
    getAuthContext: GetAuthContextFn,
    fetchImpl?: FetchLike,
    nowMs?: number,
  ) => Promise<void>;
  updateCountry: (
    getAuthContext: GetAuthContextFn,
    countryCode: string | null,
    fetchImpl?: FetchLike,
  ) => Promise<void>;
  loadActivity: (options?: {
    force?: boolean;
    fetchImpl?: FetchLike;
    nowMs?: number;
  }) => Promise<void>;
  loadCommunity: (options?: {
    force?: boolean;
    fetchImpl?: FetchLike;
    nowMs?: number;
  }) => Promise<void>;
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

// A pending receipt can be the only owner recorded in an older save. A
// matching token is required even when creating a brand-new submission.
function matchesOwner(state: GameStoreState, uid: string): boolean {
  const pendingUid = state.unresolvedSubmission?.playerUid;
  return !!uid && (!state.playerUid || state.playerUid === uid) &&
    (!pendingUid || pendingUid === uid) && (!state.profileUid || state.profileUid === uid);
}

// An anonymous miner may be impossible to recover once its Firebase session
// is gone. Even a profile with no meters can have a chosen callsign or flag.
export function hasGuestProgress(state: GameStoreState): boolean {
  return state.ore > 0 || state.pendingRawPower > 0 || state.totalContributedMeters > 0 ||
    state.drillLevel > 0 || state.droneLevel > 0 || state.capacitorLevel > 0 ||
    state.unresolvedSubmission !== null || state.profile !== null;
}

function overlayProfileOnLeaderboard(
  entries: LeaderboardEntry[],
  profile: MinerProfile | null,
): LeaderboardEntry[] {
  if (!profile) return entries;
  return entries.map((e) =>
    e.publicPlayerId === profile.publicPlayerId
      ? { ...e, displayName: profile.displayName, countryCode: profile.countryCode }
      : e,
  );
}

function overlayProfileOnActivity(
  events: ActivityEvent[],
  profile: MinerProfile | null,
): ActivityEvent[] {
  if (!profile) return events;
  return events.map((ev) =>
    ev.publicPlayerId === profile.publicPlayerId
      ? { ...ev, displayName: profile.displayName, countryCode: profile.countryCode }
      : ev,
  );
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

const saveVisibility = createSaveVisibility(() => {
  useGameStore.setState({
    dirty: true,
    saveError: 'Cannot confirm the latest save. Keep this tab open and check browser storage.',
  });
});
const writeGameSave = saveVisibility.write;
const takeManualDig = createDigLimiter();
let activeSync: AbortController | null = null;
let identityVersion = 0;
// Profile requests also end when this tab yields ownership, even if the
// same Firebase identity later takes it back. In-flight digs drain separately.
let profileSession = 0;

// A UID comparison alone cannot distinguish A → B → A. Invalidate all
// outstanding requests, including ones that ignore AbortSignal. Leave the
// old save and its exact submission untouched for same-ID reconciliation.
function retireRequests() {
  identityVersion++;
  profileSession++;
  activeSync?.abort();
  activeSync = null;
  return {
    isSyncing: false,
    syncMessage: null,
    firstSessionSyncDone: false,
    manualCooldownUntil: 0,
    lastAcceptedSummary: null,
    profile: null,
    profileUid: null,
    profileLoading: false,
    profileLoaded: false,
    profileError: null,
    rerollCooldownUntil: 0,
    activityLoading: false,
    communityLoading: false,
    communityError: null,
  };
}

// An auth lookup can finish after ownership has moved to another tab.
function checkProfileOwner(state: GameStoreState, uid: string) {
  if (state.isSecondaryTab || !matchesOwner(state, uid)) {
    throw new Error('Miner session changed');
  }
}

// A receipt can confirm meters without identifying a player. Preserve any
// current metadata and invalidate older reads even if no profile exists.
function confirmedMeters(state: GameStoreState, totalMeters: number, profile = state.profile) {
  return {
    profile: profile && { ...profile, totalMeters },
    totalContributedMeters: totalMeters,
    profileMutationVersion: state.profileMutationVersion + 1,
  };
}

// Call only after the owner/session checks. The endpoints have no shared
// server revision. If another snapshot landed during this request, keep
// the higher confirmed total. An uncontested snapshot can correct it down.
function profileSnapshot(state: GameStoreState, profile: MinerProfile, startVersion: number) {
  const totalMeters = state.profileMutationVersion === startVersion
    ? profile.totalMeters
    : Math.max(state.totalContributedMeters, profile.totalMeters);
  return confirmedMeters(state, totalMeters, profile);
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  ...createInitialPlayerState(Date.now()),
  hydrated: false,
  identityRetired: false,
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

  profile: null,
  profileUid: null,
  profileLoaded: false,
  profileLoading: false,
  profileError: null,
  rerollCooldownUntil: 0,
  profileMutationVersion: 0,

  leaderboard: [],
  totalUniqueDiggers: 0,
  recentActivity: [],
  leaderboardUpdatedAt: null,
  activityUpdatedAt: null,
  communityLastFetchedAt: null,
  activityLastFetchedAt: null,
  communityLoading: false,
  activityLoading: false,
  communityError: null,

  saveVisibility,
  hydrateGame: (nowMs = Date.now(), storage, confirmedLegacy, override) => {
    // The owner may supply an account save selected after the ledger check.
    const loaded = override ?? saveVisibility.load(storage, confirmedLegacy);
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
      // Never replace an unreadable save with a new balance on a later write.
      set({ saveError: `Cannot read local save (${loaded.reason}). Enable storage and retry.` });
      return false;
    }

    const { nextState, summary } =
      playtestEnabled && baseState.confirmedGlobalDepthMeters >= depthLimit
        ? { nextState: baseState, summary: null }
        : reconcileOfflineState(baseState, nowMs, baseState.confirmedGlobalDepthMeters);

    const isComplete =
      nextState.confirmedGlobalDepthMeters >= depthLimit &&
      !nextState.unresolvedSubmission;
    const initialSyncState: SyncState = isComplete
      ? 'complete'
      : nextState.unresolvedSubmission
        ? 'retry_available'
        : 'idle';

    const previous = get();
    const replacing = previous.hydrated && previous.playerUid !== nextState.playerUid;
    set({
      ...(replacing ? retireRequests() : {}),
      ...nextState,
      hydrated: true,
      identityRetired: false,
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
    return true;
  },

  dig: () => {
    const current = get();
    if (playBlocked(current) || !takeManualDig(performance.now())) return 0;
    const progress = extractProgress(current);
    const { nextState, oreEarned } = applyManualDig(progress);
    set({
      ore: nextState.ore,
      pendingRawPower: nextState.pendingRawPower,
      dirty: true,
      corruptedSaveDetected: false,
    });
    return oreEarned;
  },

  purchaseUpgrade: (upgradeId, storage) => {
    const current = get();
    if (playBlocked(current)) return false;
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
    if (playBlocked(current)) return;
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
    if (playBlocked(current)) return;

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

  retireIdentity: () => {
    set({
      ...retireRequests(),
      hydrated: false,
      identityRetired: true,
      isSecondaryTab: true,
      syncState: 'identity_mismatch',
      offlineSummary: null,
    });
  },

  setPlayerUid: (uid) => {
    const current = get();
    if (current.playerUid === uid || current.identityRetired) return;
    if (!uid || !matchesOwner(current, uid)) {
      // Never let a provider notification rebind the existing balance. This
      // snapshot is read-only until the owner hydrates the appropriate save.
      current.retireIdentity();
      set({ playerUid: uid, totalContributedMeters: 0 });
    } else {
      set({ playerUid: uid, dirty: true });
    }
  },

  setConnectionStatus: (status) => {
    if (get().connectionStatus !== status) {
      set({ connectionStatus: status });
    }
  },

  setSecondaryTab: (isSecondary) => {
    if (get().identityRetired || get().isSecondaryTab === isSecondary) return;
    if (isSecondary) profileSession++;
    set(isSecondary
      ? { isSecondaryTab: true, profileLoading: false, profileLoaded: false }
      : { isSecondaryTab: false });
  },

  updateGlobalDepth: (depthMeters, updatedAt) => {
    const clamped = clampGlobalDepth(depthMeters);
    const current = get();
    const nextDepth = Math.max(current.confirmedGlobalDepthMeters, clamped);
    const isComplete =
      nextDepth >= depthLimit && !current.unresolvedSubmission;

    set({
      confirmedGlobalDepthMeters: nextDepth,
      worldUpdatedAt: updatedAt ?? current.worldUpdatedAt,
      syncState: isComplete ? 'complete' : current.syncState,
      dirty:
        nextDepth !== current.confirmedGlobalDepthMeters ? true : current.dirty,
    });
  },

  cancelSyncForHandoff: () => {
    if (get().isSecondaryTab) activeSync?.abort();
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
    if (initial.isSyncing || initial.isSecondaryTab || !admission.canPlay(initial.playerUid)) {
      return;
    }

    if (trigger === 'manual' && nowMs < initial.manualCooldownUntil) {
      return;
    }

    if (
      trigger !== 'manual' &&
      initial.nextRetryAt !== null &&
      nowMs < initial.nextRetryAt
    ) {
      return;
    }

    if (
      trigger !== 'manual' &&
      (initial.syncState === 'permanent_error' ||
        initial.syncState === 'conflict' ||
        initial.syncState === 'identity_mismatch')
    ) {
      return;
    }

    if (
      initial.confirmedGlobalDepthMeters >= depthLimit &&
      !initial.unresolvedSubmission
    ) {
      set({
        syncState: 'complete',
        syncMessage: completeMessage,
      });
      return;
    }

    if (!initial.unresolvedSubmission) {
      const eligible = calculateSyncBatchRawPower(
        initial.pendingRawPower,
        initial.confirmedGlobalDepthMeters,
      );
      if (eligible < 1) {
        return;
      }
    }

    const session = profileSession;
    let refresh: AuthContext | null = null;

    // Race each external wait, never the whole state-mutating sync routine.
    // An auth provider or fetch that ignores abort can finish later, but its
    // result cannot re-enter this run once the race has settled.
    const controller = new AbortController();
    activeSync = controller;
    const receipts: SettledBatch[] = [];
    let notify: ReturnType<NonNullable<SyncContributionsOptions['observe']>>;
    try { notify = options.observe?.(trigger); } catch { /* optional feedback */ }
    const { signal } = controller;
    const cancelled = new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const wait = <T>(operation: Promise<T>) => Promise.race([operation, cancelled]);
    set({ isSyncing: true, syncState: 'syncing' });

    try {
      let authCtx: AuthContext | null;
      try {
        authCtx = await wait(getAuthContext(false, signal));
        if (!authCtx || signal.aborted) return;
      } catch {
        if (signal.aborted) return;
        const delay = calculateRetryDelayMs(get().retryAttempt, randomFn);
        set({
          syncState: 'retry_available',
          syncMessage: 'Could not verify your session. Progress kept for retry.',
          retryAttempt: get().retryAttempt + 1,
          nextRetryAt: nowMs + delay,
        });
        return;
      }

      let totalAcceptedMetersInRun = 0;
      let totalAcceptedPowerInRun = 0;
      let batchesSent = 0;

      while (batchesSent < Math.max(1, maxBatches)) {
        const current = get();
        if (signal.aborted || current.isSecondaryTab || !admission.canPlay(current.playerUid)) break;
        if (!matchesOwner(current, authCtx.uid)) {
          set({
            syncState: 'identity_mismatch',
            syncMessage: 'Progress belongs to another miner. Sync paused to protect it.',
          });
          return;
        }

        let submission: PendingSubmission | null = current.unresolvedSubmission;

        if (submission) {
          if (!submission.playerUid || !current.playerUid) {
            submission = { ...submission, playerUid: authCtx.uid };
            const bindSave = writeGameSave({
              ...extractProgress(current), playerUid: authCtx.uid, unresolvedSubmission: submission,
            }, storage);
            if (!bindSave.ok) {
              set({
                syncState: 'retry_available',
                saveError: `Could not persist pending submission (${bindSave.error ?? 'storage error'}). Sync paused.`,
                syncMessage: 'Local save failed before sync. Progress preserved.',
              });
              return;
            }
            set({ playerUid: authCtx.uid, unresolvedSubmission: submission });
          }
        } else {
          if (current.confirmedGlobalDepthMeters >= depthLimit) {
            set({
              syncState: 'complete',
              syncMessage: completeMessage,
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

          const candidateProgress: PlayerProgressState = {
            ...extractProgress(current),
            unresolvedSubmission: submission,
            playerUid: authCtx.uid,
          };
          const preSave = writeGameSave(candidateProgress, storage);
          if (!preSave.ok) {
            set({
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

        if (signal.aborted || get().isSecondaryTab) break;
        const stillPending = () =>
          !signal.aborted && get().playerUid === submission.playerUid &&
          get().unresolvedSubmission === submission;
        const submit = (idToken: string) =>
          wait(
            submitDigBatch({
              submissionId: submission.submissionId,
              kind: submission.kind,
              amount: submission.amount,
              idToken,
              fetchImpl,
              signal,
              keepalive: trigger === 'background',
            }),
          );
        const profileVersion = get().profileMutationVersion;
        let result = await submit(authCtx.idToken);
        if (!stillPending()) return;
        if (result?.status === 'unauthorized' && !get().isSecondaryTab) {
          try {
            const refreshed = await wait(getAuthContext(true, signal));
            if (!refreshed || !stillPending() || get().isSecondaryTab) return;
            if (refreshed.uid !== submission.playerUid) {
              set({
                syncState: 'identity_mismatch',
                syncMessage:
                  'Session identity changed during token refresh. Pending contribution preserved without replaying.',
              });
              return;
            }
            authCtx = refreshed;
            result = await submit(authCtx.idToken);
          } catch {
            // Fall through to retryable error handling
          }
        }

        if (!result || !stillPending()) return;

        if (result.status === 'ok') {
          const latest = get();
          const confirmed = applyRawPowerSyncConfirmation(
            extractProgress(latest),
            result.acceptedRawPower,
            result.acceptedDeltaMeters,
            result.world.total_depth_meters,
            result.rejectedRawPower,
          );

          totalAcceptedMetersInRun += result.acceptedDeltaMeters;
          totalAcceptedPowerInRun += result.acceptedRawPower;
          batchesSent += 1;

          const isComplete =
            confirmed.confirmedGlobalDepthMeters >= depthLimit;
          const effectiveNow = Math.max(nowMs, Date.now());
          const layerAfter = getLayerForDepth(
            confirmed.confirmedGlobalDepthMeters,
          );

          const syncMessage = result.rejectedRawPower > 0
            ? `+${totalAcceptedMetersInRun.toLocaleString()} m contributed. ${result.rejectedRawPower.toLocaleString()} power exceeded the shared limit. Ore kept.`
            : totalAcceptedMetersInRun > 0
              ? `+${totalAcceptedMetersInRun.toLocaleString()} m contributed to Earth!`
              : `Need at least ${layerAfter.resistance} raw power for 1 m in ${layerAfter.name}. Progress preserved.`;

          // Always settle the receipt, including replays. Its player snapshot
          // may predate a profile read or edit that finished during submission.
          const player = result.player;
          let snapshot;
          if (player) {
            refresh = null;
            const concurrent = latest.profileMutationVersion !== profileVersion;
            snapshot = profileSnapshot(
              latest,
              {
                ...(concurrent && latest.profile ? latest.profile : player),
                totalMeters: player.totalMeters,
                rerollCooldownSeconds: latest.profile?.rerollCooldownSeconds ?? 0,
              },
              profileVersion,
            );
          } else {
            // A concurrent read may include this award. A replay may even
            // be in the pre-submit total, so its delta is only a lower bound.
            const delta = result.acceptedDeltaMeters;
            const baseline = current.totalContributedMeters;
            const projected = result.alreadyApplied ? delta : baseline + delta;
            snapshot = confirmedMeters(latest, Math.max(latest.totalContributedMeters, projected));
            const ambiguous = (result.alreadyApplied && baseline > 0) ||
              latest.totalContributedMeters !== baseline;
            if (delta > 0 && ambiguous) refresh = authCtx;
          }

          set({
            ...snapshot,
            pendingRawPower: confirmed.pendingRawPower,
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
                ? Math.max(
                    latest.manualCooldownUntil,
                    effectiveNow + MANUAL_SYNC_COOLDOWN_MS,
                  )
                : latest.manualCooldownUntil,
            lastAcceptedSummary:
              totalAcceptedMetersInRun > 0
                ? {
                    acceptedDeltaMeters: totalAcceptedMetersInRun,
                    acceptedRawPower: totalAcceptedPowerInRun,
                    at: effectiveNow,
                  }
                : latest.lastAcceptedSummary,
            profileUid: player ? authCtx.uid : latest.profileUid,
            profileLoaded: !!player || latest.profileLoaded,
          });

          if (notify) {
            const { submissionId, acceptedRawPower, acceptedDeltaMeters, alreadyApplied } = result;
            receipts.push({ submissionId, acceptedRawPower, acceptedDeltaMeters, alreadyApplied });
          }
          const postSave = writeGameSave(extractProgress(get()), storage);
          if (!postSave.ok) {
            set({
              saveError: `Synced, but local save failed (${postSave.error ?? 'storage error'}).`,
            });
          }

          if (result.rejectedRawPower > 0 || result.acceptedDeltaMeters <= 0 || isComplete) {
            break;
          }

          const remainingEligible = calculateSyncBatchRawPower(
            get().pendingRawPower,
            get().confirmedGlobalDepthMeters,
          );
          if (get().isSecondaryTab || remainingEligible < 1 || batchesSent >= maxBatches) {
            break;
          }

          if (SEQUENTIAL_BATCH_DELAY_MS > 0) {
            await wait(sleepFn(SEQUENTIAL_BATCH_DELAY_MS));
          }
          continue;
        }

        if (result.status === 'excavation_complete') {
          set({
            confirmedGlobalDepthMeters: depthLimit,
            unresolvedSubmission: null,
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
          set({
            syncState: 'conflict',
            syncMessage:
              'Submission ID conflicted on server. Pending contribution preserved for safe reconciliation.',
            nextRetryAt: null,
          });
          return;
        }

        if (result.status === 'bad_request') {
          set({
            unresolvedSubmission: null,
            syncState: 'permanent_error',
            syncMessage: `Sync rejected: ${result.message} Pending progress preserved.`,
            nextRetryAt: null,
            retryAttempt: 0,
          });
          writeGameSave(extractProgress(get()), storage);
          return;
        }

        const attempt = get().retryAttempt;
        const backoffDelay =
          result.status === 'rate_limited' && result.retryAfterMs !== null
            ? result.retryAfterMs
            : calculateRetryDelayMs(attempt, randomFn);

        const nextManualCooldown =
          result.status === 'rate_limited' && result.retryAfterMs !== null
            ? Math.max(get().manualCooldownUntil, nowMs + result.retryAfterMs)
            : get().manualCooldownUntil;

        set({
          connectionStatus:
            result.status === 'error' ? 'offline' : get().connectionStatus,
          syncState: 'retry_available',
          syncMessage: `${result.message} Retrying in ${Math.ceil(backoffDelay / 1000)}s.`,
          retryAttempt: attempt + 1,
          nextRetryAt: nowMs + backoffDelay,
          manualCooldownUntil: nextManualCooldown,
        });
        return;
      }
    } finally {
      if (activeSync === controller) {
        activeSync = null;
        if (signal.aborted) {
          // The server may have committed. Keep the exact submission ID and
          // pending balance for reconciliation by the next owner.
          set({
            isSyncing: false,
            syncState: 'retry_available',
            syncMessage: 'Sync interrupted by tab transfer. Pending progress preserved for retry.',
          });
        } else {
          set({ isSyncing: false });
          const settled = get();
          if (notify && session === profileSession && !settled.isSecondaryTab && !settled.identityRetired) {
            const failed = ['retry_available', 'permanent_error', 'conflict'].includes(settled.syncState);
            try { notify({ receipts, failed }); } catch { /* settlement is already final */ }
          }
        }
      }
    }

    // No receipt field tells us which awards a profile already counted.
    // Settle and persist first. One optional read can resolve ambiguity
    // without holding up handoff or putting a settled ID back in the queue.
    if (refresh && session === profileSession && !get().isSecondaryTab) {
      const version = get().profileMutationVersion;
      const fresh = await fetchProfile(refresh.idToken, fetchImpl).catch(() => null);
      const latest = get();
      if (
        fresh && session === profileSession && !latest.isSecondaryTab &&
        latest.playerUid === refresh.uid && latest.profileMutationVersion === version &&
        fresh.totalMeters !== latest.totalContributedMeters
      ) {
        set(confirmedMeters(latest, fresh.totalMeters));
        get().saveGame(storage);
      }
    }
  },

  loadProfile: async (getAuthContext, fetchImpl = fetch) => {
    const mutationVersionBefore = get().profileMutationVersion;
    if (get().isSecondaryTab || get().profileLoading) return;
    const version = profileSession;
    set({ profileLoading: true, profileError: null });
    try {
      const authCtx = await getAuthContext(false);
      if (version !== profileSession) return;
      const requestUid = authCtx.uid;
      checkProfileOwner(get(), requestUid);
      const snapshot = await fetchProfile(authCtx.idToken, fetchImpl);

      if (version !== profileSession) return;
      const latest = get();
      checkProfileOwner(latest, requestUid);
      // Retain the concurrent receipt's identity and metadata even on an
      // old "missing" result. The GET still supplies cooldown and a total.
      const superseded = latest.profileMutationVersion !== mutationVersionBefore;
      const profile = superseded && latest.profile
        ? {
            ...latest.profile,
            totalMeters: snapshot?.totalMeters ?? latest.profile.totalMeters,
            rerollCooldownSeconds:
              snapshot?.rerollCooldownSeconds ?? latest.profile.rerollCooldownSeconds,
          }
        : snapshot;
      const now = Date.now();
      set((state) => ({
        ...(profile ? profileSnapshot(state, profile, mutationVersionBefore) : { profile: null }),
        profileUid: requestUid,
        profileLoaded: true,
        profileLoading: false,
        rerollCooldownUntil:
          profile && profile.rerollCooldownSeconds > 0
            ? now + profile.rerollCooldownSeconds * 1000
            : state.rerollCooldownUntil,
      }));
    } catch {
      if (version !== profileSession) return;
      if (get().profileMutationVersion !== mutationVersionBefore) {
        set({ profileLoading: false });
        return;
      }
      set({
        profileLoading: false,
        profileLoaded: false,
        profileError: 'Could not load miner profile right now.',
      });
    }
  },

  rerollCallsign: async (
    getAuthContext,
    fetchImpl = fetch,
    nowMs = Date.now(),
  ) => {
    if (nowMs < get().rerollCooldownUntil) return;
    if (get().isSecondaryTab || get().profileLoading) return;
    const version = profileSession;
    const mutationVersionBefore = get().profileMutationVersion;
    set({ profileLoading: true, profileError: null });
    try {
      const authCtx = await getAuthContext(false);
      if (version !== profileSession) return;
      const requestUid = authCtx.uid;
      checkProfileOwner(get(), requestUid);
      const res = await postRerollCallsign(authCtx.idToken, fetchImpl);

      if (version !== profileSession) return;
      checkProfileOwner(get(), requestUid);

      if (res.status === 'ok') {
        const cooldownMs = Math.max(0, res.profile.rerollCooldownSeconds) * 1000;
        set((state) => ({
          ...profileSnapshot(state, res.profile, mutationVersionBefore),
          profileUid: requestUid,
          profileLoaded: true,
          profileLoading: false,
          rerollCooldownUntil: nowMs + cooldownMs,
          leaderboard: overlayProfileOnLeaderboard(state.leaderboard, res.profile),
          recentActivity: overlayProfileOnActivity(state.recentActivity, res.profile),
        }));
      } else if (res.status === 'cooldown') {
        set({
          profileLoading: false,
          rerollCooldownUntil: nowMs + res.retryAfterSeconds * 1000,
          profileError: res.message,
        });
      } else {
        set({ profileLoading: false, profileError: 'Could not reroll callsign right now.' });
      }
    } catch {
      if (version !== profileSession) return;
      set({
        profileLoading: false,
        profileError: 'Could not reroll callsign right now.',
      });
    }
  },

  updateCountry: async (getAuthContext, countryCode, fetchImpl = fetch) => {
    if (get().isSecondaryTab || get().profileLoading) return;
    const version = profileSession;
    const mutationVersionBefore = get().profileMutationVersion;
    set({ profileLoading: true, profileError: null });
    try {
      const authCtx = await getAuthContext(false);
      if (version !== profileSession) return;
      const requestUid = authCtx.uid;
      checkProfileOwner(get(), requestUid);
      const res = await postUpdateCountry(authCtx.idToken, countryCode, fetchImpl);

      if (version !== profileSession) return;
      checkProfileOwner(get(), requestUid);

      if (res.status === 'ok') {
        set((state) => ({
          ...profileSnapshot(state, res.profile, mutationVersionBefore),
          profileUid: requestUid,
          profileLoaded: true,
          profileLoading: false,
          leaderboard: overlayProfileOnLeaderboard(state.leaderboard, res.profile),
          recentActivity: overlayProfileOnActivity(state.recentActivity, res.profile),
        }));
      } else {
        set({ profileLoading: false, profileError: 'Could not update country right now.' });
      }
    } catch {
      if (version !== profileSession) return;
      set({
        profileLoading: false,
        profileError: 'Could not update country right now.',
      });
    }
  },

  loadActivity: async (options = {}) => {
    const { force = false, fetchImpl = fetch, nowMs = Date.now() } = options;
    const state = get();
    if (state.activityLoading || state.communityLoading) return;
    if (
      !force &&
      state.activityLastFetchedAt !== null &&
      nowMs - state.activityLastFetchedAt < CLIENT_ACTIVITY_FRESH_MS
    ) {
      return;
    }

    const version = identityVersion;
    set({ activityLoading: true });
    try {
      const data = await fetchCommunityActivity(fetchImpl);
      if (version !== identityVersion) return;
      const currentProfile = get().profile;
      set({
        recentActivity: overlayProfileOnActivity(
          data.recentActivity,
          currentProfile,
        ),
        activityUpdatedAt: data.activityUpdatedAt,
        activityLastFetchedAt: nowMs,
        activityLoading: false,
      });
    } catch {
      if (version === identityVersion) set({ activityLoading: false });
    }
  },

  loadCommunity: async (options = {}) => {
    const { force = false, fetchImpl = fetch, nowMs = Date.now() } = options;
    const state = get();
    if (state.communityLoading) return;
    if (
      !force &&
      state.communityLastFetchedAt !== null &&
      nowMs - state.communityLastFetchedAt < CLIENT_COMMUNITY_FRESH_MS
    ) {
      return;
    }

    const version = identityVersion;
    set({ communityLoading: true, communityError: null });
    try {
      const data = await fetchCommunityFull(fetchImpl);
      if (version !== identityVersion) return;
      const currentProfile = get().profile;
      set({
        leaderboard: overlayProfileOnLeaderboard(data.leaderboard, currentProfile),
        totalUniqueDiggers: data.totalUniqueDiggers,
        recentActivity: overlayProfileOnActivity(
          data.recentActivity,
          currentProfile,
        ),
        leaderboardUpdatedAt: data.leaderboardUpdatedAt,
        activityUpdatedAt: data.activityUpdatedAt,
        communityLastFetchedAt: nowMs,
        activityLastFetchedAt: nowMs,
        communityLoading: false,
        communityError: null,
      });
    } catch {
      if (version !== identityVersion) return;
      set({
        communityLoading: false,
        communityError: 'Community data is temporarily unavailable.',
      });
    }
  },
}));
