import {
  EARTH_TOTAL_DEPTH_METERS,
  GEOLOGICAL_LAYERS,
  UPGRADES,
  MAX_SYNC_RAW_POWER,
  UPGRADE_COST_GROWTH,
  FIXED_SCALE,
} from '../../../src/game/config';
import { getUpgradeCost } from '../../../src/game/economy/upgrades';
import { simulateRawPowerExcavation } from '../../../src/game/progression/layers';
import { calculateSyncBatchRawPower } from '../../../src/game/engine/simulation';

export const END = EARTH_TOTAL_DEPTH_METERS;
export const boundaries = GEOLOGICAL_LAYERS.map((x) => x.endDepthMeters);
export const layer = (d: number) => (d < boundaries[0] ? 0 : d < boundaries[1] ? 1 : 2);
export const ids = ['drill', 'drone', 'capacitor'] as const;
export const base = {
  growth: UPGRADE_COST_GROWTH,
  drill: 1,
  drone: 1,
  offline: 1,
  conversion: 1,
  resistance: GEOLOGICAL_LAYERS.map((x) => x.resistance),
};
export type Economy = typeof base;
export function checked(x: number) {
  if (x < 0 || !Number.isSafeInteger(Math.round(x * FIXED_SCALE)))
    throw Error('Negative or unsafe fixed-point quantity');
  return x;
}
export function prices(e: Economy) {
  return ids.map((id) =>
    Array.from({ length: UPGRADES[id].maxLevel }, (_, i) =>
      checked(
        e.growth === base.growth
          ? getUpgradeCost(id, i)!
          : Math.floor(UPGRADES[id].baseCost * e.growth ** i),
      ),
    ),
  );
}
// Alternatives price a whole meter in integer raw units so there is never free fractional depth.
export function geology(e: Economy) {
  const cost = e.resistance.map((x) => Math.max(1, Math.round(x / e.conversion)));
  const standard = cost.every((x, i) => x === base.resistance[i]);
  return {
    cost,
    batch: (power: number, d: number) =>
      standard
        ? calculateSyncBatchRawPower(power, d)
        : d >= END || power < cost[layer(d)]
          ? 0
          : Math.min(Math.floor(power), MAX_SYNC_RAW_POWER),
    dig: (d: number, power: number) => {
      if (standard) return simulateRawPowerExcavation(d, power);
      const start = d;
      let left = power;
      while (d < END) {
        const i = layer(d),
          step = Math.min(boundaries[i] - d, Math.floor(left / cost[i]));
        if (!step) break;
        d += step;
        left -= step * cost[i];
      }
      return {
        endingDepthMeters: d,
        acceptedDeltaMeters: d - start,
        acceptedRawPower: power - left,
        remainingRawPower: left,
      };
    },
  };
}
export type Credit = {
  life: number;
  at: number | null;
  manual: number;
  drone: number;
  born: number;
};
// SQL computes ln(1.15) as NUMERIC before casting. log1p preserves its
// double value. log(1.15) incorrectly advances levels at 14 and 49.
const inverse = (p: number, b: number) =>
  Math.min(100, Math.floor(Math.log(1 + (0.15 * p) / b) / Math.log1p(0.15)));
// record_dig_raw in 20261228140306_offline_allowance.sql, time in seconds
export function allowance(c: Credit, now: number) {
  if (c.at === null) return { manual: 4096, drone: Math.min(7200, Math.max(0, now - c.born - 30)) };
  const t = Math.max(0, Math.round((now - c.at) * 1e6) / 1e6),
    w = Math.min(300, t),
    L = c.life;
  let drone = 0,
    cap = 0;
  for (const price of [0, 250, 537, 867, 1247, 1684]) {
    if (L < price) break;
    cap += 7200;
    const rate = inverse(L - price, 49);
    drone = Math.max(drone, Math.min(cap * rate, c.drone + t * rate));
  }
  const b = 6 * (1 + inverse(L, 14));
  let p = L + 200 + 706 * w,
    r = 0;
  for (let i = 0; i < 3; i++) {
    r = 6 * (1 + inverse(p, 15));
    p = L + 200 + r * w;
  }
  r = Math.max(r, b);
  return { manual: Math.min(300 * (r + b), c.manual + r * w + b * Math.min(300, t - w)), drone };
}
export type Geo = ReturnType<typeof geology>;
// One monotonically increasing sequence per simulated UID. No retry queue or payload history.
export function settle(
  c: Credit & { seq: number },
  seq: number,
  t: number,
  d: number,
  request: number,
  g: Geo,
  fractionalDepth = false,
  bits = 20,
) {
  if (
    !Number.isSafeInteger(seq) ||
    seq !== c.seq + 1 ||
    !Number.isInteger(request) ||
    request < 1 ||
    request > MAX_SYNC_RAW_POWER ||
    !Number.isSafeInteger(fractionalDepth ? d * 2 ** bits : d) ||
    d < 0 ||
    d >= END ||
    !Number.isFinite(t) ||
    t < (c.at ?? c.born)
  )
    throw Error('Invalid or repeated settlement');
  const { manual, drone } = allowance(c, t);
  const permitted = Math.min(request, Math.floor(manual + drone));
  const outcome = g.dig(d, permitted);
  c.seq = seq;
  if (outcome.acceptedDeltaMeters) {
    const a = outcome.acceptedRawPower;
    c.manual = Math.max(0, manual - a);
    c.drone = Math.max(0, drone - Math.max(0, a - manual));
    c.life += a;
    c.at = t;
  }
  return { ...outcome, rejected: request - permitted };
}
