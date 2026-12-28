import { MAX_SYNC_BATCH_METERS } from '../game/config';
import { calculateSyncBatchMeters } from '../game/engine/simulation';
import { formatDistance } from '../game/format';
import type { PendingSubmission } from '../game/types';
import type { ConnectionStatus, SyncState } from '../stores/gameStore';

interface SyncPanelProps {
  pendingMeters: number;
  confirmedGlobalDepthMeters: number;
  unresolvedSubmission: PendingSubmission | null;
  connectionStatus: ConnectionStatus;
  syncState: SyncState;
  syncMessage: string | null;
  isSyncing: boolean;
  isComplete: boolean;
  disabled: boolean;
  onSyncNow: () => void;
}

function getSyncStateLabel(
  syncState: SyncState,
  connectionStatus: ConnectionStatus,
  isComplete: boolean,
): string {
  if (isComplete || syncState === 'complete') return 'Excavation complete';
  if (syncState === 'syncing') return 'Syncing...';
  if (syncState === 'retry_available') return 'Retry available';
  if (connectionStatus === 'offline') return 'Offline — Local progress active';
  if (connectionStatus === 'connecting') return 'Connecting...';
  return 'Connected';
}

export function SyncPanel({
  pendingMeters,
  confirmedGlobalDepthMeters,
  unresolvedSubmission,
  connectionStatus,
  syncState,
  syncMessage,
  isSyncing,
  isComplete,
  disabled,
  onSyncNow,
}: SyncPanelProps) {
  const readyBatchMeters = unresolvedSubmission
    ? unresolvedSubmission.deltaMeters
    : calculateSyncBatchMeters(
        pendingMeters,
        confirmedGlobalDepthMeters,
        MAX_SYNC_BATCH_METERS,
      );

  const canSync = !disabled && !isSyncing && !isComplete && readyBatchMeters >= 1;
  const statusLabel = getSyncStateLabel(syncState, connectionStatus, isComplete);

  return (
    <section className="border border-neutral-300 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-1.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600">
          Global Contribution Sync
        </h2>
        <span className="text-[11px] text-neutral-600">{statusLabel}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <div className="text-[11px] text-neutral-500">Pending Local</div>
          <div className="font-semibold tabular-nums">
            {formatDistance(pendingMeters)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-neutral-500">Ready to Submit</div>
          <div className="font-semibold tabular-nums">
            {readyBatchMeters.toLocaleString()} m
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onSyncNow}
        disabled={!canSync}
        className="w-full py-2.5 px-4 text-xs font-bold uppercase tracking-wider bg-neutral-800 text-white touch-manipulation cursor-pointer hover:bg-neutral-700 active:bg-neutral-600 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed"
      >
        {isComplete
          ? 'Excavation Complete'
          : isSyncing
            ? 'Syncing...'
            : unresolvedSubmission
              ? `Retry Sync (${unresolvedSubmission.deltaMeters.toLocaleString()} m)`
              : `Sync Now (${readyBatchMeters.toLocaleString()} m)`}
      </button>

      {syncMessage && (
        <p className="text-xs text-neutral-700 bg-neutral-100 border border-neutral-200 p-2">
          {syncMessage}
        </p>
      )}

      {isComplete && pendingMeters > 0 && (
        <p className="text-[11px] text-neutral-600">
          Earth excavation is complete. Remaining local depth ({formatDistance(pendingMeters)}) is tracked personally.
        </p>
      )}
    </section>
  );
}
