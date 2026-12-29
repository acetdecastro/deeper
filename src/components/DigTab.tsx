import { Icon } from './Icon';
import { PersonalStats } from './PersonalStats';
import { useCallback, type RefObject } from 'react';
import { GameCanvas, type Renderer } from './GameCanvas';
import { EARTH_TOTAL_DEPTH_METERS, MAX_SYNC_RAW_POWER } from '../game/config';
import { countryCodeToFlag } from '../game/countries';
import { calculateSyncBatchRawPower } from '../game/engine/simulation';
import { formatDistance, formatOre, formatSmallNumber } from '../game/format';
import { estimateMetersFromRawPower } from '../game/progression/layers';
import type { DerivedPlayerStats, LayerStatus, PendingSubmission } from '../game/types';
import type { ActivityEvent, MinerProfile } from '../services/community';
import type { ConnectionStatus, SyncState } from '../stores/gameStore';
import { ActivityTicker } from './ActivityTicker';
import { DigButton } from './DigButton';

interface SyncProps {
  layer: LayerStatus;
  connectionStatus: ConnectionStatus;
  pendingRawPower: number;
  unresolvedSubmission: PendingSubmission | null;
  syncState: SyncState;
  syncMessage: string | null;
  isSyncing: boolean;
  isSecondaryTab: boolean;
  nowMs: number;
  nextScheduledSyncAt: number | null;
  manualCooldownUntil: number;
  nextRetryAt: number | null;
  onSyncNow: () => void;
}

interface DigTabProps {
  sync: React.ReactNode;
  active: boolean;
  renderer: RefObject<Renderer>;
  cinematic: boolean;
  profile: MinerProfile | null;
  layer: LayerStatus;
  connectionStatus: ConnectionStatus;
  ore: number;
  pendingRawPower: number;
  totalContributedMeters: number;
  stats: DerivedPlayerStats;
  isSecondaryTab: boolean;
  nowMs: number;
  recentActivity: ActivityEvent[];
  onDig: () => number;
  onHold: (held: boolean) => void;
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
  sync,
  active,
  renderer,
  cinematic,
  profile,
  layer,
  connectionStatus,
  ore,
  pendingRawPower,
  totalContributedMeters,
  stats,
  isSecondaryTab,
  nowMs,
  recentActivity,
  onDig,
  onHold,
}: DigTabProps) {
  const effectiveMetersPerTap = stats.digPowerPerTap / layer.resistance;
  const flag = countryCodeToFlag(profile?.countryCode);
  const callsignLabel = profile ? `${flag ? `${flag} ` : ''}${profile.displayName}` : 'New Miner';

  const dig = useCallback(() => {
    const earned = onDig();
    if (earned > 0) renderer.current?.feedback('impact', earned);
    return earned;
  }, [onDig, renderer]);

  return (
    <div className="play">
      <div className="stage">
        <section className="hud" hidden={!active}>
          <h2>World depth</h2>
          <strong>{formatDistance(layer.clampedDepthMeters)}</strong>
          <div
            className="gauge"
            role="progressbar"
            aria-valuenow={layer.progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${layer.name} excavation progress`}
          >
            <div
              style={{
                width: layer.progressPercent + '%',
                maxWidth: layer.progressPercent < 100 ? 'calc(100% - 2px)' : undefined,
              }}
            />
          </div>
          <div className="layer">
            <b>{layer.name} · </b>
            <span className="threshold">
              {layer.isComplete
                ? 'Complete'
                : layer.endDepthMeters === EARTH_TOTAL_DEPTH_METERS
                  ? 'Target'
                  : 'Next layer'}{' '}
              {formatDistance(layer.endDepthMeters)}
            </span>
          </div>
        </section>

        <GameCanvas active={active} renderer={renderer} cinematic={cinematic} />

        <div className="controls" hidden={!active}>
          <section className="strip">
            <span>
              You dug <b>{formatDistance(totalContributedMeters)}</b>
            </span>
            <span>
              Auto <b>{stats.orePerSecond.toLocaleString()} ore/s</b>
            </span>
          </section>
          <DigButton
            orePerTap={stats.orePerTap}
            effectiveMetersPerTap={effectiveMetersPerTap}
            disabled={!active || isSecondaryTab}
            onDig={dig}
            onHold={onHold}
          />

          {sync}
        </div>
      </div>
      {active && (
        <div className="info">
          <ActivityTicker events={recentActivity} nowMs={nowMs} />
          <p className="identity">
            {callsignLabel} · {getConnectionShortLabel(connectionStatus)}
          </p>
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
                <dd className="font-semibold tabular-nums">{formatSmallNumber(pendingRawPower)}</dd>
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
                <dd className="font-semibold tabular-nums">{stats.maxOfflineHours}h</dd>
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
            <PersonalStats
              ore={ore}
              pendingRawPower={pendingRawPower}
              confirmedGlobalDepthMeters={layer.clampedDepthMeters}
              totalContributedMeters={totalContributedMeters}
              stats={stats}
              resistance={layer.resistance}
            />
          </details>
        </div>
      )}
    </div>
  );
}

export function SyncPanel({
  layer,
  connectionStatus,
  pendingRawPower,
  unresolvedSubmission,
  syncState,
  syncMessage,
  isSyncing,
  isSecondaryTab,
  nowMs,
  nextScheduledSyncAt,
  manualCooldownUntil,
  nextRetryAt,
  onSyncNow,
}: SyncProps) {
  const estimatedPendingMeters = estimateMetersFromRawPower(
    pendingRawPower,
    layer.clampedDepthMeters,
  );
  const eligibleRawPower = unresolvedSubmission
    ? unresolvedSubmission.amount
    : calculateSyncBatchRawPower(pendingRawPower, layer.clampedDepthMeters, MAX_SYNC_RAW_POWER);

  const cooldownSeconds = Math.max(0, Math.ceil((manualCooldownUntil - nowMs) / 1000));
  const hasEligible = Boolean(unresolvedSubmission) || eligibleRawPower >= 1;
  const canSync =
    !isSecondaryTab &&
    !isSyncing &&
    cooldownSeconds === 0 &&
    syncState !== 'identity_mismatch' &&
    ((!layer.isComplete && hasEligible) || Boolean(unresolvedSubmission));

  const retryCountdown =
    nextRetryAt !== null && nextRetryAt > nowMs ? formatCountdown(nextRetryAt, nowMs) : null;
  const autoCountdown =
    !layer.isComplete && !isSyncing && hasEligible && nextScheduledSyncAt !== null
      ? formatCountdown(nextScheduledSyncAt, nowMs)
      : null;

  return (
    <section className="sync">
      {connectionStatus !== 'connected' && (
        <p role="status" className="text-xs text-amber-200">
          {getConnectionShortLabel(connectionStatus)}
        </p>
      )}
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

        <button type="button" onClick={onSyncNow} disabled={!canSync} className="steel">
          <Icon name="sync" size={16} />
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
  );
}
