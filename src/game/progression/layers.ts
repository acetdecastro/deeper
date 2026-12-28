import { EARTH_TOTAL_DEPTH_METERS, GEOLOGICAL_LAYERS, roundFixed } from '../config';
import type {
  GeologicalLayerConfig,
  LayerStatus,
  RawPowerExcavationResult,
} from '../types';

export function clampGlobalDepth(depthMeters: number): number {
  if (!Number.isFinite(depthMeters) || depthMeters <= 0) {
    return 0;
  }
  if (depthMeters >= EARTH_TOTAL_DEPTH_METERS) {
    return EARTH_TOTAL_DEPTH_METERS;
  }
  return depthMeters;
}

export function getLayerForDepth(depthMeters: number): LayerStatus {
  const clampedDepth = clampGlobalDepth(depthMeters);
  const isComplete = clampedDepth >= EARTH_TOTAL_DEPTH_METERS;

  let activeLayer: GeologicalLayerConfig =
    GEOLOGICAL_LAYERS[GEOLOGICAL_LAYERS.length - 1];
  for (const layer of GEOLOGICAL_LAYERS) {
    if (clampedDepth < layer.endDepthMeters) {
      activeLayer = layer;
      break;
    }
  }

  const span = activeLayer.endDepthMeters - activeLayer.startDepthMeters;
  const rawProgress =
    span > 0
      ? ((clampedDepth - activeLayer.startDepthMeters) / span) * 100
      : 100;
  const progressPercent = Number.isFinite(rawProgress)
    ? Math.min(100, Math.max(0, rawProgress))
    : 0;

  const remainingMeters = Math.max(0, activeLayer.endDepthMeters - clampedDepth);

  return {
    id: activeLayer.id,
    name: activeLayer.name,
    resistance: activeLayer.resistance,
    startDepthMeters: activeLayer.startDepthMeters,
    endDepthMeters: activeLayer.endDepthMeters,
    clampedDepthMeters: clampedDepth,
    progressPercent,
    remainingMeters,
    isComplete,
  };
}

/**
 * Pure TypeScript mirror of PostgreSQL's public.compute_raw_power_excavation.
 * Consumes only raw power that produces whole excavation meters across layer
 * boundaries, leaving any insufficient remainder unconsumed.
 */
export function simulateRawPowerExcavation(
  startDepthMeters: number,
  rawPower: number,
): RawPowerExcavationResult {
  let depth = Math.floor(clampGlobalDepth(startDepthMeters));
  const totalPower =
    Number.isFinite(rawPower) && rawPower > 0 ? Math.floor(rawPower) : 0;
  let remainingPower = totalPower;
  let consumedPower = 0;
  let totalMeters = 0;

  while (remainingPower > 0 && depth < EARTH_TOTAL_DEPTH_METERS) {
    const layer = getLayerForDepth(depth);
    const metersLeft = layer.endDepthMeters - depth;
    const affordableMeters = Math.floor(remainingPower / layer.resistance);

    if (affordableMeters <= 0) {
      break;
    }

    const stepMeters = Math.min(metersLeft, affordableMeters);
    const stepPower = stepMeters * layer.resistance;

    depth += stepMeters;
    totalMeters += stepMeters;
    consumedPower += stepPower;
    remainingPower -= stepPower;
  }

  return {
    acceptedRawPower: consumedPower,
    acceptedDeltaMeters: totalMeters,
    remainingRawPower: remainingPower,
    endingDepthMeters: depth,
  };
}

/**
 * Estimates fractional pending excavation meters for UI display using the
 * latest known global resistance. Never used as authoritative accounting.
 */
export function estimateMetersFromRawPower(
  rawPower: number,
  confirmedGlobalDepthMeters: number,
): number {
  if (!Number.isFinite(rawPower) || rawPower <= 0) return 0;
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);
  return roundFixed(rawPower / layer.resistance);
}
