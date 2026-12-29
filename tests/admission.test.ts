import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Admission, readPlaytestConfig } from '../src/services/admission';

const ack = () => Response.json({ ok: true, leaseMs: 90000 });
const error = (code: string, status: number) => Response.json({ code }, { status });
const requests = vi.fn<typeof fetch>();
const save = vi.fn();
const miner = { uid: 'owner', current: () => true, token: async () => 'demo', save };
const visibility = Object.assign(new EventTarget(), { hidden: false });
const browser = new EventTarget();
const storage = new Map<string, string>();
const actions = () =>
  requests.mock.calls
    .filter(([url]) => url === '/api/playtest')
    .map(([, opts]) => JSON.parse(opts!.body as string));
let stop: (() => void) | undefined;
let lease: Admission;

beforeEach(() => {
  vi.useFakeTimers();
  storage.clear();
  visibility.hidden = false;
  vi.stubGlobal(
    'fetch',
    requests.mockReset().mockImplementation(async () => ack()),
  );
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', visibility);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  save.mockClear();
  lease = new Admission(true);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  stop = lease.open(miner);
  expect(lease.canPlay(miner.uid)).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
}

it('does no work or header changes when disabled', async () => {
  const off = new Admission(false);
  off.open(miner);
  expect(off.canPlay(null)).toBe(true);
  expect(requests).not.toHaveBeenCalled();
  const opts = { method: 'POST' };
  await off.write(fetch, '/api/dig', opts);
  expect(requests).toHaveBeenCalledExactlyOnceWith('/api/dig', opts);
});

it('renews the same session and limits mutations to a live owner', async () => {
  await open();
  expect(lease.canPlay('other')).toBe(false);
  expect(lease.canPlay('owner')).toBe(true);
  const id = actions()[0].sessionId;
  await lease.write(fetch, '/api/dig', {
    method: 'POST',
    headers: { Authorization: 'Bearer demo' },
  });
  const headers = new Headers(requests.mock.calls.at(-1)![1]?.headers);
  expect(headers.get('X-Deeper-Session')).toBe(id);
  expect(headers.get('Authorization')).toBe('Bearer demo');
  await vi.advanceTimersByTimeAsync(60000);
  expect(actions()).toEqual(
    ['acquire', 'renew', 'renew'].map((action) => ({ action, sessionId: id })),
  );
  browser.dispatchEvent(new Event('pagehide'));
  expect(lease.canPlay('owner')).toBe(false);
  expect(actions().at(-1)).toEqual({ action: 'release', sessionId: id });
  expect(requests.mock.calls.at(-1)![1]?.keepalive).toBe(true);
  await vi.advanceTimersByTimeAsync(100000);
  expect(actions()).toHaveLength(4);
});

it('rotates on takeover, fences late mutation failures and preserves the current session', async () => {
  await open();
  const first = actions()[0].sessionId;
  const pending = Promise.withResolvers<Response>();
  requests.mockReturnValueOnce(pending.promise);
  const sent = lease.write(fetch, '/api/dig', {});
  stop?.();
  await open();
  expect(actions().at(-1).previousSessionId).toBe(first);
  expect(actions().at(-1).sessionId).not.toBe(first);
  pending.resolve(error('LEASE_REQUIRED', 403));
  await sent;
  expect(lease.canPlay('owner')).toBe(true);
  expect(save).not.toHaveBeenCalled();
});

it.each([
  [429, 'MINE_FULL', 'full'],
  [503, 'ADMISSION_UNAVAILABLE', 'unavailable'],
  [401, 'UNAUTHORIZED', 'auth'],
  [409, 'SESSION_ACTIVE', 'busy'],
  [429, 'RATE_LIMITED', 'unavailable'],
  [200, 'other', 'unavailable'],
] as const)(
  'separates %i %s from other denials and waits for explicit retry',
  async (status, code, state) => {
    requests.mockResolvedValueOnce(error(code, status));
    await open();
    expect(lease.snapshot()).toBe(state);
    await vi.advanceTimersByTimeAsync(300000);
    await expect(lease.write(fetch, '/api/dig', {})).rejects.toThrow();
    expect(requests).toHaveBeenCalledTimes(1);
    lease.retry();
    lease.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(lease.canPlay('owner')).toBe(true);
    expect(actions()[0].sessionId).toBe(actions()[1].sessionId);
    expect(requests).toHaveBeenCalledTimes(2);
  },
);

it('expires hidden disconnected play and saves once, then reconnects without a new identity', async () => {
  await open();
  visibility.hidden = true;
  vi.stubGlobal('navigator', { onLine: false });
  await vi.advanceTimersByTimeAsync(89999);
  expect(lease.canPlay('owner')).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(lease.snapshot()).toBe('offline');
  expect(lease.canPlay('owner')).toBe(false);
  expect(save).toHaveBeenCalledOnce();
  visibility.hidden = false;
  vi.stubGlobal('navigator', { onLine: true });
  browser.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(0);
  expect(lease.canPlay('owner')).toBe(true);
  expect(actions().map((a) => a.action)).toEqual(['acquire', 'acquire']);
});

it('uses a wall deadline even before suspended browser timers run', async () => {
  await open();
  vi.setSystemTime(Date.now() + 90001);
  expect(lease.canPlay('owner')).toBe(false);
  visibility.dispatchEvent(new Event('visibilitychange'));
  expect(lease.snapshot()).toBe('expired');
});

it('rejects a heartbeat after loss, checkpoints, and does not automatically fight a replacement', async () => {
  await open();
  requests.mockResolvedValueOnce(error('LEASE_LOST', 409));
  await vi.advanceTimersByTimeAsync(120000);
  expect(lease.snapshot()).toBe('expired');
  expect(actions().length).toBe(2);
  expect(save).toHaveBeenCalledOnce();
});

it('bounds hung admission and ignores a late success', async () => {
  const pending = Promise.withResolvers<Response>();
  requests.mockReturnValueOnce(pending.promise);
  await open();
  await vi.advanceTimersByTimeAsync(10001);
  expect(lease.snapshot()).toBe('unavailable');
  pending.resolve(ack());
  await vi.advanceTimersByTimeAsync(0);
  expect(lease.canPlay('owner')).toBe(false);
});

it('rechecks identity after token acquisition and before accepting a lease', async () => {
  let live = true;
  const pending = Promise.withResolvers<Response>();
  requests.mockReturnValueOnce(pending.promise);
  stop = lease.open({ ...miner, current: () => live });
  await vi.advanceTimersByTimeAsync(0);
  live = false;
  pending.resolve(ack());
  await vi.advanceTimersByTimeAsync(0);
  expect(lease.canPlay('owner')).toBe(false);
  expect(storage.size).toBe(0);
});

it('does not enable play from a stale or invalid configuration', async () => {
  for (const settings of [
    { enabled: false, maxPlayers: 100 },
    { enabled: true, maxPlayers: 101 },
    { enabled: true, maxPlayers: 0 },
  ]) {
    requests.mockResolvedValueOnce(Response.json(settings));
    await expect(readPlaytestConfig()).rejects.toThrow();
  }
});

it('ignores a delayed denial from before a successful re-entry in the same document', async () => {
  await open();
  const pending = Promise.withResolvers<Response>();
  requests.mockReturnValueOnce(pending.promise);
  const sent = lease.write(fetch, '/api/dig', {});
  requests.mockResolvedValueOnce(error('ADMISSION_UNAVAILABLE', 503));
  await vi.advanceTimersByTimeAsync(30000);
  expect(lease.snapshot()).toBe('unavailable');
  lease.retry();
  await vi.advanceTimersByTimeAsync(0);
  pending.resolve(error('LEASE_REQUIRED', 403));
  await sent;
  expect(lease.canPlay('owner')).toBe(true);
  expect(save).toHaveBeenCalledOnce();
});

it('does not release a nonexistent lease after a capacity denial', async () => {
  requests.mockResolvedValueOnce(error('MINE_FULL', 429));
  await open();
  expect(lease.snapshot()).toBe('full');
  browser.dispatchEvent(new Event('pagehide'));
  expect(actions().map((a) => a.action)).toEqual(['acquire']);
});
