import { PanelToggle } from './PanelToggle';
import { Icon } from './Icon';
import { UPGRADES, UPGRADE_ORDER } from '../game/config';
import { getDerivedStats, getEquipmentLevel, getUpgradeCost } from '../game/economy/upgrades';
import type { EquipmentLevels, UpgradeId } from '../game/types';

interface WorkshopProps {
  ore: number;
  levels: EquipmentLevels;
  disabled: boolean;
  onExpand: () => void;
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

export function Workshop({ ore, levels, disabled, onPurchase, onExpand }: WorkshopProps) {
  return (
    <section className="equipment-list">
      <h2 className="panel-title">
        <Icon name="workshop" /> Workshop <PanelToggle label="Workshop" onExpand={onExpand} />
      </h2>

      <div className="rows">
        {UPGRADE_ORDER.map((upgradeId) => {
          const config = UPGRADES[upgradeId];
          const currentLevel = getEquipmentLevel(levels, upgradeId);
          const cost = getUpgradeCost(upgradeId, currentLevel);
          const isMax = cost === null;
          const canAfford = !isMax && ore >= cost;
          const effect = getEffectSummary(upgradeId, levels);

          return (
            <div key={upgradeId} className="upgrade-row card">
              <div>
                <div className="equipment">
                  <picture>
                    <source
                      media="(orientation:portrait) and (min-height:780px) and (max-width:1179px)"
                      srcSet={`/assets/deeper/ui/deeper-ui-${upgradeId === 'drill' ? 'drill-upgrade' : upgradeId}-48-v02.png`}
                      width="48"
                      height="48"
                    />
                    <Icon name={upgradeId === 'drill' ? 'drill-upgrade' : upgradeId} size={32} />
                  </picture>
                  {config.name}
                </div>
                <div
                  className="text-xs text-neutral-600"
                  title={`Maximum level: ${config.maxLevel}`}
                >
                  Lv. {currentLevel} · {effect.current}
                </div>
                {effect.next && <div className="next">Next: {effect.next}</div>}
              </div>
              <button
                type="button"
                onClick={() => onPurchase(upgradeId)}
                disabled={disabled || isMax || !canAfford}
                aria-label={
                  isMax
                    ? config.name + ' max level'
                    : 'Upgrade ' + config.name + ' for ' + cost.toLocaleString() + ' ore'
                }
                className={isMax ? 'price steel maximum' : 'price gold'}
              >
                {!isMax && <Icon name="ore" size={16} />}
                {isMax ? 'MAX LEVEL' : cost.toLocaleString()}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
