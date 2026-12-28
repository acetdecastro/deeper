export type LayerId = 'crust' | 'mantle' | 'core';

export interface GeologicalLayerConfig {
  readonly id: LayerId;
  readonly name: string;
  readonly startDepthMeters: number;
  readonly endDepthMeters: number;
  readonly resistance: number;
}

export interface LayerStatus {
  id: LayerId;
  name: string;
  resistance: number;
  startDepthMeters: number;
  endDepthMeters: number;
  clampedDepthMeters: number;
  progressPercent: number;
  remainingMeters: number;
  isComplete: boolean;
}

export type UpgradeId = 'drill' | 'drone' | 'capacitor';

export interface UpgradeConfig {
  readonly id: UpgradeId;
  readonly name: string;
  readonly description: string;
  readonly baseCost: number;
  readonly maxLevel: number;
}

export interface EquipmentLevels {
  drillLevel: number;
  droneLevel: number;
  capacitorLevel: number;
}

export interface DerivedPlayerStats {
  orePerTap: number;
  digPowerPerTap: number;
  orePerSecond: number;
  digPowerPerSecond: number;
  maxOfflineHours: number;
  maxOfflineSeconds: number;
}

export interface PendingSubmission {
  submissionId: string;
  deltaMeters: number;
  createdAt: number;
}

export interface PlayerProgressState {
  ore: number;
  pendingMeters: number;
  totalContributedMeters: number;
  confirmedGlobalDepthMeters: number;
  drillLevel: number;
  droneLevel: number;
  capacitorLevel: number;
  lastAccountedAt: number;
  unresolvedSubmission: PendingSubmission | null;
  playerUid: string | null;
}

export interface OfflineEarningsResult {
  elapsedSeconds: number;
  effectiveSeconds: number;
  oreEarned: number;
  metersDug: number;
  capped: boolean;
}

export interface OfflineSummary {
  timeAwaySeconds: number;
  effectiveDurationSeconds: number;
  oreEarned: number;
  metersDug: number;
  capReached: boolean;
  maxOfflineHours: number;
}
