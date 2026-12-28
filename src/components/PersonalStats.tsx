import { formatDistance, formatOre, formatSmallNumber } from '../game/format';
import { estimateMetersFromRawPower } from '../game/progression/layers';
import type { DerivedPlayerStats } from '../game/types';

interface PersonalStatsProps {
  ore: number;
  pendingRawPower: number;
  confirmedGlobalDepthMeters: number;
  totalContributedMeters: number;
  stats: DerivedPlayerStats;
  resistance: number;
}

export function PersonalStats({
  ore,
  pendingRawPower,
  confirmedGlobalDepthMeters,
  totalContributedMeters,
  stats,
  resistance,
}: PersonalStatsProps) {
  const effectiveMetersPerTap = stats.digPowerPerTap / resistance;
  const estimatedPendingMeters = estimateMetersFromRawPower(
    pendingRawPower,
    confirmedGlobalDepthMeters,
  );

  return (
    <section className="border border-neutral-300 bg-white p-4 space-y-2">
      <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600 border-b border-neutral-200 pb-1.5">
        Personal Statistics
      </h2>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        <div className="bg-neutral-50 border border-neutral-200 p-2">
          <dt className="text-[11px] text-neutral-500">Available Ore</dt>
          <dd className="text-base font-bold tabular-nums">{formatOre(ore)}</dd>
        </div>

        <div
          className="bg-neutral-50 border border-neutral-200 p-2"
          title={`Raw power: ${formatSmallNumber(pendingRawPower)} (at ${resistance}x resistance)`}
        >
          <dt className="text-[11px] text-neutral-500">Est. Pending Depth</dt>
          <dd className="text-base font-bold tabular-nums">
            ~{formatDistance(estimatedPendingMeters)}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Ore / Tap</dt>
          <dd className="font-semibold tabular-nums">
            {stats.orePerTap.toLocaleString()}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Ore / Sec</dt>
          <dd className="font-semibold tabular-nums">
            {stats.orePerSecond.toLocaleString()}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Dig Power / Tap</dt>
          <dd className="font-semibold tabular-nums">
            {stats.digPowerPerTap.toLocaleString()} base
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Effective / Tap</dt>
          <dd className="font-semibold tabular-nums">
            ~{formatSmallNumber(effectiveMetersPerTap)} m
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Confirmed Contributed</dt>
          <dd className="font-semibold tabular-nums">
            {formatDistance(totalContributedMeters)}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-neutral-500">Max Offline Cap</dt>
          <dd className="font-semibold tabular-nums">
            {stats.maxOfflineHours}h
          </dd>
        </div>
      </dl>
    </section>
  );
}
