import { simulate, type StudyHooks } from './engine';
import { END, geology } from './rules';
import { Quote, scenario, windowMs, attendance, type Case, applyTicks, cfg, H, U } from './launch';
import { MAX_SYNC_RAW_POWER, roundFixed } from '../../../src/game/config';
import { calculateOfflineEarnings } from '../../../src/game/engine/simulation';
export type Save = {
  levels: number[];
  bank: number;
  life: number;
  visits: number;
  pending: number;
  idle: number;
  meters: number;
  awards: number;
};
const zero = (): Save => ({
  levels: [0, 0, 0],
  bank: 0,
  life: 0,
  visits: 0,
  pending: 0,
  idle: 0,
  meters: 0,
  awards: 0,
});
const effort = [1, 500, 10000, 250000, 25000000],
  positive = [1, 2, 3, 5, 10],
  meter = [1, 5, 10, 25, 100];
const tiers = (list: number[], value: number) => list.filter((v) => value >= v).length;
export type Receipt = {
  id: number;
  t: number;
  raw: number;
  price: number;
  meters: number;
  offline: number;
};
export function journey(a: Case, policy = 'fresh', generation = 1, old: Save[] = [], roll = false) {
  const s = scenario(a),
    geo = geology(s.economy),
    book = new Quote('C2');
  const state = Array.from({ length: a.size }, (_, id) => {
    const prior = old[id] ?? zero();
    return {
      prior,
      ore: 0,
      carry: 0,
      visits: 0,
      positive: 0,
      lastVisit: 0,
      awards: prior.awards,
      first: false,
      auto: 0,
      raw: 0,
      previousOffline: 0,
      firstBadge: -1,
      firstFixed: 0,
    };
  });
  const receipts: Receipt[] = [];
  let uid = -1,
    time = 0;
  geo.cost.fill(1);
  geo.batch = (p, d) => (d >= END ? 0 : Math.min(MAX_SYNC_RAW_POWER, Math.floor(p)));
  geo.dig = (d, power) => applyTicks(d, power, power ? book.post(time, uid, d) : 1, book.scale);
  const hooks: StudyHooks = {
    geo,
    step: 3600,
    firstDelay: 5000,
    bits: cfg.c2.bits,
    fractional: true,
    openingOre: (p) => state[p.id].ore,
    openingPending: (p) => state[p.id].carry,
    schedule: (d) => attendance(a, d),
    arrivalWindow: (d, id) => windowMs(a, d, id),
    init(p) {
      const x = state[p.id],
        save = x.prior;
      if (!old[p.id]) return;
      p.prior = p.credit.life = save.life;
      if (save.life) p.credit.at = -43200;
      if (policy === 'all') p.levels = [...save.levels];
      if (policy === 'bounded') p.levels = save.levels.map((l, i) => Math.min(l, [5, 5, 1][i]));
      p.ore = x.ore = (policy === 'all' ? save.bank : 0) + (roll ? save.idle : 0);
      p.pending = x.carry = roll ? roundFixed(save.pending + save.idle) : 0;
    },
    tick(t) {
      time = t;
    },
    pending(p) {
      uid = p.id;
    },
    visit(p) {
      state[p.id].visits++;
    },
    buy() {},
    exit() {},
    receipt(p, t, raw, m) {
      if (!m) return;
      const x = state[p.id];
      if (x.lastVisit !== x.visits) {
        x.positive++;
        x.lastVisit = x.visits;
      }
      if (!x.raw) x.firstFixed = tiers(meter, m);
      if (x.visits === 1) x.first = true;
      x.raw += raw;
      if (
        x.awards < 5 &&
        p.credit.life >= effort[x.awards] &&
        x.prior.visits + x.positive >= positive[x.awards]
      ) {
        if (!x.awards) x.firstBadge = t - p.first;
        x.awards++;
      }
      receipts.push({
        id: p.id,
        t,
        raw,
        meters: m,
        price: book.price,
        offline: p.offline - x.previousOffline,
      });
      x.previousOffline = p.offline;
    },
  };
  const result = simulate(s, false, hooks);
  const saves = state.map((x) => x.prior);
  const people = result.players.map((p) => {
    const x = state[p.id];
    // Close the old cursor at the generation transition. No active production in intermission.
    const idle = roundFixed(
      calculateOfflineEarnings(
        p.last,
        result.t + 12 * H,
        p.levels[1],
        p.levels[1],
        (p.levels[2] + 1) * 3600,
      ).rawPowerEarned *
        0.5 *
        0.4,
    );
    const next = {
      levels: p.levels,
      life: p.credit.life,
      bank: p.ore,
      visits: x.prior.visits + x.positive,
      pending: p.pending,
      idle,
      awards: x.awards,
      meters: x.prior.meters + p.meters,
    };
    saves[p.id] = next;
    if (x.raw !== p.credit.life - p.prior || next.awards < x.prior.awards)
      throw Error('Account mismatch');
    return {
      id: p.id,
      profile: p.key,
      arrival: p.first,
      entry: p.entry,
      firstBadge: x.firstBadge,
      firstFixed: x.firstFixed,
      firstMeter: p.firstMeter,
      visits: x.positive,
      manual: p.manual,
      auto: p.passive,
      offline: p.offline,
      raw: x.raw,
      rejected: p.rejected,
      meters: p.meters,
      carry: x.carry,
      meter: tiers(meter, next.meters),
      effort: tiers(effort, next.life),
      hybrid: x.awards,
      newBadges: x.awards - x.prior.awards,
      pending: p.pending,
      idle,
      bank: p.ore,
      levels: p.levels,
    };
  });
  const sum = (f: (x: (typeof people)[number]) => number) => people.reduce((n, x) => n + f(x), 0);
  const summary = {
    ...a,
    policy,
    generation,
    roll,
    finish: result.depth === END ? result.t : null,
    crust: result.hits[3],
    core: result.hits[7],
    depth: result.depth,
    n: people.length,
    raw: sum((x) => x.raw),
    generated: sum((x) => x.manual + x.auto),
    offline: sum((x) => x.offline),
    bank: sum((x) => x.bank),
    pending: sum((x) => x.pending),
    rejected: sum((x) => x.rejected),
    carry: sum((x) => x.carry),
    idle: sum((x) => x.idle),
    newBadges: sum((x) => x.newBadges),
    tierV: sum((x) => +(x.hybrid === 5)),
  };
  return { receipts, saves, people, summary };
}
// Historic, price-taking comparison. Move only one packet at a time, holding
// the population and other work fixed. Compare the same accepted raw units.
export function timing(receipts: Receipt[], end: number) {
  // Alternative posted schedules on the same observed tape.
  const queue: number[] = [],
    rolling: number[] = [],
    peak: number[] = [];
  let head = 0;
  receipts.forEach((x, i) => {
    while (head < queue.length && receipts[queue[head]].t <= x.t - 24 * H) head++;
    while (queue.length > head && receipts[queue.at(-1)!].price <= x.price) queue.pop();
    queue.push(i);
    rolling.push(receipts[queue[head]].price);
    peak.push(Math.max(x.price, peak[i - 1] ?? 1));
  });
  return [1, 6, 12, 24].map((hours) => {
    let index = 0,
      rollNow = 0,
      rollLater = 0,
      peakNow = 0,
      peakLater = 0,
      rollBetter = 0;
    let j = 0,
      raw = 0,
      base = 0,
      held = 0,
      better = 0,
      n = 0,
      off = 0,
      offNow = 0,
      offHeld = 0,
      worst = 0;
    const excluded = receipts.filter((x) => x.t + hours * H >= end).length;
    const ticks = (p: number) => Math.round(U / p);
    for (const x of receipts) {
      if (x.t + hours * H >= end) break;
      while (j + 1 < receipts.length && receipts[j + 1].t <= x.t + hours * H) j++;
      const now = ticks(x.price) * x.raw,
        later = ticks(receipts[j].price) * x.raw;
      if (x.offline) {
        off++;
        offNow += now;
        offHeld += later;
      }
      rollNow += ticks(rolling[index]) * x.raw;
      rollLater += ticks(rolling[j]) * x.raw;
      if (rolling[j] < rolling[index]) rollBetter++;
      peakNow += ticks(peak[index]) * x.raw;
      peakLater += ticks(peak[j]) * x.raw;
      index++;
      raw += x.raw;
      n++;
      base += now;
      held += later;
      if (later > now) better++;
      worst = Math.max(worst, later / now);
    }
    return {
      rollingRatio: rollNow ? rollLater / rollNow : null,
      rollingImproved: rollBetter,
      peakRatio: peakNow ? peakLater / peakNow : null,
      peakYield: base ? peakNow / base : null,
      hours,
      n,
      excluded,
      raw,
      improved: better,
      ratio: base ? held / base : null,
      maxRatio: worst || null,
      returns: off,
      returnRatio: offNow ? offHeld / offNow : null,
    };
  });
}
