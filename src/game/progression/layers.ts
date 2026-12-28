import { EARTH_TOTAL_DEPTH_METERS, GEOLOGICAL_LAYERS } from '../config';
import type { GeologicalLayerConfig, LayerStatus } from '../types';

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

  let activeLayer: GeologicalLayerConfig = GEOLOGICAL_LAYERS[GEOLOGICAL_LAYERS.length - 1];
  for (const layer of GEOLOGICAL_LAYERS) {
    if (clampedDepth < layer.endDepthMeters) {
      activeLayer = layer;
      break;
    }
  }

  const span = activeLayer.endDepthMeters - activeLayer.startDepthMeters;
  const rawProgress =
    span > 0 ? ((clampedDepth - activeLayer.startDepthMeters) / span) * 100 : 100;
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
