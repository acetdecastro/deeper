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

export interface RawPowerExcavationResult {
  acceptedRawPower: number;
  acceptedDeltaMeters: number;
  remainingRawPower: number;
  endingDepthMeters: number;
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

export type PendingSubmissionKind = 'rawPower' | 'legacyDeltaMeters';

export interface PendingSubmission {
  submissionId: string;
  kind: PendingSubmissionKind;
  amount: number;
  playerUid: string;
  createdAt: number;
}

export interface PlayerProgressState {
  ore: number;
  pendingRawPower: number;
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
  rawPowerEarned: number;
  estimatedMeters: number;
  capped: boolean;
}

export interface OfflineSummary {
  timeAwaySeconds: number;
  effectiveDurationSeconds: number;
  oreEarned: number;
  rawPowerEarned: number;
  estimatedMeters: number;
  capReached: boolean;
  maxOfflineHours: number;
}
