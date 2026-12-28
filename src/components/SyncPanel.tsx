import { MAX_SYNC_RAW_POWER } from '../game/config';
import { calculateSyncBatchRawPower } from '../game/engine/simulation';
import { formatDistance, formatSmallNumber } from '../game/format';
import { estimateMetersFromRawPower } from '../game/progression/layers';
import type { PendingSubmission } from '../game/types';
import type { ConnectionStatus, SyncState } from '../stores/gameStore';

interface SyncPanelProps {
  pendingRawPower: number;
  confirmedGlobalDepthMeters: number;
  resistance: number;
  unresolvedSubmission: PendingSubmission | null;
  connectionStatus: ConnectionStatus;
  syncState: SyncState;
  syncMessage: string | null;
  isSyncing: boolean;
  isComplete: boolean;
  disabled: boolean;
  nowMs: number;
  nextScheduledSyncAt: number | null;
  manualCooldownUntil: number;
  nextRetryAt: number | null;
  onSyncNow: () => void;
}

function formatCountdown(targetMs: number | null, nowMs: number): string | null {
  if (targetMs === null) return null;
  const remainingSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getSyncStateLabel(
  syncState: SyncState,
  connectionStatus: ConnectionStatus,
  isComplete: boolean,
): string {
  if (isComplete || syncState === 'complete') return 'Excavation complete';
  if (syncState === 'syncing') return 'Syncing...';
  if (syncState === 'conflict') return 'Sync conflict';
  if (syncState === 'identity_mismatch') return 'Session mismatch';
  if (syncState === 'retry_available') return 'Retry scheduled';
  if (connectionStatus === 'offline') return 'Offline — Local progress active';
  if (connectionStatus === 'connecting') return 'Connecting...';
  return 'Auto-sync active';
}

export function SyncPanel({
  pendingRawPower,
  confirmedGlobalDepthMeters,
  resistance,
  unresolvedSubmission,
  connectionStatus,
  syncState,
  syncMessage,
  isSyncing,
  isComplete,
  disabled,
  nowMs,
  nextScheduledSyncAt,
  manualCooldownUntil,
  nextRetryAt,
  onSyncNow,
}: SyncPanelProps) {
  const estimatedPendingMeters = estimateMetersFromRawPower(
    pendingRawPower,
    confirmedGlobalDepthMeters,
  );
  const eligibleRawPower = unresolvedSubmission
    ? unresolvedSubmission.amount
    : calculateSyncBatchRawPower(
        pendingRawPower,
        confirmedGlobalDepthMeters,
        MAX_SYNC_RAW_POWER,
      );

  const cooldownSeconds = Math.max(
    0,
    Math.ceil((manualCooldownUntil - nowMs) / 1000),
  );
  const hasEligible = Boolean(unresolvedSubmission) || eligibleRawPower >= 1;
  const canSync =
    !disabled &&
    !isSyncing &&
    cooldownSeconds === 0 &&
    syncState !== 'identity_mismatch' &&
    ((!isComplete && hasEligible) || Boolean(unresolvedSubmission));

  const statusLabel = getSyncStateLabel(syncState, connectionStatus, isComplete);
  const retryCountdown =
    nextRetryAt !== null && nextRetryAt > nowMs
      ? formatCountdown(nextRetryAt, nowMs)
      : null;
  const autoCountdown =
    !isComplete && !isSyncing && hasEligible && nextScheduledSyncAt !== null
      ? formatCountdown(nextScheduledSyncAt, nowMs)
      : null;

  return (
    <section className="border border-neutral-300 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-1.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600">
          Global Contribution Sync
        </h2>
        <span className="text-[11px] text-neutral-600">{statusLabel}</span>
      </div>

      <div className="space-y-1 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-neutral-600">Pending contribution:</span>
          <span className="font-bold tabular-nums">
            ~{formatDistance(estimatedPendingMeters)}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 text-[11px] text-neutral-500">
          <span>
            {retryCountdown
              ? `Retry in ${retryCountdown}`
              : autoCountdown
                ? `Auto-sync in ${autoCountdown}`
                : isComplete
                  ? 'Excavation complete'
                  : hasEligible
                    ? 'Auto-sync ready'
                    : `Need ${resistance} raw power for 1 m`}
          </span>
          <span className="tabular-nums">
            Raw: {formatSmallNumber(pendingRawPower)} ({resistance}x)
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={onSyncNow}
        disabled={!canSync}
        className="w-full py-2.5 px-4 text-xs font-bold uppercase tracking-wider bg-neutral-800 text-white touch-manipulation cursor-pointer hover:bg-neutral-700 active:bg-neutral-600 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed"
      >
        {isComplete && !unresolvedSubmission
          ? 'Excavation Complete'
          : isSyncing
            ? 'Syncing...'
            : cooldownSeconds > 0
              ? `Sync Now (${cooldownSeconds}s)`
              : unresolvedSubmission
                ? 'Retry Sync Now'
                : 'Sync Now'}
      </button>

      {syncMessage && (
        <p className="text-xs text-neutral-700 bg-neutral-100 border border-neutral-200 p-2">
          {syncMessage}
        </p>
      )}

      {isComplete && pendingRawPower > 0 && (
        <p className="text-[11px] text-neutral-600">
          Earth excavation is complete. Remaining local progress (~
          {formatDistance(estimatedPendingMeters)}) is tracked personally.
        </p>
      )}
    </section>
  );
}
