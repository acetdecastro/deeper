import {
  BASE_OFFLINE_RETENTION_HOURS,
  MAX_OFFLINE_RETENTION_HOURS,
  OFFLINE_RETENTION_HOURS_PER_CAPACITOR_LEVEL,
  UPGRADES,
  UPGRADE_COST_GROWTH,
  subtractFixedNonNegative,
} from '../config';
import type {
  DerivedPlayerStats,
  EquipmentLevels,
  PlayerProgressState,
  UpgradeId,
} from '../types';

export function clampLevel(level: number, maxLevel: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0;
  return Math.min(maxLevel, Math.floor(level));
}

export function getEquipmentLevel(
  levels: EquipmentLevels,
  upgradeId: UpgradeId,
): number {
  switch (upgradeId) {
    case 'drill':
      return clampLevel(levels.drillLevel, UPGRADES.drill.maxLevel);
    case 'drone':
      return clampLevel(levels.droneLevel, UPGRADES.drone.maxLevel);
    case 'capacitor':
      return clampLevel(levels.capacitorLevel, UPGRADES.capacitor.maxLevel);
  }
}

export function getUpgradeCost(
  upgradeId: UpgradeId,
  currentLevel: number,
): number | null {
  const config = UPGRADES[upgradeId];
  const safeLevel = clampLevel(currentLevel, config.maxLevel);
  if (safeLevel >= config.maxLevel) {
    return null;
  }
  return Math.floor(config.baseCost * Math.pow(UPGRADE_COST_GROWTH, safeLevel));
}

export function getDerivedStats(levels: EquipmentLevels): DerivedPlayerStats {
  const drillLevel = clampLevel(levels.drillLevel, UPGRADES.drill.maxLevel);
  const droneLevel = clampLevel(levels.droneLevel, UPGRADES.drone.maxLevel);
  const capacitorLevel = clampLevel(
    levels.capacitorLevel,
    UPGRADES.capacitor.maxLevel,
  );

  const orePerTap = 1 + drillLevel;
  const digPowerPerTap = 1 + drillLevel;
  const orePerSecond = droneLevel;
  const digPowerPerSecond = droneLevel;
  const maxOfflineHours = Math.min(
    BASE_OFFLINE_RETENTION_HOURS +
      capacitorLevel * OFFLINE_RETENTION_HOURS_PER_CAPACITOR_LEVEL,
    MAX_OFFLINE_RETENTION_HOURS,
  );

  return {
    orePerTap,
    digPowerPerTap,
    orePerSecond,
    digPowerPerSecond,
    maxOfflineHours,
    maxOfflineSeconds: maxOfflineHours * 3600,
  };
}

export function canPurchaseUpgrade(
  state: Pick<PlayerProgressState, 'ore' | 'drillLevel' | 'droneLevel' | 'capacitorLevel'>,
  upgradeId: UpgradeId,
): boolean {
  if (!Number.isFinite(state.ore) || state.ore < 0) return false;
  const currentLevel = getEquipmentLevel(state, upgradeId);
  const cost = getUpgradeCost(upgradeId, currentLevel);
  if (cost === null) return false;
  return state.ore >= cost;
}

export interface UpgradePurchaseResult {
  nextState: PlayerProgressState;
  purchased: boolean;
  cost: number;
}

export function purchaseUpgradeState(
  state: PlayerProgressState,
  upgradeId: UpgradeId,
): UpgradePurchaseResult {
  const currentLevel = getEquipmentLevel(state, upgradeId);
  const cost = getUpgradeCost(upgradeId, currentLevel);

  if (cost === null || !Number.isFinite(state.ore) || state.ore < cost) {
    return { nextState: state, purchased: false, cost: 0 };
  }

  const nextOre = subtractFixedNonNegative(state.ore, cost);
  const nextState: PlayerProgressState = {
    ...state,
    ore: nextOre,
    drillLevel:
      upgradeId === 'drill' ? currentLevel + 1 : state.drillLevel,
    droneLevel:
      upgradeId === 'drone' ? currentLevel + 1 : state.droneLevel,
    capacitorLevel:
      upgradeId === 'capacitor' ? currentLevel + 1 : state.capacitorLevel,
  };

  return {
    nextState,
    purchased: true,
    cost,
  };
}
