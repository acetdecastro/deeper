import { EARTH_TOTAL_DEPTH_METERS, MAX_SYNC_RAW_POWER } from '../game/config';
import { countryCodeToFlag } from '../game/countries';
import { calculateSyncBatchRawPower } from '../game/engine/simulation';
import {
  formatDistance,
  formatOre,
  formatSmallNumber,
} from '../game/format';
import { estimateMetersFromRawPower } from '../game/progression/layers';
import type {
  DerivedPlayerStats,
  LayerStatus,
  PendingSubmission,
} from '../game/types';
import type { ActivityEvent, MinerProfile } from '../services/community';
import type { ConnectionStatus, SyncState } from '../stores/gameStore';
import { ActivityTicker } from './ActivityTicker';
import { DigButton } from './DigButton';

interface DigTabProps {
  profile: MinerProfile | null;
  layer: LayerStatus;
  connectionStatus: ConnectionStatus;
  ore: number;
  pendingRawPower: number;
  totalContributedMeters: number;
  stats: DerivedPlayerStats;
  unresolvedSubmission: PendingSubmission | null;
  syncState: SyncState;
  syncMessage: string | null;
  isSyncing: boolean;
  isSecondaryTab: boolean;
  nowMs: number;
  nextScheduledSyncAt: number | null;
  manualCooldownUntil: number;
  nextRetryAt: number | null;
  recentActivity: ActivityEvent[];
  onDig: () => void;
  onSyncNow: () => void;
}

function formatCountdown(targetMs: number | null, nowMs: number): string | null {
  if (targetMs === null) return null;
  const remainingSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getConnectionShortLabel(status: ConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'Online';
    case 'offline':
      return 'Offline';
    default:
      return 'Connecting...';
  }
}

export function DigTab({
  profile,
  layer,
  connectionStatus,
  ore,
  pendingRawPower,
  totalContributedMeters,
  stats,
  unresolvedSubmission,
  syncState,
  syncMessage,
  isSyncing,
  isSecondaryTab,
  nowMs,
  nextScheduledSyncAt,
  manualCooldownUntil,
  nextRetryAt,
  recentActivity,
  onDig,
  onSyncNow,
}: DigTabProps) {
  const effectiveMetersPerTap = stats.digPowerPerTap / layer.resistance;
  const estimatedPendingMeters = estimateMetersFromRawPower(
    pendingRawPower,
    layer.clampedDepthMeters,
  );
  const eligibleRawPower = unresolvedSubmission
    ? unresolvedSubmission.amount
    : calculateSyncBatchRawPower(
        pendingRawPower,
        layer.clampedDepthMeters,
        MAX_SYNC_RAW_POWER,
      );

  const cooldownSeconds = Math.max(
    0,
    Math.ceil((manualCooldownUntil - nowMs) / 1000),
  );
  const hasEligible = Boolean(unresolvedSubmission) || eligibleRawPower >= 1;
  const canSync =
    !isSecondaryTab &&
    !isSyncing &&
    cooldownSeconds === 0 &&
    syncState !== 'identity_mismatch' &&
    ((!layer.isComplete && hasEligible) || Boolean(unresolvedSubmission));

  const retryCountdown =
    nextRetryAt !== null && nextRetryAt > nowMs
      ? formatCountdown(nextRetryAt, nowMs)
      : null;
  const autoCountdown =
    !layer.isComplete && !isSyncing && hasEligible && nextScheduledSyncAt !== null
      ? formatCountdown(nextScheduledSyncAt, nowMs)
      : null;

  const flag = countryCodeToFlag(profile?.countryCode);
  const callsignLabel = profile
    ? `${flag ? `${flag} ` : ''}${profile.displayName}`
    : 'New Miner';

  const statusBadgeClasses =
    connectionStatus === 'connected'
      ? 'bg-neutral-200 text-neutral-800'
      : connectionStatus === 'offline'
        ? 'bg-amber-100 text-amber-900 border border-amber-300'
        : 'bg-neutral-100 text-neutral-600';

  return (
    <div className="space-y-2.5">
      {/* Compact Header + Global Depth */}
      <section className="border border-neutral-300 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-1.5">
          <div className="flex items-baseline gap-2 min-w-0">
            <h1 className="text-base font-bold tracking-wider">DEEPER</h1>
            <span className="text-xs text-neutral-600 truncate">
              {callsignLabel}
            </span>
          </div>
          <span className={`px-2 py-0.5 text-[11px] shrink-0 ${statusBadgeClasses}`}>
            {getConnectionShortLabel(connectionStatus)}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase text-neutral-500">
              Global Depth
            </div>
            <div className="text-xl font-bold tabular-nums leading-tight">
              {formatDistance(layer.clampedDepthMeters)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-semibold">
              {layer.name}{' '}
              <span className="font-normal text-neutral-500">
                ({layer.resistance}x)
              </span>
            </div>
            <div className="text-[11px] text-neutral-500 tabular-nums">
              {layer.progressPercent.toFixed(2)}% of layer
            </div>
          </div>
        </div>

        <div
          className="h-2 w-full bg-neutral-200 border border-neutral-300 overflow-hidden"
          role="progressbar"
          aria-valuenow={Number(layer.progressPercent.toFixed(2))}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${layer.name} excavation progress`}
        >
          <div
            className="h-full bg-neutral-800 transition-all duration-200"
            style={{
              width: `${Math.min(100, Math.max(0, layer.progressPercent))}%`,
            }}
          />
        </div>
      </section>

      {/* Compact Key Personal Stats */}
      <section className="grid grid-cols-3 gap-2 text-center">
        <div className="border border-neutral-300 bg-white p-2">
          <div className="text-[10px] uppercase text-neutral-500">Ore</div>
          <div className="text-sm font-bold tabular-nums">{formatOre(ore)}</div>
        </div>
        <div className="border border-neutral-300 bg-white p-2">
          <div className="text-[10px] uppercase text-neutral-500">Ore / Tap</div>
          <div className="text-sm font-bold tabular-nums">
            {stats.orePerTap.toLocaleString()}
          </div>
        </div>
        <div className="border border-neutral-300 bg-white p-2">
          <div className="text-[10px] uppercase text-neutral-500">Ore / Sec</div>
          <div className="text-sm font-bold tabular-nums">
            {stats.orePerSecond.toLocaleString()}
          </div>
        </div>
      </section>

      {/* Large Primary DIG Button */}
      <DigButton
        orePerTap={stats.orePerTap}
        effectiveMetersPerTap={effectiveMetersPerTap}
        disabled={isSecondaryTab}
        onDig={onDig}
      />

      {/* Compact Recent Activity Ticker */}
      <ActivityTicker events={recentActivity} nowMs={nowMs} />

      {/* Compact Sync Status & Secondary Sync Now Button */}
      <section className="border border-neutral-300 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-semibold tabular-nums">
              Pending: ~{formatDistance(estimatedPendingMeters)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {syncState === 'permanent_error'
                ? 'Sync paused (press Sync Now to retry)'
                : retryCountdown
                  ? `Retry in ${retryCountdown}`
                  : autoCountdown
                    ? `Auto-sync in ${autoCountdown}`
                    : layer.isComplete
                      ? 'Excavation complete'
                      : hasEligible
                        ? 'Auto-sync ready'
                        : `Need ${layer.resistance} raw power for 1 m`}
            </div>
          </div>

          <button
            type="button"
            onClick={onSyncNow}
            disabled={!canSync}
            className="px-3 py-2 text-xs font-bold uppercase tracking-wider bg-neutral-800 text-white shrink-0 touch-manipulation cursor-pointer hover:bg-neutral-700 active:bg-neutral-600 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed"
          >
            {isSyncing
              ? 'Syncing...'
              : cooldownSeconds > 0
                ? `Sync (${cooldownSeconds}s)`
                : 'Sync Now'}
          </button>
        </div>

        {syncMessage && (
          <p className="text-[11px] text-neutral-700 bg-neutral-100 border border-neutral-200 px-2 py-1.5">
            {syncMessage}
          </p>
        )}
      </section>

      {/* Collapsible Technical Diagnostics & Full Stats */}
      <details className="border border-neutral-300 bg-white text-xs">
        <summary className="px-3 py-2 font-semibold text-neutral-600 cursor-pointer select-none">
          Diagnostics &amp; Detailed Stats
        </summary>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-3 pb-3 pt-1 border-t border-neutral-200 text-[11px]">
          <div>
            <dt className="text-neutral-500">Confirmed Contributed</dt>
            <dd className="font-semibold tabular-nums">
              {formatDistance(totalContributedMeters)}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">Pending Raw Power</dt>
            <dd className="font-semibold tabular-nums">
              {formatSmallNumber(pendingRawPower)}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">Dig Power / Tap</dt>
            <dd className="font-semibold tabular-nums">
              {stats.digPowerPerTap.toLocaleString()} base (~
              {formatSmallNumber(effectiveMetersPerTap)} m)
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">Max Offline Cap</dt>
            <dd className="font-semibold tabular-nums">
              {stats.maxOfflineHours}h
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">Target Earth Depth</dt>
            <dd className="font-semibold tabular-nums">
              {formatDistance(EARTH_TOTAL_DEPTH_METERS)}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">Layer Remaining</dt>
            <dd className="font-semibold tabular-nums">
              {formatDistance(layer.remainingMeters)}
            </dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
