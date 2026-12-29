import { distribution, peak, type Session } from './service';
import { base, geology, settle } from './rules';
import { rng } from './engine';
type Ticket = { id: number; at: number; step: number; retry: number };
export function pressure(
  visits: Session[],
  seed: number,
  capacity: number,
  cold: number,
  mode: string,
) {
  const q: Ticket[] = [],
    times: number[] = [],
    lags: number[] = [],
    ok: number[] = [];
  const before = (a: Ticket, b: Ticket) => a.at < b.at || (a.at === b.at && a.id < b.id);
  function push(ticket: Ticket) {
    if (ticket.at > visits[ticket.id].exit) return;
    let i = q.length;
    while (i && before(ticket, q[(i - 1) >> 1])) {
      q[i] = q[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    q[i] = ticket;
  }
  function pop() {
    const item = q[0],
      last = q.pop()!;
    if (q.length) {
      let i = 0;
      while (2 * i + 1 < q.length) {
        let j = 2 * i + 1;
        if (j + 1 < q.length && before(q[j + 1], q[j])) j++;
        if (!before(q[j], last)) break;
        q[i] = q[j];
        i = j;
      }
      q[i] = last;
    }
    return item;
  }
  let next = cold,
    limited = 0,
    replayed = 0,
    lost = 0;
  const geo = geology({ ...base, resistance: [1, 1, 1] });
  const states = visits.map((v, id) => {
    const r = rng(seed ^ Math.imul(id + 1, 731));
    const auth = v.arrival + 500 + 8500 * r(),
      rtt = 150 + 2850 * r(),
      jitter = 2000 * r();
    if (v.packets.length)
      push({
        id,
        at: Math.max(auth, v.packets[0].due) + (mode === 'plain' ? 0 : jitter),
        step: 0,
        retry: 0,
      });
    return {
      r,
      rtt,
      first: null as number | null,
      deferred: 0,
      last: 0,
      unknown: 0,
      c: {
        life: 0,
        manual: 0,
        drone: 0,
        born: Math.floor(auth / 1000),
        at: null as number | null,
        seq: 0,
      },
    };
  });
  while (q.length) {
    const e = pop(),
      { id, at, step, retry } = e,
      v = visits[id],
      s = states[id],
      c = s.c;
    times.push(at);
    const begin = Math.max(at + 75, next);
    if (mode === 'pressure' && begin - at - 75 > 2000) {
      limited++;
      if (retry < 6)
        push({
          ...e,
          retry: retry + 1,
          at: at + s.rtt + 2000 + Math.min(30000, 2000 * 2 ** retry) * s.r(),
        });
      continue;
    }
    next = begin + 1000 / capacity;
    lags.push(begin - at - 75);
    ok.push(next);
    const ack = next + s.rtt - 75;
    if (c.seq === step + 1) {
      replayed++;
      s.unknown = 0;
    } else {
      const z = settle(c, step + 1, next / 1000, 0, v.packets[step].amount, geo);
      s.deferred += z.rejected;
      s.last = z.acceptedRawPower;
      if (step === 0 && id % 20 === 0) {
        lost++;
        s.unknown = s.last;
        push({ ...e, at: ack + 30000 * (0.9 + 0.2 * s.r()) });
        continue;
      }
    }
    if (ack < v.exit && s.last) s.first ??= ack - v.arrival;
    if (v.packets[step + 1])
      push({ id, step: step + 1, retry: 0, at: Math.max(v.packets[step + 1].due, ack) });
  }
  const generated = visits.reduce((n, x) => n + x.raw, 0),
    confirmed = states.reduce((n, x) => n + x.c.life, 0),
    deferred = states.reduce((n, x) => n + x.deferred, 0);
  const pending = visits.reduce((n, v, i) => {
    const rest = v.raw - states[i].c.life - states[i].deferred;
    if (rest < -0.00001) throw Error('overpaid');
    return n + rest;
  }, 0);
  if (Math.abs(generated - confirmed - deferred - pending) > 0.01) throw Error('balance');
  return {
    seed,
    capacity,
    cold,
    mode,
    n: visits.length,
    sent: times.length,
    peak: peak(times),
    throughput: peak(ok),
    limited,
    lost,
    replayed,
    unacknowledged: states.reduce((n, x) => n + x.unknown, 0),
    lag: distribution(lags),
    first: distribution(states.map((x) => x.first)),
    visible: states.filter((x) => x.first !== null).length,
    within: states.filter((x) => x.first !== null && x.first <= 15000).length,
    generated,
    confirmed,
    deferred,
    pending,
  };
}
