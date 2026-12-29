import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';

// Admin checks accounts implicitly in emulator mode. Exercise the production
// argument explicitly so the emulator can't hide a missing checkRevoked.
it('rejects a deleted UID before Round 2 admission even with a signed, unexpired token', async () => {
  vi.stubEnv('FIREBASE_PROJECT_ID', 'isolated-test');
  vi.stubEnv('DEEPER_PLAYTEST_ENABLED', 'true');
  const verifyIdToken = vi.fn(async (_token: string, checkRevoked?: boolean) => {
    if (checkRevoked) throw { code: 'auth/user-not-found' };
    return { uid: 'deleted' };
  });
  const lease = vi.fn();
  vi.doMock('firebase-admin/app', () => ({ getApps: () => [{}] }));
  vi.doMock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken }) }));
  vi.doMock('../../server/sqlConnect.js', () => ({ playtestLease: lease }));
  try {
    const { registerPlaytest } = await import('../../server/playtest');
    const app = new Hono();
    registerPlaytest(app);
    const result = await app.request('/api/playtest', {
      method: 'POST',
      headers: { authorization: 'Bearer cached', 'X-Deeper-Generation': '2' },
      body: JSON.stringify({ action: 'acquire', sessionId: crypto.randomUUID() }),
    });
    expect(verifyIdToken).toHaveBeenCalledWith('cached', true);
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({ code: 'ACCOUNT_DELETED' });
    expect(lease).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.doUnmock('firebase-admin/app');
    vi.doUnmock('firebase-admin/auth');
    vi.doUnmock('../../server/sqlConnect.js');
  }
});
