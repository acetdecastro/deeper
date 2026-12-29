import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createActiveTabController, HANDOFF_SYNC_GRACE_MS } from '../src/services/ownership';
import type { Revision } from '../src/services/commitLedger';
import { SAVE_STORAGE_KEY } from '../src/services/persistence';

// Node has native Web Locks but no IndexedDB. Keep the committed revision
// independent of both the storage snapshot and the lifetime of a tab.
const ledger = vi.hoisted(() => ({
  writer: 0,
  minimum: null as Revision | null,
  fail: false,
  barrier: null as Promise<void> | null,
  parked: new Map<string, string>(),
  archiveFailure: false,
  restoreBarrier: null as Promise<void> | null,
}));
vi.mock('../src/services/commitLedger', async (original) => ({
  ...(await original<typeof import('../src/services/commitLedger')>()),
  openCommitLedger: async () => ({
    writer: ++ledger.writer,
    minimum: ledger.minimum,
    async miner(uid: string, bytes?: string) {
      if (bytes !== undefined) {
        if (ledger.archiveFailure) throw Error('quota');
        ledger.parked.set(uid, bytes);
      } else if (ledger.restoreBarrier) await ledger.restoreBarrier;
      return ledger.parked.get(uid);
    },
    async advance(revision: Revision) {
      if (ledger.barrier) await ledger.barrier;
      if (ledger.fail) throw Error('aborted');
      ledger.minimum = revision;
    },
    close() {},
  }),
}));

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
  ledger.parked.clear();
  Object.assign(ledger, {
    writer: 0,
    minimum: null,
    fail: false,
    barrier: null,
    archiveFailure: false,
    restoreBarrier: null,
  });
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
type Session = Parameters<typeof createActiveTabController>[3];
async function tab(session?: Session) {
  vi.resetModules();
  const { useGameStore: store } = await import('../src/stores/gameStore');
  const acquired = vi.fn();
  const status = vi.fn();
  const controller = createActiveTabController(store, status, acquired, session);
  cleanup.push(controller.cleanup);
  return {
    store,
    state: store.getState,
    claim: controller.claimLeadership,
    close: controller.cleanup,
    acquired,
    status,
    controller,
  };
}
async function owner(session?: Session) {
  const t = await tab(session);
  t.claim();
  await drain();
  expect(t.state().isSecondaryTab).toBe(false);
  return t;
}

it('commits unsaved new-tab and explicit handoffs before resuming, ignoring delayed duplicates', async () => {
  const a = await owner();
  const originalGrant = a.controller.captureGrant();
  expect(originalGrant()).toBe(true);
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
  expect(originalGrant()).toBe(false);
  expect(a.controller.captureGrant()()).toBe(true);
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

it('preserves a committed save when the owner exits before the incoming lock query', async () => {
  const a = await owner(),
    b = await tab();
  const stale = data.get(SAVE_STORAGE_KEY)!;
  for (let i = 0; i < 3; i++) a.state().dig();
  const reads = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
    if (key === 'deeper:commit') return null;
    return key === SAVE_STORAGE_KEY ? stale : (data.get(key) ?? null);
  });
  const query = navigator.locks.query.bind(navigator.locks);
  let closed = false;
  vi.spyOn(navigator.locks, 'query').mockImplementation(async () => {
    if (data.has('deeper:commit') && !closed) {
      closed = true;
      expect(saved()).toMatchObject({ ore: 3, pendingRawPower: 3 });
      a.close();
      await drain();
      const snapshot = await query();
      expect(snapshot.held?.some((l) => l.name?.startsWith('deeper:commit:'))).toBe(false);
      return snapshot;
    }
    return query();
  });
  b.claim();
  wake();
  await drain();
  await drain();
  expect(closed).toBe(true);
  expect(b.acquired).not.toHaveBeenCalled();
  expect(b.state().hydrated).toBe(false);
  expect(b.state().saveGame()).toBe(false);
  expect(reads).toHaveBeenCalledWith(SAVE_STORAGE_KEY);
  expect(saved()).toMatchObject({ ore: 3, pendingRawPower: 3 });
  reads.mockRestore();
  deliver('deeper:commit');
  await drain();
  expect(b.state()).toMatchObject({ isSecondaryTab: false, ore: 3, pendingRawPower: 3 });
});

it('initializes a fresh partition without a previous owner or receipt', async () => {
  const a = await owner();
  expect(a.acquired).toHaveBeenCalledTimes(1);
  expect(saved()).toMatchObject({
    ore: 0,
    pendingRawPower: 0,
    lastAccountedAt: 100000,
    unresolvedSubmission: null,
  });
  expect(ledger.minimum).toEqual(saved().revision);
  expect(data.has('deeper:commit')).toBe(false);
});

it('checks the actual hydration bytes even when a new marker and an earlier read are current', async () => {
  const a = await owner(),
    b = await tab();
  const stale = data.get(SAVE_STORAGE_KEY)!;
  a.state().dig();
  let reads = 0;
  const storage = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
    if (key === SAVE_STORAGE_KEY && ++reads === 2) return stale;
    return data.get(key) ?? null;
  });
  b.claim();
  wake();
  await drain();
  expect(data.has('deeper:commit')).toBe(true);
  expect(b.status).toHaveBeenLastCalledWith('unreadable');
  expect(b.state().hydrated).toBe(false);
  expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
  storage.mockRestore();
  b.claim();
  await drain();
  expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
});

it('times out paused on a persistently stale save and accepts a fresh retry', async () => {
  const a = await owner(),
    b = await tab();
  const stale = data.get(SAVE_STORAGE_KEY)!;
  a.state().dig();
  const reads = vi
    .spyOn(localStorage, 'getItem')
    .mockImplementation((key) => (key === SAVE_STORAGE_KEY ? stale : (data.get(key) ?? null)));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  try {
    b.claim();
    wake();
    await drain();
    a.close();
    deliver('deeper:commit');
    await vi.advanceTimersByTimeAsync(5000);
    await drain();
    expect(b.status).toHaveBeenLastCalledWith('unreadable');
    expect(b.acquired).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
    reads.mockRestore();
    b.claim();
    await drain();
    expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
  } finally {
    vi.useRealTimers();
  }
});

it('holds the lock through a failed revision commit and a retry', async () => {
  const a = await owner(),
    b = await tab();
  a.state().dig();
  ledger.fail = true;
  b.claim();
  wake();
  await drain();
  expect(a.status).toHaveBeenLastCalledWith('failed');
  expect(a.state().dig()).toBe(0);
  expect(b.acquired).not.toHaveBeenCalled();
  expect(data.has('deeper:commit')).toBe(false);
  expect(saved().revision).not.toEqual(ledger.minimum);
  ledger.fail = false;
  a.claim();
  await drain();
  expect(b.state()).toMatchObject({ ore: 1, pendingRawPower: 1, isSecondaryTab: false });
  expect(ledger.minimum).toEqual(saved().revision);
});

it('waits for the transaction even when both previous owners exit during a three-tab transfer', async () => {
  const a = await owner(),
    b = await tab(),
    c = await tab();
  const gate = Promise.withResolvers<void>();
  ledger.barrier = gate.promise;
  a.state().dig();
  b.acquired.mockImplementationOnce(() => {
    b.state().dig();
    b.close();
  });
  b.claim();
  c.claim();
  a.close();
  await drain();
  expect(saved()).toMatchObject({ ore: 1, pendingRawPower: 1 });
  expect(b.acquired).not.toHaveBeenCalled();
  expect(c.acquired).not.toHaveBeenCalled();
  gate.resolve();
  await drain();
  expect([a, b, c].map((t) => t.state().isSecondaryTab)).toEqual([true, true, false]);
  expect([b, c].map((t) => t.acquired.mock.calls.length)).toEqual([1, 1]);
  expect(c.state()).toMatchObject({ ore: 2, pendingRawPower: 2 });
  expect(saved()).toMatchObject({ ore: 2, pendingRawPower: 2 });
});

it('restores upgrades, the simulation cursor and an unresolved submission once after an immediate reload', async () => {
  const a = await owner();
  a.store.setState({
    ore: 40,
    pendingRawPower: 12,
    drillLevel: 2,
    droneLevel: 1,
    capacitorLevel: 1,
  });
  await a.state().syncContributions(async () => miner, {
    generateId: () => 'lost',
    fetchImpl: async () => {
      throw Error('response lost');
    },
  });
  const unresolvedSubmission = saved().unresolvedSubmission;
  expect(unresolvedSubmission).toMatchObject({
    submissionId: 'lost',
    amount: 12,
    playerUid: 'miner',
  });
  a.state().tick(2, 102000);
  expect(a.state().saveGame()).toBe(true);
  expect(saved()).toMatchObject({ ore: 42, pendingRawPower: 14, lastAccountedAt: 102000 });
  a.close();
  vi.mocked(Date.now).mockReturnValue(105000);
  const reloaded = await owner();
  const progress = {
    ore: 45,
    pendingRawPower: 17,
    drillLevel: 2,
    droneLevel: 1,
    capacitorLevel: 1,
    lastAccountedAt: 105000,
    unresolvedSubmission,
  };
  expect(reloaded.state()).toMatchObject(progress);
  expect(saved()).toMatchObject(progress);
  reloaded.close();
  expect((await owner()).state()).toMatchObject(progress);
});

it('keeps unversioned legacy recovery explicit and retryable after a failed migration write', async () => {
  const a = await owner();
  a.close();
  await drain();
  const legacy = saved();
  delete legacy.revision;
  data.set(oldKey, 'old-owner');
  data.set(SAVE_STORAGE_KEY, JSON.stringify({ ...legacy, ore: 21, pendingRawPower: 21 }));
  const b = await tab();
  b.claim();
  await drain();
  expect(b.status).toHaveBeenLastCalledWith('legacy');
  const writes = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === SAVE_STORAGE_KEY) throw Error('quota');
    data.set(key, value);
  });
  b.claim();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(data.has(oldKey)).toBe(true);
  expect(saved().revision).toBeUndefined();
  b.close();
  writes.mockRestore();
  const c = await tab();
  c.claim();
  await drain();
  expect(c.status).toHaveBeenLastCalledWith('legacy');
  c.claim();
  await drain();
  expect(c.state()).toMatchObject({ ore: 21, pendingRawPower: 21, isSecondaryTab: false });
  expect(data.has(oldKey)).toBe(false);
  expect(saved().revision).toEqual(ledger.minimum);
});

it('warns and retries ordinary saves when the revision transaction fails', async () => {
  const a = await owner();
  a.state().dig();
  ledger.fail = true;
  a.state().saveGame();
  await drain();
  expect(saved().ore).toBe(1);
  expect(a.state().saveError).toContain('Cannot confirm');
  expect(a.state().dirty).toBe(true);
  ledger.fail = false;
  expect(a.state().saveGame()).toBe(true);
  await drain();
  expect(a.state().saveError).toBeNull();
  expect(ledger.minimum).toEqual(saved().revision);
});

// Exercise the real ownership queue and save visibility barrier. Only IndexedDB
// and the final Firebase operation are simulated in these Node tests.
function session(uid: string, deliberate = true): NonNullable<Session> {
  const marker = data.has(SAVE_STORAGE_KEY) && saved();
  return {
    current: () => ({ uid, isAnonymous: false }),
    intent:
      deliberate && marker?.signedOut
        ? { uid, revision: marker.revision, action: marker.signOutPending ? 'resume' : 'popup' }
        : undefined,
  };
}

it('archives the exact pending receipt and grants a different miner a clean economy', async () => {
  const a = await owner(session('miner'));
  a.store.setState({ ore: 19, droneLevel: 1, drillLevel: 2, pendingRawPower: 6.5 });
  const reply = Promise.withResolvers<Response>();
  const sync = a.state().syncContributions(async () => miner, {
    generateId: () => 'unsettled',
    fetchImpl: () => reply.promise,
  });
  await drain();
  const leave = vi.fn(async () => {});
  const disconnect = a.controller.disconnect('miner', leave);
  expect(a.state().dig()).toBe(0);
  expect(leave).not.toHaveBeenCalled();
  reply.reject(Error('ack lost'));
  await sync;
  expect(await disconnect).toBe(true);
  expect(leave).toHaveBeenCalledOnce();
  const receipt = { submissionId: 'unsettled', playerUid: 'miner', amount: 6 };
  expect(JSON.parse(ledger.parked.get('miner')!)).toMatchObject({
    ore: 19,
    pendingRawPower: 6.5,
    unresolvedSubmission: receipt,
  });
  expect(saved()).toMatchObject({
    signedOut: true,
    revision: ledger.minimum,
    ore: 0,
    playerUid: null,
    unresolvedSubmission: null,
  });
  expect(a.state().saveGame()).toBe(false);

  const stale = await tab(session('miner', false));
  stale.claim();
  await drain();
  expect(stale.acquired).not.toHaveBeenCalled();
  expect(saved().signedOut).toBe(true);

  const b = await owner(session('other'));
  expect(b.state()).toMatchObject({
    playerUid: 'other',
    ore: 0,
    droneLevel: 0,
    drillLevel: 0,
    pendingRawPower: 0,
    unresolvedSubmission: null,
  });
  b.state().dig();
  expect(await b.controller.disconnect('other', leave)).toBe(true);
  vi.mocked(Date.now).mockReturnValue(105000);
  const returned = await owner(session('miner'));
  const expected = {
    playerUid: 'miner',
    ore: 24,
    pendingRawPower: 11.5,
    unresolvedSubmission: receipt,
    droneLevel: 1,
    drillLevel: 2,
    lastAccountedAt: 105000,
  };
  expect(returned.state()).toMatchObject(expected);
  returned.close();
  expect((await owner(session('miner', false))).state()).toMatchObject(expected);
});

it.each(['storage', 'ledger', 'archive', 'marker', 'provider'])(
  'protects the active miner if the %s step of sign-out fails and allows recovery',
  async (failure) => {
    const a = await owner(session('miner'));
    a.state().dig();
    if (failure === 'storage' || failure === 'marker') {
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === SAVE_STORAGE_KEY && (failure === 'storage' || JSON.parse(value).signedOut)) {
          throw Error('quota');
        }
        data.set(key, value);
      });
    }
    ledger.fail = failure === 'ledger';
    ledger.archiveFailure = failure === 'archive';
    const leave = vi.fn(async () => {
      throw Error('provider unavailable');
    });
    expect(await a.controller.disconnect('miner', leave)).toBe(false);
    expect(leave).toHaveBeenCalledTimes(failure === 'provider' ? 1 : 0);
    expect(a.state()).toMatchObject({
      playerUid: 'miner',
      ore: 1,
      pendingRawPower: 1,
      identityRetired: false,
    });
    expect(saved().signedOut).toBeUndefined();
    if (failure === 'storage' || failure === 'marker')
      vi.mocked(localStorage.setItem).mockRestore();
    ledger.fail = ledger.archiveFailure = false;
    if (a.state().isSecondaryTab) {
      a.claim();
      await drain();
      a.claim();
      await drain();
    }
    expect(a.state().ore).toBe(1);
    expect(await a.controller.disconnect('miner', async () => {})).toBe(true);
    expect(JSON.parse(ledger.parked.get('miner')!).pendingRawPower).toBe(1);
  },
);

it('recovers after the original page closes between publishing the marker and completing sign-out', async () => {
  const a = await owner(session('miner'));
  a.state().dig();
  const pending = Promise.withResolvers<void>();
  const disconnect = a.controller.disconnect('miner', () => pending.promise);
  await drain();
  expect(saved().signedOut).toBe(true);
  const b = await tab(session('miner'));
  b.claim();
  a.close();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  pending.reject(Error('interrupted'));
  await disconnect;
  await drain();
  expect(b.state()).toMatchObject({ playerUid: 'miner', ore: 1, pendingRawPower: 1 });
});

it.each(['changed', 'closed'])(
  'does not write a blank snapshot if the tab is %s during archive restoration',
  async (event) => {
    const a = await owner(session('miner'));
    a.state().dig();
    await a.controller.disconnect('miner', async () => {});
    const marker = data.get(SAVE_STORAGE_KEY);
    const gate = Promise.withResolvers<void>();
    ledger.restoreBarrier = gate.promise;
    const b = await tab(session('miner'));
    b.claim();
    await drain();
    if (event === 'changed') b.controller.sessionChanged();
    else b.close();
    gate.resolve();
    await drain();
    expect(b.acquired).not.toHaveBeenCalled();
    expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
    expect((await owner(session('miner'))).state().ore).toBe(1);
  },
);

it.each(['save', 'pending', 'legacy'])(
  'refuses a mismatched %s owner before hydration or an offline write',
  async (source) => {
    const a = await owner(source === 'legacy' ? undefined : session('miner'));
    a.state().dig();
    a.close();
    await drain();
    if (source === 'pending') {
      data.set(
        SAVE_STORAGE_KEY,
        JSON.stringify({
          ...saved(),
          unresolvedSubmission: {
            playerUid: 'other',
            submissionId: 'pending',
            kind: 'rawPower',
            amount: 1,
            createdAt: 90000,
          },
        }),
      );
    }
    const original = data.get(SAVE_STORAGE_KEY);
    const b = await tab(session(source === 'save' ? 'other' : 'miner'));
    b.claim();
    await drain();
    expect(b.acquired).not.toHaveBeenCalled();
    expect(b.state().dig()).toBe(0);
    expect(data.get(SAVE_STORAGE_KEY)).toBe(original);
  },
);

it('cannot use legacy recovery to resume an owner whose Firebase session changed', async () => {
  const a = await owner(session('miner'));
  a.state().dig();
  data.set(oldKey, 'legacy-client');
  deliver(oldKey);
  expect(a.controller.canChange()).toBe(false);
  const leave = vi.fn();
  expect(await a.controller.disconnect('miner', leave)).toBe(false);
  expect(leave).not.toHaveBeenCalled();
  a.controller.sessionChanged();
  a.claim();
  await drain();
  expect(a.state().dig()).toBe(0);
  expect(a.state().saveGame()).toBe(false);
});

it('defers a competing takeover while the guest links and hands off the same balance once', async () => {
  const user = { uid: 'miner', isAnonymous: true };
  const a = await owner({ current: () => user });
  const b = await tab(session('miner', false));
  const popup = Promise.withResolvers<void>();
  const linking = a.controller.link(() => popup.promise);
  a.state().dig();
  b.claim();
  wake();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(a.controller.canChange()).toBe(false);
  user.isAnonymous = false;
  popup.resolve();
  await linking;
  await drain();
  expect(b.acquired).toHaveBeenCalledOnce();
  expect(b.state()).toMatchObject({ playerUid: user.uid, ore: 1, pendingRawPower: 1 });
});

it('keeps a signed-out checkpoint recoverable when parked bytes belong to another miner', async () => {
  const a = await owner(session('miner'));
  a.state().dig();
  await a.controller.disconnect('miner', async () => {});
  const marker = data.get(SAVE_STORAGE_KEY);
  ledger.parked.set('other', ledger.parked.get('miner')!);
  const b = await tab(session('other'));
  b.claim();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(b.status).toHaveBeenLastCalledWith('unreadable');
  expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
  expect((await owner(session('miner'))).state().ore).toBe(1);
});

it.each(['before', 'during'] as const)(
  'retires all launches queued %s marker publication even with a delayed Firebase notification',
  async (when) => {
    const a = await owner(session('miner'));
    const receipt = {
      submissionId: 'pending-63',
      amount: 63,
      kind: 'rawPower' as const,
      playerUid: 'miner',
      createdAt: 99000,
    };
    a.store.setState({
      ore: 123,
      pendingRawPower: 63,
      drillLevel: 1,
      unresolvedSubmission: receipt,
    });
    const gate = Promise.withResolvers<void>();
    if (when === 'before') ledger.barrier = gate.promise;
    const leaving = a.controller.disconnect('miner', () =>
      when === 'during' ? gate.promise : Promise.resolve(),
    );
    await drain();
    const observed = saved();
    expect(!!observed.signOutPending).toBe(when === 'during');
    const waiting = await tab(session('miner'));
    const fallback = await tab({
      current: () => null,
      intent: observed.signedOut
        ? { action: 'guest', uid: null, revision: observed.revision }
        : undefined,
    });
    const late = await tab(session('miner', false));
    const contenders = [waiting, fallback, late];
    const submit = vi.fn();
    for (const t of contenders) {
      t.acquired.mockImplementation(submit);
      t.claim();
    }
    await drain();
    expect(
      (await navigator.locks.query()).pending?.filter((l) => l.name === 'deeper:game'),
    ).toHaveLength(3);
    gate.resolve();
    expect(await leaving).toBe(true);
    await drain();
    const marker = data.get(SAVE_STORAGE_KEY);
    const archived = ledger.parked.get('miner')!;
    expect(saved()).toMatchObject({
      signedOut: true,
      ore: 0,
      drillLevel: 0,
      playerUid: null,
      pendingRawPower: 0,
      unresolvedSubmission: null,
      revision: ledger.minimum,
    });
    expect(saved().signOutPending).toBeUndefined();
    expect(saved().revision).not.toEqual(observed.revision);
    expect(JSON.parse(archived)).toMatchObject({
      ore: 123,
      pendingRawPower: 63,
      drillLevel: 1,
      unresolvedSubmission: receipt,
    });
    for (const t of contenders) {
      expect(t.status).toHaveBeenLastCalledWith('changed');
      expect(t.acquired).not.toHaveBeenCalled();
      expect(t.state()).toMatchObject({
        isSecondaryTab: true,
        hydrated: false,
        identityRetired: true,
      });
      expect(t.state().dig()).toBe(0);
      expect(t.state().saveGame()).toBe(false);
      t.state().tick(60, 160000);
      t.controller.sessionChanged();
      t.claim();
    }
    await drain();
    expect(submit).not.toHaveBeenCalled();
    expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
    expect(ledger.parked.get('miner')).toBe(archived);
    const back = await owner(session('miner'));
    expect(back.state()).toMatchObject({
      ore: 123,
      pendingRawPower: 63,
      drillLevel: 1,
      unresolvedSubmission: receipt,
    });
    expect(back.acquired).toHaveBeenCalledOnce();
  },
);

it.each(['resume', 'wrong uid', 'old revision', 'identity busy'] as const)(
  'refuses %s authority for a completed sign-out before restoring any balance',
  async (scenario) => {
    const a = await owner(session('miner'));
    a.state().dig();
    expect(await a.controller.disconnect('miner', async () => {})).toBe(true);
    const marker = data.get(SAVE_STORAGE_KEY);
    const request = session('miner');
    if (scenario === 'resume') request.intent!.action = 'resume';
    if (scenario === 'wrong uid') request.current = () => ({ uid: 'other', isAnonymous: false });
    if (scenario === 'old revision') request.intent!.revision.sequence--;
    const b = await tab(request);
    const check = async () => {
      b.claim();
      await drain();
      expect(b.acquired).not.toHaveBeenCalled();
      expect(b.status).toHaveBeenLastCalledWith('changed');
      expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
    };
    if (scenario === 'identity busy') await navigator.locks.request('deeper:identity', check);
    else await check();
  },
);

it.each(['identity', 'revision'])(
  'checks %s again when the parked read finishes',
  async (change) => {
    const a = await owner(session('miner'));
    a.state().dig();
    await a.controller.disconnect('miner', async () => {});
    const gate = Promise.withResolvers<void>();
    ledger.restoreBarrier = gate.promise;
    const request = session('miner');
    const b = await tab(request);
    b.claim();
    await drain();
    expect((await navigator.locks.query()).held?.map((l) => l.name)).toContain('deeper:identity');
    if (change === 'identity') request.current = () => null;
    else {
      const next = saved();
      next.revision.sequence++;
      data.set(SAVE_STORAGE_KEY, JSON.stringify(next));
    }
    const latest = data.get(SAVE_STORAGE_KEY);
    gate.resolve();
    await drain();
    expect(b.acquired).not.toHaveBeenCalled();
    expect(data.get(SAVE_STORAGE_KEY)).toBe(latest);
    expect(b.state().hydrated).toBe(false);
  },
);

it('allows a subsequent deliberate guest entry without consuming archived progress', async () => {
  const a = await owner(session('miner'));
  a.state().dig();
  await a.controller.disconnect('miner', async () => {});
  const archive = ledger.parked.get('miner');
  const b = await owner({
    current: () => null,
    intent: { action: 'guest', uid: null, revision: saved().revision },
  });
  expect(b.state()).toMatchObject({ ore: 0, pendingRawPower: 0, playerUid: null });
  expect(saved().signedOut).toBeUndefined();
  expect(ledger.parked.get('miner')).toBe(archive);
});

it('retries only an empty revision after the provider has already signed out', async () => {
  const a = await owner(session('miner'));
  a.state().dig();
  const b = await tab(session('miner'));
  const logout = async () => {
    b.claim();
    ledger.fail = true;
  };
  expect(await a.controller.disconnect('miner', logout)).toBe(false);
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(a.state().saveGame()).toBe(false);
  expect(saved().signedOut).toBe(true);
  ledger.fail = false;
  a.claim();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(saved()).toMatchObject({ signedOut: true, ore: 0, revision: ledger.minimum });
  expect(saved().signOutPending).toBeUndefined();
  expect(JSON.parse(ledger.parked.get('miner')!).ore).toBe(1);
});

const anonymous = { uid: 'guest', isAnonymous: true };
const guestReceipt = {
  playerUid: anonymous.uid,
  submissionId: 'pending-guest',
  amount: 6,
  kind: 'rawPower' as const,
  createdAt: 99000,
};

async function pendingSwitch(withProgress = false) {
  const a = await owner({ current: () => anonymous });
  if (withProgress) {
    a.store.setState({
      ore: 6,
      pendingRawPower: 6,
      droneLevel: 1,
      unresolvedSubmission: guestReceipt,
    });
  }
  const gate = Promise.withResolvers<void>();
  const leaving = a.controller.disconnect(anonymous.uid, () => gate.promise);
  await drain();
  expect(saved()).toMatchObject({
    signedOut: true,
    signOutPending: true,
    revision: ledger.minimum,
  });
  const intent = { action: 'resumeGuest' as const, uid: anonymous.uid, revision: saved().revision };
  return {
    intent,
    marker: data.get(SAVE_STORAGE_KEY),
    async finish(interrupted = true) {
      if (interrupted) {
        a.close();
        gate.reject(Error('document closed'));
      } else gate.resolve();
      expect(await leaving).toBe(!interrupted);
      await drain();
    },
  };
}

it.each(['settled', 'cold start', 'publication interrupted'])(
  'resumes the same anonymous guest once after a closed switch (%s)',
  async (phase) => {
    const { intent, finish } = await pendingSwitch();
    await finish();
    if (phase === 'publication interrupted') {
      // localStorage is synchronous, IndexedDB can still be at the parked save.
      ledger.minimum = JSON.parse(ledger.parked.get(anonymous.uid)!).revision;
    }
    const b = await owner({
      current: () => anonymous,
      intent: phase === 'cold start' ? { ...intent, uid: null } : intent,
    });
    expect(b.acquired).toHaveBeenCalledOnce();
    expect(b.state().dig()).toBe(1);
    expect(b.state().saveGame()).toBe(true);
    b.close();
    await drain();
    const stale = await tab({ current: () => anonymous, intent });
    stale.claim();
    await drain();
    expect(stale.acquired).not.toHaveBeenCalled();
    const c = await owner({ current: () => anonymous });
    expect(c.state()).toMatchObject({ playerUid: anonymous.uid, ore: 1, pendingRawPower: 1 });
  },
);

it('resumes an offline guest with its exact receipt and reconciles elapsed time only once', async () => {
  const { intent, finish } = await pendingSwitch(true);
  await finish();
  vi.mocked(Date.now).mockReturnValue(105000);
  const expected = {
    playerUid: anonymous.uid,
    ore: 11,
    pendingRawPower: 11,
    droneLevel: 1,
    unresolvedSubmission: guestReceipt,
  };
  const b = await owner({ current: () => anonymous, intent });
  expect(b.state()).toMatchObject(expected);
  b.close();
  await drain();
  expect((await owner({ current: () => anonymous })).state()).toMatchObject(expected);
  expect(saved()).toMatchObject(expected);
});

it('never converts a queued anonymous recovery into permission after completed sign-out', async () => {
  const { intent, marker, finish } = await pendingSwitch();
  const queued = await tab({ current: () => anonymous, intent });
  queued.claim();
  await drain();
  expect(queued.status).toHaveBeenCalledWith('waiting');
  expect(queued.acquired).not.toHaveBeenCalled();
  expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
  // The owner completed sign-out. Delivery to the waiting document is still delayed.
  await finish(false);
  expect(queued.acquired).not.toHaveBeenCalled();
  expect(saved().signOutPending).toBeUndefined();
  const completed = data.get(SAVE_STORAGE_KEY);
  for (const action of ['guest', 'resumeGuest'] as const) {
    const b = await tab({
      current: () => anonymous,
      intent: {
        action,
        uid: action === 'guest' ? null : anonymous.uid,
        revision: saved().revision,
      },
    });
    b.claim();
    await drain();
    expect(b.acquired).not.toHaveBeenCalled();
    expect(data.get(SAVE_STORAGE_KEY)).toBe(completed);
  }
});

it.each([
  'other guest',
  'other Google',
  'provider changed',
  'signed out',
  'stale revision',
  'ordinary guest',
])('refuses an unrelated guest recovery (%s)', async (reason) => {
  const { intent, finish, marker } = await pendingSwitch();
  await finish();
  const user =
    reason === 'signed out'
      ? null
      : {
          uid: reason.startsWith('other') ? 'other' : anonymous.uid,
          isAnonymous: reason !== 'other Google' && reason !== 'provider changed',
        };
  if (reason === 'other guest') {
    // A valid, unrelated archive for this guest is still the wrong checkpoint.
    const other = JSON.parse(ledger.parked.get(anonymous.uid)!);
    other.playerUid = 'other';
    other.revision.sequence--;
    ledger.parked.set('other', JSON.stringify(other));
  }
  const b = await tab({
    current: () => user,
    intent: {
      ...intent,
      uid: reason === 'ordinary guest' ? null : (user?.uid ?? intent.uid),
      action: reason === 'ordinary guest' ? 'guest' : 'resumeGuest',
      revision:
        reason === 'stale revision'
          ? { ...intent.revision, sequence: intent.revision.sequence - 1 }
          : intent.revision,
    },
  });
  b.claim();
  await drain();
  expect(b.acquired).not.toHaveBeenCalled();
  expect(b.state().hydrated).toBe(false);
  expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
});

it.each(['missing', 'unreadable', 'miner', 'receipt', 'writer', 'sequence', 'ledger'])(
  'protects the interrupted checkpoint when its archive cannot be verified (%s)',
  async (reason) => {
    const { intent, finish, marker } = await pendingSwitch(true);
    await finish();
    const bytes = ledger.parked.get(anonymous.uid)!;
    const archive = JSON.parse(bytes);
    if (reason === 'miner') archive.playerUid = 'other';
    if (reason === 'receipt') archive.unresolvedSubmission.playerUid = 'other';
    if (reason === 'writer') archive.revision.writer++;
    if (reason === 'sequence') archive.revision.sequence--;
    if (reason === 'ledger') ledger.minimum = null;
    if (reason === 'missing') ledger.parked.delete(anonymous.uid);
    else ledger.parked.set(anonymous.uid, reason === 'unreadable' ? '{' : JSON.stringify(archive));
    const b = await tab({ current: () => anonymous, intent });
    b.claim();
    await drain();
    expect(b.status).toHaveBeenLastCalledWith('unreadable');
    expect(b.state().saveError).toMatch(/retry/i);
    expect(b.state().hydrated).toBe(false);
    expect(b.acquired).not.toHaveBeenCalled();
    expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
    ledger.parked.set(anonymous.uid, bytes);
    ledger.minimum = intent.revision;
    b.claim();
    await drain();
    expect(b.acquired).toHaveBeenCalledOnce();
    expect(b.state().unresolvedSubmission).toEqual(guestReceipt);
  },
);

it.each(['uid', 'provider', 'revision'])(
  'stops guest recovery when the %s changes during the archive read',
  async (change) => {
    const { intent, finish } = await pendingSwitch();
    await finish();
    const gate = Promise.withResolvers<void>();
    ledger.restoreBarrier = gate.promise;
    let user = anonymous;
    const b = await tab({ current: () => user, intent });
    b.claim();
    await drain();
    expect((await navigator.locks.query()).held?.map((l) => l.name)).toContain('deeper:identity');
    if (change === 'revision') {
      const next = saved();
      next.revision.sequence++;
      data.set(SAVE_STORAGE_KEY, JSON.stringify(next));
    } else
      user =
        change === 'uid' ? { ...anonymous, uid: 'other' } : { ...anonymous, isAnonymous: false };
    const latest = data.get(SAVE_STORAGE_KEY);
    gate.resolve();
    await drain();
    expect(b.acquired).not.toHaveBeenCalled();
    expect(b.state().hydrated).toBe(false);
    expect(data.get(SAVE_STORAGE_KEY)).toBe(latest);
  },
);

it('requires a deliberate new guest action if the interrupted session is already gone', async () => {
  const { intent, finish, marker } = await pendingSwitch();
  await finish();
  const parked = ledger.parked.get(anonymous.uid);
  const automatic = await tab({ current: () => null });
  automatic.claim();
  await drain();
  expect(automatic.acquired).not.toHaveBeenCalled();
  expect(data.get(SAVE_STORAGE_KEY)).toBe(marker);
  const b = await owner({ current: () => null, intent: { ...intent, uid: null } });
  expect(b.state()).toMatchObject({ playerUid: null, ore: 0, unresolvedSubmission: null });
  expect(ledger.parked.get(anonymous.uid)).toBe(parked);
});
