import type { GeologicalLayerConfig, UpgradeConfig, UpgradeId } from './types';

export const EARTH_TOTAL_DEPTH_METERS = 6_371_000;

export const UPGRADE_COST_GROWTH = 1.15;

export const BASE_OFFLINE_RETENTION_HOURS = 2;
export const OFFLINE_RETENTION_HOURS_PER_CAPACITOR_LEVEL = 2;
export const MAX_OFFLINE_RETENTION_HOURS = 12;

export const SIMULATION_TICK_MS = 200;
export const AUTO_SAVE_INTERVAL_MS = 5_000;
export const WORLD_POLL_INTERVAL_MS = 5_000;
export const WELCOME_BACK_THRESHOLD_SECONDS = 60;
export const MAX_SYNC_BATCH_METERS = 10_000;

/**
 * Fixed-point scale (1e6 = 6 decimal places / micrometers) used to prevent
 * cumulative IEEE-754 floating-point drift across ticks, saves, and syncs.
 */
export const FIXED_SCALE = 1_000_000;

export const GEOLOGICAL_LAYERS: readonly GeologicalLayerConfig[] = [
  {
    id: 'crust',
    name: 'Crust',
    startDepthMeters: 0,
    endDepthMeters: 35_000,
    resistance: 1,
  },
  {
    id: 'mantle',
    name: 'Mantle',
    startDepthMeters: 35_000,
    endDepthMeters: 2_900_000,
    resistance: 10,
  },
  {
    id: 'core',
    name: 'Core',
    startDepthMeters: 2_900_000,
    endDepthMeters: EARTH_TOTAL_DEPTH_METERS,
    resistance: 100,
  },
] as const;

export const UPGRADES: Readonly<Record<UpgradeId, UpgradeConfig>> = {
  drill: {
    id: 'drill',
    name: 'Carbide Drill Bit',
    description: '+1 manual ore and +1 base dig power per tap',
    baseCost: 15,
    maxLevel: 100,
  },
  drone: {
    id: 'drone',
    name: 'Auto-Rig Drone',
    description: '+1 passive ore/sec and +1 base dig power/sec',
    baseCost: 50,
    maxLevel: 100,
  },
  capacitor: {
    id: 'capacitor',
    name: 'Core Capacitor',
    description: '+2 hours max offline retention (up to 12 hours)',
    baseCost: 250,
    maxLevel: 5,
  },
} as const;

export const UPGRADE_ORDER: readonly UpgradeId[] = [
  'drill',
  'drone',
  'capacitor',
] as const;

export function roundFixed(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * FIXED_SCALE) / FIXED_SCALE;
}

export function addFixed(a: number, b: number): number {
  const safeA = Number.isFinite(a) ? a : 0;
  const safeB = Number.isFinite(b) ? b : 0;
  return (Math.round(safeA * FIXED_SCALE) + Math.round(safeB * FIXED_SCALE)) / FIXED_SCALE;
}

export function subtractFixedNonNegative(a: number, b: number): number {
  const safeA = Number.isFinite(a) ? a : 0;
  const safeB = Number.isFinite(b) ? b : 0;
  const diff = Math.round(safeA * FIXED_SCALE) - Math.round(safeB * FIXED_SCALE);
  return Math.max(0, diff) / FIXED_SCALE;
}
