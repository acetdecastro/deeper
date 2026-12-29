import { afterEach, expect, it, vi } from 'vitest';
import { returning } from '../src/startup';

function pendingOpen() {
  const read = { result: undefined as unknown };
  const tx = {
    objectStore: () => ({ get: () => read }),
    abort: vi.fn(),
    oncomplete: () => {},
  };
  const db = { transaction: vi.fn(() => tx), close: vi.fn() };
  return { result: db, onblocked: () => {}, onsuccess: () => {}, tx, read };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['blocked', 'open', 'read'])(
  'retires a stalled %s, permits one clean retry and ignores late delivery',
  async (failure) => {
    vi.useFakeTimers();
    const first = pendingOpen();
    const retry = pendingOpen();
    const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(retry);
    vi.stubGlobal('indexedDB', { open });
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null });

    const check = returning();
    const rejected = expect(check).rejects.toThrow('Unable to inspect');
    if (failure === 'blocked') first.onblocked();
    else {
      if (failure === 'read') first.onsuccess();
      await vi.advanceTimersByTimeAsync(4999);
      expect(first.result.close).not.toHaveBeenCalled();
      expect(first.tx.abort).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    }
    await rejected;
    if (failure === 'read') {
      expect(first.tx.abort).toHaveBeenCalledOnce();
      expect(first.result.close).toHaveBeenCalledOnce();
    }
    expect(vi.getTimerCount()).toBe(0);
    const next = returning();
    retry.onsuccess();
    await vi.advanceTimersByTimeAsync(0);
    expect(retry.result.transaction.mock.calls).toEqual([['deeper:commits']]);
    retry.tx.oncomplete();
    await expect(next).resolves.toBe(false);

    if (failure === 'read') {
      first.read.result = { writer: 1 };
      first.tx.oncomplete();
    } else {
      first.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      expect(first.result.transaction).not.toHaveBeenCalled();
    }
    expect(first.result.close).toHaveBeenCalledOnce();
    expect(retry.result.close).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(storage.size).toBe(0);
  },
);

it('notices a save created after the local check but before the ledger read finishes', async () => {
  vi.useFakeTimers();
  const request = pendingOpen();
  vi.stubGlobal('indexedDB', { open: () => request });
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null });
  const check = returning();
  request.onsuccess();
  await vi.advanceTimersByTimeAsync(0);
  storage.set('deeper:save:v2', 'another tab');
  request.tx.oncomplete();
  await expect(check).resolves.toBe(true);
  expect(storage.get('deeper:save:v2')).toBe('another tab');
});
