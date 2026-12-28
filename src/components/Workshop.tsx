import { Icon } from './Icon';
import { UPGRADES, UPGRADE_ORDER } from '../game/config';
import { getDerivedStats, getEquipmentLevel, getUpgradeCost } from '../game/economy/upgrades';
import type { EquipmentLevels, UpgradeId } from '../game/types';

interface WorkshopProps {
  ore: number;
  levels: EquipmentLevels;
  disabled: boolean;
  onPurchase: (upgradeId: UpgradeId) => void;
}

function getEffectSummary(
  upgradeId: UpgradeId,
  levels: EquipmentLevels,
): { current: string; next: string | null } {
  const currentStats = getDerivedStats(levels);
  const currentLevel = getEquipmentLevel(levels, upgradeId);
  const maxLevel = UPGRADES[upgradeId].maxLevel;
  const isMax = currentLevel >= maxLevel;

  if (upgradeId === 'drill') {
    const nextStats = isMax ? null : getDerivedStats({ ...levels, drillLevel: currentLevel + 1 });
    return {
      current: `${currentStats.orePerTap} ore/tap, ${currentStats.digPowerPerTap} power/tap`,
      next: nextStats
        ? `${nextStats.orePerTap} ore/tap, ${nextStats.digPowerPerTap} power/tap`
        : null,
    };
  }

  if (upgradeId === 'drone') {
    const nextStats = isMax ? null : getDerivedStats({ ...levels, droneLevel: currentLevel + 1 });
    return {
      current: `${currentStats.orePerSecond} ore/s, ${currentStats.digPowerPerSecond} power/s`,
      next: nextStats
        ? `${nextStats.orePerSecond} ore/s, ${nextStats.digPowerPerSecond} power/s`
        : null,
    };
  }

  const nextStats = isMax ? null : getDerivedStats({ ...levels, capacitorLevel: currentLevel + 1 });
  return {
    current: `${currentStats.maxOfflineHours}h max offline`,
    next: nextStats ? `${nextStats.maxOfflineHours}h max offline` : null,
  };
}

export function Workshop({ ore, levels, disabled, onPurchase }: WorkshopProps) {
  return (
    <section className="border border-neutral-300 bg-white p-4 space-y-3">
      <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600 border-b border-neutral-200 pb-1.5">
        Workshop
      </h2>

      <div className="space-y-2.5">
        {UPGRADE_ORDER.map((upgradeId) => {
          const config = UPGRADES[upgradeId];
          const currentLevel = getEquipmentLevel(levels, upgradeId);
          const cost = getUpgradeCost(upgradeId, currentLevel);
          const isMax = cost === null;
          const canAfford = !isMax && ore >= cost;
          const effect = getEffectSummary(upgradeId, levels);

          return (
            <div
              key={upgradeId}
              className="border border-neutral-200 bg-neutral-50 p-3 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="equipment">
                  <Icon name={upgradeId === 'drill' ? 'dig' : upgradeId} />
                  {config.name}
                </div>
                <div className="text-xs text-neutral-600 tabular-nums">
                  Lv. {currentLevel} / {config.maxLevel}
                </div>
              </div>

              <div className="text-xs text-neutral-700 space-y-0.5">
                <div>Current: {effect.current}</div>
                {effect.next ? (
                  <div className="text-neutral-500">Next: {effect.next}</div>
                ) : (
                  <div className="font-semibold text-neutral-700">MAX LEVEL</div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="price">
                  {!isMax && <Icon name="ore" />}
                  {isMax ? 'MAX LEVEL' : `${cost.toLocaleString()} ore`}
                </div>
                <button
                  type="button"
                  onClick={() => onPurchase(upgradeId)}
                  disabled={disabled || isMax || !canAfford}
                  className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider bg-neutral-900 text-white touch-manipulation cursor-pointer hover:bg-neutral-700 active:bg-neutral-600 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed"
                >
                  {isMax ? 'MAX LEVEL' : 'Upgrade'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
