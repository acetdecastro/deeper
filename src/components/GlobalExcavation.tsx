import { EARTH_TOTAL_DEPTH_METERS } from '../game/config';
import { formatDistance } from '../game/format';
import type { LayerStatus } from '../game/types';
import type { ConnectionStatus } from '../stores/gameStore';

interface GlobalExcavationProps {
  layer: LayerStatus;
  connectionStatus: ConnectionStatus;
  shortUid: string;
  fullUid: string | null;
}

function getConnectionLabel(status: ConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'offline':
      return 'Offline — Local progress active';
    default:
      return 'Connecting...';
  }
}

export function GlobalExcavation({
  layer,
  connectionStatus,
  shortUid,
  fullUid,
}: GlobalExcavationProps) {
  const badgeClasses =
    connectionStatus === 'connected'
      ? 'bg-neutral-200 text-neutral-800'
      : connectionStatus === 'offline'
        ? 'bg-amber-100 text-amber-900 border border-amber-300'
        : 'bg-neutral-100 text-neutral-600';

  return (
    <section className="border border-neutral-300 bg-white p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 border-b border-neutral-200 pb-2">
        <div>
          <h1 className="text-lg font-bold tracking-wider leading-tight">
            DEEPER
          </h1>
          <p className="text-xs text-neutral-500">Shared Global Excavation</p>
        </div>
        <div className="text-right space-y-1">
          <div
            className="text-xs text-neutral-600 font-mono"
            title={fullUid ?? 'Anonymous session'}
          >
            UID: {shortUid}
          </div>
          <div className={`inline-block px-2 py-0.5 text-[11px] ${badgeClasses}`}>
            {getConnectionLabel(connectionStatus)}
          </div>
        </div>
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase text-neutral-500">
            Global Depth
          </div>
          <div className="text-2xl font-bold tabular-nums">
            {formatDistance(layer.clampedDepthMeters)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] uppercase text-neutral-500">Target</div>
          <div className="text-sm font-semibold tabular-nums text-neutral-700">
            {formatDistance(EARTH_TOTAL_DEPTH_METERS)}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold">
            Layer: {layer.name}{' '}
            <span className="font-normal text-neutral-600">
              ({layer.resistance}x resistance)
            </span>
          </span>
          <span className="tabular-nums text-neutral-700">
            {layer.progressPercent.toFixed(2)}%
          </span>
        </div>

        <div
          className="h-3 w-full bg-neutral-200 border border-neutral-300 overflow-hidden"
          role="progressbar"
          aria-valuenow={Number(layer.progressPercent.toFixed(2))}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${layer.name} excavation progress`}
        >
          <div
            className="h-full bg-neutral-800 transition-all duration-200"
            style={{ width: `${Math.min(100, Math.max(0, layer.progressPercent))}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[11px] text-neutral-600">
          <span>
            {layer.isComplete
              ? 'Excavation complete — Center of the Earth reached!'
              : `${formatDistance(layer.remainingMeters)} remaining in ${layer.name}`}
          </span>
        </div>
      </div>
    </section>
  );
}
