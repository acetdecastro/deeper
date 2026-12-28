import {
  EARTH_TOTAL_DEPTH_METERS,
  MAX_SYNC_RAW_POWER,
  RETRY_BACKOFF_DELAYS_MS,
  RETRY_JITTER_RATIO,
  WELCOME_BACK_THRESHOLD_SECONDS,
  addFixed,
  roundFixed,
  subtractFixedNonNegative,
} from '../config';
import { getDerivedStats } from '../economy/upgrades';
import {
  clampGlobalDepth,
  estimateMetersFromRawPower,
  getLayerForDepth,
} from '../progression/layers';
import type {
  OfflineEarningsResult,
  OfflineSummary,
  PlayerProgressState,
} from '../types';

export function createInitialPlayerState(nowMs: number): PlayerProgressState {
  const safeNow = Number.isFinite(nowMs) && nowMs >= 0 ? Math.floor(nowMs) : 0;
  return {
    ore: 0,
    pendingRawPower: 0,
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
  rawPowerEarned: number;
}

/**
 * Manual dig accumulates personal ore and RAW excavation power.
 * Geological resistance is never applied on the client during accumulation.
 */
export function applyManualDig(state: PlayerProgressState): DigActionResult {
  const stats = getDerivedStats(state);
  const oreEarned = roundFixed(stats.orePerTap);
  const rawPowerEarned = roundFixed(stats.digPowerPerTap);

  const nextState: PlayerProgressState = {
    ...state,
    ore: addFixed(state.ore, oreEarned),
    pendingRawPower: addFixed(state.pendingRawPower, rawPowerEarned),
  };

  return {
    nextState,
    oreEarned,
    rawPowerEarned,
  };
}

/**
 * Passive tick accumulates personal ore and RAW excavation power.
 * Geological resistance is never applied on the client during accumulation.
 */
export function applyPassiveTick(
  state: PlayerProgressState,
  elapsedSeconds: number,
): DigActionResult {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) {
    return {
      nextState: state,
      oreEarned: 0,
      rawPowerEarned: 0,
    };
  }

  const stats = getDerivedStats(state);
  if (stats.orePerSecond <= 0 && stats.digPowerPerSecond <= 0) {
    return {
      nextState: state,
      oreEarned: 0,
      rawPowerEarned: 0,
    };
  }

  const oreEarned = roundFixed(stats.orePerSecond * elapsedSeconds);
  const rawPowerEarned = roundFixed(stats.digPowerPerSecond * elapsedSeconds);

  const nextState: PlayerProgressState = {
    ...state,
    ore: addFixed(state.ore, oreEarned),
    pendingRawPower: addFixed(state.pendingRawPower, rawPowerEarned),
  };

  return {
    nextState,
    oreEarned,
    rawPowerEarned,
  };
}

export function calculateOfflineEarnings(
  lastSavedAt: number,
  now: number,
  orePerSecond: number,
  digPowerPerSecond: number,
  maxOfflineSeconds: number,
  currentResistance: number = 1,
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
      rawPowerEarned: 0,
      estimatedMeters: 0,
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
  const rawPowerEarned =
    safeDigPerSec > 0 ? roundFixed(safeDigPerSec * effectiveSeconds) : 0;
  const estimatedMeters =
    rawPowerEarned > 0 ? roundFixed(rawPowerEarned / currentResistance) : 0;

  return {
    elapsedSeconds: rawElapsedSeconds,
    effectiveSeconds,
    oreEarned,
    rawPowerEarned,
    estimatedMeters,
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
    pendingRawPower: addFixed(state.pendingRawPower, earnings.rawPowerEarned),
    lastAccountedAt: Math.max(state.lastAccountedAt, safeNow),
  };

  const hasEarnings = earnings.oreEarned > 0 || earnings.rawPowerEarned > 0;
  const summary: OfflineSummary | null =
    earnings.elapsedSeconds > WELCOME_BACK_THRESHOLD_SECONDS && hasEarnings
      ? {
          timeAwaySeconds: earnings.elapsedSeconds,
          effectiveDurationSeconds: earnings.effectiveSeconds,
          oreEarned: earnings.oreEarned,
          rawPowerEarned: earnings.rawPowerEarned,
          estimatedMeters: estimateMetersFromRawPower(
            earnings.rawPowerEarned,
            confirmedGlobalDepthMeters,
          ),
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

/**
 * Returns the whole raw power amount eligible to submit to POST /api/dig.
 * Returns 0 when Earth excavation is complete or when pendingRawPower cannot
 * yet produce at least 1 whole meter at the current known resistance.
 */
export function calculateSyncBatchRawPower(
  pendingRawPower: number,
  confirmedGlobalDepthMeters: number,
  maxBatchRawPower: number = MAX_SYNC_RAW_POWER,
): number {
  if (!Number.isFinite(pendingRawPower) || pendingRawPower < 1) {
    return 0;
  }
  const clampedDepth = clampGlobalDepth(confirmedGlobalDepthMeters);
  if (clampedDepth >= EARTH_TOTAL_DEPTH_METERS) {
    return 0;
  }

  const layer = getLayerForDepth(clampedDepth);
  const wholePower = Math.floor(pendingRawPower);
  if (wholePower < layer.resistance) {
    return 0;
  }

  const safeMaxBatch = Math.max(1, Math.floor(maxBatchRawPower));
  return Math.min(wholePower, safeMaxBatch);
}

/**
 * Applies a server-confirmed rawPower contribution.
 * Retires accepted and permanently rejected power (preserving unconsumed remainder, fractional
 * raw power, and newly earned power during the in-flight request) and adds
 * acceptedDeltaMeters to lifetime confirmed contribution.
 */
export function applyRawPowerSyncConfirmation(
  state: PlayerProgressState,
  acceptedRawPower: number,
  acceptedDeltaMeters: number,
  authoritativeGlobalDepthMeters: number,
  rejectedRawPower = 0,
): PlayerProgressState {
  const safeAcceptedPower =
    Number.isFinite(acceptedRawPower) && acceptedRawPower > 0
      ? Math.floor(acceptedRawPower)
      : 0;
  const safeAcceptedMeters =
    Number.isFinite(acceptedDeltaMeters) && acceptedDeltaMeters > 0
      ? Math.floor(acceptedDeltaMeters)
      : 0;
  const clampedGlobal = clampGlobalDepth(authoritativeGlobalDepthMeters);

  return {
    ...state,
    pendingRawPower: subtractFixedNonNegative(
      state.pendingRawPower,
      safeAcceptedPower + rejectedRawPower,
    ),
    totalContributedMeters: state.totalContributedMeters + safeAcceptedMeters,
    confirmedGlobalDepthMeters: Math.max(
      state.confirmedGlobalDepthMeters,
      clampedGlobal,
    ),
    unresolvedSubmission: null,
  };
}

/**
 * Exponential backoff delay with bounded random jitter (30s -> 60s -> 120s -> 300s).
 */
export function calculateRetryDelayMs(
  attemptNumber: number,
  randomFn: () => number = Math.random,
): number {
  const index = Math.min(
    Math.max(0, Math.floor(attemptNumber)),
    RETRY_BACKOFF_DELAYS_MS.length - 1,
  );
  const base = RETRY_BACKOFF_DELAYS_MS[index];
  const rawRandom = randomFn();
  const r = Number.isFinite(rawRandom) ? Math.min(1, Math.max(0, rawRandom)) : 0.5;
  const jitterOffset = (r * 2 - 1) * RETRY_JITTER_RATIO;
  return Math.max(1000, Math.round(base * (1 + jitterOffset)));
}
