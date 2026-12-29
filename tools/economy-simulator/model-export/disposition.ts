// Pure reference state machine. Caller serializes the world and supplies DB time.
// No I/O. Test-sized counters represent the current, bounded generation only.
import { allowance, type Credit } from './rules';
import { center, dig, population, Q } from './numerical';
export const tiers = [
  [1, 1],
  [500, 2],
  [10000, 3],
  [250000, 5],
  [25000000, 10],
];
type Request = { id: string; owner: string; generation: number; amount: number };
type Receipt = Request & {
  applied: number;
  surplus: number;
  deferred: number;
  delta: bigint;
  tier: number;
};
export class Participation {
  visits = 0;
  last: number | null = null;
  tier = 0;
  lifetime = 0;
  positive(t: number, power: number) {
    if (!power) return 0;
    if (this.last === null || t - this.last >= 1800000) this.visits++;
    this.last = t;
    this.lifetime += power;
    const target = tiers[this.tier];
    return target && this.lifetime >= target[0] && this.visits >= target[1] ? ++this.tier : 0;
  }
}
export class Book {
  generation = 2;
  depth = 0n;
  peak = 1n;
  anchored = 0;
  clock = 0;
  receipts = new Map<string, Receipt>();
  miners = new Map<string, { credit: Credit; participation: Participation; score: number }>();
  settle(uid: string, x: Request, now: number) {
    if (
      !uid ||
      x.owner !== uid ||
      !x.id.trim() ||
      x.id.length > 128 ||
      !Number.isInteger(x.amount) ||
      x.amount < 1 ||
      x.amount > 1000000
    )
      throw Error('invalid');
    const old = this.receipts.get(x.id);
    if (old) {
      if (old.owner !== uid || old.amount !== x.amount || old.generation !== x.generation)
        throw Error('conflict');
      return old;
    }
    if (x.generation !== this.generation) throw Error('archive only');
    if (this.depth === center) throw Error('closed');
    const t = Math.max(this.clock, now);
    const miner = this.miners.get(uid) ?? {
      credit: { life: 0, manual: 0, drone: 0, at: null, born: 0 },
      score: 0,
      participation: new Participation(),
    };
    const c = miner.credit;
    const { manual, drone } = allowance(c, t / 1000);
    const allowed = Math.min(x.amount, Math.floor(manual + drone));
    let applied = 0,
      surplus = 0,
      tier = 0,
      delta = 0n;
    if (allowed) {
      const n =
        1 +
        [...this.miners].filter(
          ([key, m]) => key !== uid && m.credit.at !== null && m.credit.at * 1000 > t - 86400000,
        ).length;
      const scale = population(this.peak, BigInt(t - this.anchored), BigInt(n));
      const count = BigInt(Math.min(50000, n));
      if (scale === count * Q) {
        this.peak = count;
        this.anchored = t;
      }
      const [depth, gain, taken, rest] = dig(this.depth, BigInt(allowed), scale);
      this.clock = t;
      this.depth = depth;
      delta = gain;
      applied = Number(taken);
      surplus = Number(rest);
      c.manual = Math.max(0, manual - allowed);
      c.drone = Math.max(0, drone - Math.max(0, allowed - manual));
      c.at = t / 1000;
      c.life += allowed;
      miner.score += applied;
      tier = miner.participation.positive(t, allowed);
      this.miners.set(uid, miner);
    }
    const receipt = Object.freeze({
      ...x,
      applied,
      surplus,
      deferred: x.amount - allowed,
      delta,
      tier,
    });
    this.receipts.set(x.id, receipt);
    return receipt;
  }
}
// The outbox is a reservation inside pending. An ACK retires the original
// amount only while this exact durable reservation is still current.
export function acknowledge(pending: bigint, current: Request | null, r: Receipt) {
  if (
    !current ||
    current.id !== r.id ||
    current.generation !== r.generation ||
    current.owner !== r.owner ||
    current.amount !== r.amount ||
    ![r.applied, r.surplus, r.deferred].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    r.applied + r.surplus + r.deferred !== r.amount
  )
    throw Error('unmatched');
  const remaining = pending - BigInt(r.amount) * 1000000n;
  if (remaining < 0n) throw Error('underflow');
  return { pending: remaining, claim: r.deferred, current: null };
}
