import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createActiveTabController, HANDOFF_SYNC_GRACE_MS } from '../src/services/ownership';
import { SAVE_STORAGE_KEY } from '../src/services/persistence';

if (!globalThis.navigator?.locks?.request || !globalThis.navigator.locks.query) {
  throw new Error(
    `Ownership tests need native Web Locks. Use Node 24.21+ (24.x) with navigator enabled. Detected ${process.version}.`,
  );
}

// Node 24 provides a real Web Lock queue. Deliver wakeups separately so the
// ordering, duplication and loss of notifications are under test control.
const data = new Map<string, string>();
const cleanup: (() => void)[] = [];
const saved = () => JSON.parse(data.get(SAVE_STORAGE_KEY)!);
const wake = () =>
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'deeper:handoff' }));
const drain = () => new Promise((resolve) => setImmediate(resolve));
beforeEach(() => {
  data.clear();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: storage }));
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.spyOn(Date, 'now').mockReturnValue(100000);
});
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) close();
  await drain();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function tab() {
  vi.resetModules();
  const { useGameStore: store } = await import('../src/stores/gameStore');
  const acquired = vi.fn();
  const status = vi.fn();
  const controller = createActiveTabController(store, status, acquired);
  cleanup.push(controller.cleanup);
  return {
    store,
    state: store.getState,
    claim: controller.claimLeadership,
    close: controller.cleanup,
    acquired,
    status,
  };
}
async function owner() {
  const t = await tab();
  t.claim();
  await drain();
  expect(t.state().isSecondaryTab).toBe(false);
  return t;
}

it('commits unsaved new-tab and explicit handoffs before resuming, ignoring delayed duplicates', async () => {
  const a = await owner();
  const b = await tab();
  b.claim();
  wake();
  await drain();
  for (let i = 0; i < 3; i++) b.state().dig();
  expect(saved()).toMatchObject({ ore: 0, pendingRawPower: 0 });
  a.claim();
  a.claim();
  expect(a.state().isSecondaryTab).toBe(true);
  wake();
  wake();
  await drain();
  expect(a.state()).toMatchObject({ ore: 3, pendingRawPower: 3, isSecondaryTab: false });
  expect(b.state().dig()).toBe(0);
  expect(b.state().saveGame()).toBe(false);
  a.state().dig();
  a.state().saveGame();
  wake();
  wake();
  await drain();
  expect(a.acquired).toHaveBeenCalledTimes(2);
  expect(a.state().isSecondaryTab).toBe(false);
  expect(saved()).toMatchObject({ ore: 4, pendingRawPower: 4 });
});

it('queues simultaneous tabs and transfers a failed upgrade and passive time exactly once', async () => {
  const a = await owner(),
    b = await tab(),
    c = await tab();
  a.store.setState({ ore: 100, pendingRawPower: 100 });
  const writes = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw Error('full');
  });
  expect(a.state().purchaseUpgrade('drone')).toBe(true);
  const spent = 100 - a.state().ore;
  a.state().tick(2, 102000);
  vi.mocked(Date.now).mockReturnValue(105000);
  b.claim();
  c.claim();
  b.claim();
  wake();
  wake();
  await drain();
  expect(a.state().saveError).toContain('full');
  expect(b.acquired).not.toHaveBeenCalled();
  expect(c.acquired).not.toHaveBeenCalled();
  writes.mockRestore();
  a.claim();
  await drain();
  expect([a, b, c].map((t) => t.state().isSecondaryTab)).toEqual([true, true, false]);
  expect(b.acquired).toHaveBeenCalledTimes(1);
  expect(c.acquired).toHaveBeenCalledTimes(1);
  expect(saved()).toMatchObject({
    droneLevel: 1,
    ore: 105 - spent,
    pendingRawPower: 105,
    lastAccountedAt: 105000,
  });
});

it('never overwrites progress after an unavailable storage read', async () => {
  const a = await owner(),
    b = await tab();
  a.state().dig();
  const reads = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
    throw Error('denied');
  });
  b.claim();
  wake();
  await drain();
  expect(b.state().saveError).toContain('denied');
  expect(b.state().saveGame()).toBe(false);
  reads.mockRestore();
  b.claim();
  await drain();
  expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
});

it.each([true, false])(
  'waits for an in-flight sync before transfer (response received: %s)',
  async (success) => {
    const a = await owner(),
      b = await tab();
    a.state().dig();
    const response = Promise.withResolvers<Response>();
    const sync = a.state().syncContributions(async () => ({ uid: 'miner', idToken: 'fixture' }), {
      generateId: () => 'transfer',
      fetchImpl: () => response.promise,
    });
    await drain();
    expect(saved().unresolvedSubmission.submissionId).toBe('transfer');
    a.state().dig();
    b.claim();
    wake();
    await drain();
    expect(a.state().dig()).toBe(0);
    expect(b.acquired).not.toHaveBeenCalled();
    if (success)
      response.resolve(
        Response.json({
          ok: true,
          submissionId: 'transfer',
          acceptedRawPower: 1,
          rejectedRawPower: 0,
          acceptedDeltaMeters: 1,
          world: { total_depth_meters: 1 },
        }),
      );
    else response.reject(Error('lost response'));
    await sync;
    await drain();
    const expected = {
      ore: 2,
      pendingRawPower: success ? 1 : 2,
      unresolvedSubmission: success
        ? null
        : expect.objectContaining({ submissionId: 'transfer', amount: 1 }),
    };
    expect(saved()).toMatchObject(expected);
    expect(b.state()).toMatchObject({ ...expected, isSecondaryTab: false });
  },
);

async function expireHandoff(incoming: Awaited<ReturnType<typeof tab>>) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    incoming.claim();
    wake();
    await drain();
    await vi.advanceTimersByTimeAsync(HANDOFF_SYNC_GRACE_MS - 1);
    expect(incoming.acquired).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await drain();
  } finally {
    vi.useRealTimers();
  }
}

const miner = { uid: 'miner', idToken: 'fixture' };

it.each([false, true])(
  'replays one stalled submission and ignores a late success (save blocked: %s)',
  async (blocked) => {
    const a = await owner(),
      b = await tab();
    a.state().dig();
    const late = Promise.withResolvers<Response>();
    const receipt = {
      ok: true,
      submissionId: 'stalled',
      acceptedRawPower: 1,
      acceptedDeltaMeters: 1,
      world: { total_depth_meters: 1 },
    };
    const requests: unknown[] = [];
    let signal: AbortSignal | null | undefined;
    const fetchImpl: typeof fetch = async (_, init) => {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) {
        signal = init?.signal;
        return late.promise; // Server committed but the transport ignores abort.
      }
      return Response.json({ ...receipt, alreadyApplied: true });
    };
    const sync = a.state().syncContributions(async () => miner, {
      generateId: () => 'stalled',
      fetchImpl,
    });
    await drain();
    const submission = saved().unresolvedSubmission;
    expect(submission).toMatchObject({ submissionId: 'stalled', amount: 1 });
    a.state().dig();
    const pending = { ore: 2, pendingRawPower: 2, unresolvedSubmission: submission };
    const writes = vi.spyOn(localStorage, 'setItem');
    if (blocked)
      writes.mockImplementation(() => {
        throw Error('quota');
      });
    await expireHandoff(b);
    await sync;
    expect(signal?.aborted).toBe(true);
    expect(a.state()).toMatchObject({ ...pending, isSecondaryTab: true, isSyncing: false });
    if (blocked) {
      expect(a.state().saveError).toContain('quota');
      expect(b.acquired).not.toHaveBeenCalled();
      expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
      writes.mockRestore();
      a.claim();
      await drain();
    }
    expect(saved()).toMatchObject(pending);
    expect(b.state()).toMatchObject({ ...pending, isSecondaryTab: false });
    b.state().dig();
    await b.state().syncContributions(async () => miner, { maxBatches: 1, fetchImpl });
    const body = { submissionId: 'stalled', rawPower: 1 };
    expect(requests).toEqual([body, body]);
    const committed = saved();
    expect(committed).toMatchObject({
      ore: 3,
      pendingRawPower: 2,
      unresolvedSubmission: null,
      totalContributedMeters: 1,
    });
    late.resolve(Response.json(receipt));
    await drain();
    expect(saved()).toEqual(committed);
    expect(a.state()).toMatchObject(pending);
  },
);

it.each([false, true])('bounds stalled authentication (401 refresh: %s)', async (refresh) => {
  const a = await owner(),
    b = await tab();
  a.state().dig();
  const token = Promise.withResolvers<typeof miner>();
  const auth = vi.fn(async (force = false) => (force === refresh ? token.promise : miner));
  const fetchImpl = vi.fn(async () => Response.json({}, { status: 401 }));
  const sync = a.state().syncContributions(auth, { fetchImpl, generateId: () => 'refresh' });
  await drain();
  expect(auth.mock.calls.map(([force]) => force)).toEqual(refresh ? [false, true] : [false]);
  await expireHandoff(b);
  await sync;
  const pending = {
    ore: 1,
    pendingRawPower: 1,
    unresolvedSubmission: refresh ? expect.objectContaining({ submissionId: 'refresh' }) : null,
  };
  expect(b.state()).toMatchObject({ ...pending, isSecondaryTab: false });
  token.resolve(miner);
  await drain();
  expect(fetchImpl).toHaveBeenCalledTimes(refresh ? 1 : 0);
  expect(saved()).toMatchObject(pending);
});

const oldKey = 'deeper:active_tab';
const deliver = (key: string) =>
  window.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: data.get(key) }));

// 595601c keeps its key even on close. Neither a stale key nor a missing
// response authorizes a silent read. An explicit confirmation clears it once.
it('allows recovery from a stale legacy marker and rechecks competing claims', async () => {
  data.set(oldKey, 'closed-tab');
  const a = await tab();
  a.claim();
  await drain();
  expect(a.status).toHaveBeenLastCalledWith('legacy');
  expect(data.has(SAVE_STORAGE_KEY)).toBe(false);
  data.set(oldKey, 'new-claim');
  a.claim();
  expect(a.acquired).not.toHaveBeenCalled();
  a.claim();
  expect(a.state().isSecondaryTab).toBe(false);
  expect(data.has(oldKey)).toBe(false);
  const b = await tab();
  b.claim();
  wake();
  await drain();
  expect(b.state().isSecondaryTab).toBe(false);
});

it('keeps an updated owner paused on a late foreign save until progress is explicitly chosen', async () => {
  const a = await owner();
  a.state().dig();
  const previous = saved();
  data.set(SAVE_STORAGE_KEY, JSON.stringify({ ...previous, ore: 17, pendingRawPower: 17 }));
  deliver(SAVE_STORAGE_KEY);
  expect(a.status).toHaveBeenLastCalledWith('conflict');
  expect(a.state().dig()).toBe(0);
  expect(a.state().saveGame()).toBe(false);
  expect(saved().ore).toBe(17);
  a.claim();
  expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
  expect(a.state().isSecondaryTab).toBe(false);
});

it('waits for storage propagation when the incoming renderer sees the grant first', async () => {
  const a = await owner(),
    b = await tab();
  const stale = data.get(SAVE_STORAGE_KEY)!;
  a.state().dig();
  // Simulate the incoming renderer still seeing its old localStorage snapshot.
  const reads = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
    if (key === 'deeper:commit') return null;
    return key === SAVE_STORAGE_KEY ? stale : (data.get(key) ?? null);
  });
  b.claim();
  wake();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(b.state().dig()).toBe(0);
  expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
  reads.mockRestore();
  deliver('deeper:commit');
  await drain();
  expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
});

it('never reuses a commit number interrupted by a legacy reclaim', async () => {
  const a = await owner(),
    b = await tab();
  a.state().dig();
  const markers: string[] = [];
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    data.set(key, value);
    if (key !== 'deeper:commit') return;
    markers.push(value);
    if (markers.length === 1) {
      data.set(oldKey, 'legacy-reclaim');
      deliver(oldKey);
    }
  });
  b.claim();
  wake();
  await drain();
  expect(a.status).toHaveBeenLastCalledWith('conflict');
  expect(b.acquired).not.toHaveBeenCalled();
  a.claim();
  await drain();
  expect(Number(markers[1])).toBeGreaterThan(Number(markers[0]));
  expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
});

it('retires a stalled owner that unmounts during a legacy dispute', async () => {
  const a = await owner(),
    b = await tab();
  a.state().dig();
  const late = Promise.withResolvers<Response>();
  const sync = a.state().syncContributions(async () => miner, {
    generateId: () => 'unmount',
    fetchImpl: () => late.promise,
  });
  await drain();
  data.set(oldKey, 'returning');
  deliver(oldKey);
  a.close();
  b.claim();
  await sync;
  await drain();
  expect(b.status).toHaveBeenLastCalledWith('legacy');
  b.claim();
  late.reject(new Error('disconnected'));
  await drain();
  expect(b.state().isSecondaryTab).toBe(false);
  expect(saved()).toMatchObject({
    ore: 1,
    pendingRawPower: 1,
    unresolvedSubmission: { submissionId: 'unmount' },
  });
});
