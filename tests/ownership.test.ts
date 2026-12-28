import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createActiveTabController } from '../src/services/ownership';
import { SAVE_STORAGE_KEY } from '../src/services/persistence';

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
  const controller = createActiveTabController(store, vi.fn(), acquired);
  cleanup.push(controller.cleanup);
  return { store, state: store.getState, claim: controller.claimLeadership, acquired };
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
