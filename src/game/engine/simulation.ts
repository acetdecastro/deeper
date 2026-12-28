import {
  EARTH_TOTAL_DEPTH_METERS,
  MAX_SYNC_BATCH_METERS,
  WELCOME_BACK_THRESHOLD_SECONDS,
  addFixed,
  roundFixed,
  subtractFixedNonNegative,
} from '../config';
import { getDerivedStats } from '../economy/upgrades';
import { clampGlobalDepth, getLayerForDepth } from '../progression/layers';
import type {
  OfflineEarningsResult,
  OfflineSummary,
  PlayerProgressState,
} from '../types';

export function createInitialPlayerState(nowMs: number): PlayerProgressState {
  const safeNow = Number.isFinite(nowMs) && nowMs >= 0 ? Math.floor(nowMs) : 0;
  return {
    ore: 0,
    pendingMeters: 0,
    totalContributedMeters: 0,
    confirmedGlobalDepthMeters: 0,
    drillLevel: 0,
    droneLevel: 0,
    capacitorLevel: 0,
    lastAccountedAt: safeNow,
    unresolvedSubmission: null,
    playerUid: null,
  };
}

export interface DigActionResult {
  nextState: PlayerProgressState;
  oreEarned: number;
  metersDug: number;
  resistance: number;
}

export function applyManualDig(
  state: PlayerProgressState,
  confirmedGlobalDepthMeters: number = state.confirmedGlobalDepthMeters,
): DigActionResult {
  const stats = getDerivedStats(state);
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);

  const oreEarned = roundFixed(stats.orePerTap);
  const metersDug = roundFixed(stats.digPowerPerTap / layer.resistance);

  const nextState: PlayerProgressState = {
    ...state,
    ore: addFixed(state.ore, oreEarned),
    pendingMeters: addFixed(state.pendingMeters, metersDug),
  };

  return {
    nextState,
    oreEarned,
    metersDug,
    resistance: layer.resistance,
  };
}

export function applyPassiveTick(
  state: PlayerProgressState,
  elapsedSeconds: number,
  confirmedGlobalDepthMeters: number = state.confirmedGlobalDepthMeters,
): DigActionResult {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) {
    const layer = getLayerForDepth(confirmedGlobalDepthMeters);
    return {
      nextState: state,
      oreEarned: 0,
      metersDug: 0,
      resistance: layer.resistance,
    };
  }

  const stats = getDerivedStats(state);
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);

  if (stats.orePerSecond <= 0 && stats.digPowerPerSecond <= 0) {
    return {
      nextState: state,
      oreEarned: 0,
      metersDug: 0,
      resistance: layer.resistance,
    };
  }

  const oreEarned = roundFixed(stats.orePerSecond * elapsedSeconds);
  const metersDug = roundFixed(
    (stats.digPowerPerSecond * elapsedSeconds) / layer.resistance,
  );

  const nextState: PlayerProgressState = {
    ...state,
    ore: addFixed(state.ore, oreEarned),
    pendingMeters: addFixed(state.pendingMeters, metersDug),
  };

  return {
    nextState,
    oreEarned,
    metersDug,
    resistance: layer.resistance,
  };
}

export function calculateOfflineEarnings(
  lastSavedAt: number,
  now: number,
  orePerSecond: number,
  digPowerPerSecond: number,
  maxOfflineSeconds: number,
  currentResistance: number,
): OfflineEarningsResult {
  if (
    !Number.isFinite(lastSavedAt) ||
    !Number.isFinite(now) ||
    !Number.isFinite(orePerSecond) ||
    !Number.isFinite(digPowerPerSecond) ||
    !Number.isFinite(maxOfflineSeconds) ||
    !Number.isFinite(currentResistance) ||
    currentResistance <= 0
  ) {
    return {
      elapsedSeconds: 0,
      effectiveSeconds: 0,
      oreEarned: 0,
      metersDug: 0,
      capped: false,
    };
  }

  const rawElapsedSeconds = Math.max(0, (now - lastSavedAt) / 1000);
  const safeCapSeconds = Math.max(0, maxOfflineSeconds);
  const effectiveSeconds = Math.min(rawElapsedSeconds, safeCapSeconds);
  const capped = rawElapsedSeconds > safeCapSeconds && safeCapSeconds > 0;

  const safeOrePerSec = Math.max(0, orePerSecond);
  const safeDigPerSec = Math.max(0, digPowerPerSecond);

  const oreEarned =
    safeOrePerSec > 0 ? roundFixed(safeOrePerSec * effectiveSeconds) : 0;
  const metersDug =
    safeDigPerSec > 0
      ? roundFixed((safeDigPerSec * effectiveSeconds) / currentResistance)
      : 0;

  return {
    elapsedSeconds: rawElapsedSeconds,
    effectiveSeconds,
    oreEarned,
    metersDug,
    capped,
  };
}

export interface OfflineReconciliationResult {
  nextState: PlayerProgressState;
  earnings: OfflineEarningsResult;
  summary: OfflineSummary | null;
}

export function reconcileOfflineState(
  state: PlayerProgressState,
  nowMs: number,
  confirmedGlobalDepthMeters: number = state.confirmedGlobalDepthMeters,
): OfflineReconciliationResult {
  const safeNow = Number.isFinite(nowMs) ? Math.floor(nowMs) : state.lastAccountedAt;
  const stats = getDerivedStats(state);
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);

  const earnings = calculateOfflineEarnings(
    state.lastAccountedAt,
    safeNow,
    stats.orePerSecond,
    stats.digPowerPerSecond,
    stats.maxOfflineSeconds,
    layer.resistance,
  );

  const nextState: PlayerProgressState = {
    ...state,
    ore: addFixed(state.ore, earnings.oreEarned),
    pendingMeters: addFixed(state.pendingMeters, earnings.metersDug),
    lastAccountedAt: Math.max(state.lastAccountedAt, safeNow),
  };

  const hasEarnings = earnings.oreEarned > 0 || earnings.metersDug > 0;
  const summary: OfflineSummary | null =
    earnings.elapsedSeconds > WELCOME_BACK_THRESHOLD_SECONDS && hasEarnings
      ? {
          timeAwaySeconds: earnings.elapsedSeconds,
          effectiveDurationSeconds: earnings.effectiveSeconds,
          oreEarned: earnings.oreEarned,
          metersDug: earnings.metersDug,
          capReached: earnings.capped,
          maxOfflineHours: stats.maxOfflineHours,
        }
      : null;

  return {
    nextState,
    earnings,
    summary,
  };
}

export function calculateSyncBatchMeters(
  pendingMeters: number,
  confirmedGlobalDepthMeters: number,
  maxBatchMeters: number = MAX_SYNC_BATCH_METERS,
): number {
  if (!Number.isFinite(pendingMeters) || pendingMeters < 1) {
    return 0;
  }
  const wholePending = Math.floor(pendingMeters);
  const remainingGlobal = Math.max(
    0,
    EARTH_TOTAL_DEPTH_METERS - Math.floor(clampGlobalDepth(confirmedGlobalDepthMeters)),
  );
  if (remainingGlobal <= 0) {
    return 0;
  }
  const safeMaxBatch = Math.max(1, Math.floor(maxBatchMeters));
  return Math.min(wholePending, safeMaxBatch, remainingGlobal);
}

export function applySyncConfirmation(
  state: PlayerProgressState,
  acceptedDeltaMeters: number,
  authoritativeGlobalDepthMeters: number,
): PlayerProgressState {
  const safeAccepted =
    Number.isFinite(acceptedDeltaMeters) && acceptedDeltaMeters > 0
      ? Math.floor(acceptedDeltaMeters)
      : 0;
  const clampedGlobal = clampGlobalDepth(authoritativeGlobalDepthMeters);

  return {
    ...state,
    pendingMeters: subtractFixedNonNegative(state.pendingMeters, safeAccepted),
    totalContributedMeters: state.totalContributedMeters + safeAccepted,
    confirmedGlobalDepthMeters: Math.max(
      state.confirmedGlobalDepthMeters,
      clampedGlobal,
    ),
    unresolvedSubmission: null,
  };
}
