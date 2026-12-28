import { EARTH_TOTAL_DEPTH_METERS } from './config';

export function formatDistance(meters: number): string {
  const safe = Number.isFinite(meters) && meters > 0 ? meters : 0;
  if (safe >= 1000) {
    const km = safe / 1000;
    return `${km.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} km`;
  }
  if (safe > 0 && safe < 1) {
    return `${formatSmallNumber(safe)} m`;
  }
  if (Math.abs(safe - Math.round(safe)) > 1e-6) {
    return `${safe.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} m`;
  }
  return `${Math.round(safe).toLocaleString()} m`;
}

export function formatSmallNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 100) {
    return Math.floor(value).toLocaleString();
  }
  if (value >= 1) {
    const rounded = Math.round(value * 100) / 100;
    return Number.isInteger(rounded)
      ? rounded.toLocaleString()
      : rounded.toLocaleString(undefined, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 2,
        });
  }
  if (value >= 0.01) {
    return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (value >= 0.0001) {
    return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  return '<0.0001';
}

export function formatOre(ore: number): string {
  if (!Number.isFinite(ore) || ore <= 0) return '0';
  if (ore >= 100) {
    return Math.floor(ore).toLocaleString();
  }
  if (ore < 1) {
    return formatSmallNumber(ore);
  }
  return Math.abs(ore - Math.floor(ore)) > 1e-6
    ? ore.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 2,
      })
    : Math.floor(ore).toLocaleString();
}

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return secs > 0 && minutes < 5 ? `${minutes}m ${secs}s` : `${minutes}m`;
  }
  return `${secs}s`;
}

/**
 * Formats personal share of global excavation from confirmed values only.
 * Returns "0%" at zero depth or zero contribution, and "<0.01%" for very
 * small positive percentages.
 */
export function formatContributionPercent(
  confirmedPlayerMeters: number,
  confirmedGlobalDepthMeters: number,
): string {
  if (
    !Number.isFinite(confirmedPlayerMeters) ||
    !Number.isFinite(confirmedGlobalDepthMeters) ||
    confirmedPlayerMeters <= 0 ||
    confirmedGlobalDepthMeters <= 0
  ) {
    return '0%';
  }
  const pct = Math.min(
    100,
    (confirmedPlayerMeters / confirmedGlobalDepthMeters) * 100,
  );
  if (pct > 0 && pct < 0.01) {
    return '<0.01%';
  }
  return `${pct.toFixed(2)}%`;
}

export function formatEarthCompletionPercent(depthMeters: number): string {
  if (!Number.isFinite(depthMeters) || depthMeters <= 0) {
    return '0%';
  }
  const pct = Math.min(100, (depthMeters / EARTH_TOTAL_DEPTH_METERS) * 100);
  if (pct > 0 && pct < 0.01) {
    return '<0.01%';
  }
  return `${pct.toFixed(2)}%`;
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
