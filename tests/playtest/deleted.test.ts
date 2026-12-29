import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';

const cutoff = 1_750_000_000;
const sessionId = crypto.randomUUID();
const lease = vi.fn(async () => 'OK');
const verifyIdToken = vi.fn();

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.doUnmock('firebase-admin/app');
  vi.doUnmock('firebase-admin/auth');
  vi.doUnmock('../../server/sqlConnect.js');
});

// The emulator performs account lookups even when checkRevoked=false.
// Model production verification with no user lookup API available.
async function fixture(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv('FIREBASE_PROJECT_ID', 'isolated-test');
  vi.stubEnv('DEEPER_PLAYTEST_ENABLED', 'true');
  vi.stubEnv('DEEPER_PLAYTEST_MIN_AUTH_TIME', value);
  vi.doMock('firebase-admin/app', () => ({ getApps: () => [{}] }));
  vi.doMock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken }) }));
  vi.doMock('../../server/sqlConnect.js', () => ({
    playtestLease: lease,
    playtestGeneration: async () => 2,
  }));
  const { registerPlaytest } = await import('../../server/playtest');
  const app = new Hono();
  registerPlaytest(app);
  return {
    config: () => app.request('/api/playtest'),
    post: (action = 'acquire', round = '2') =>
      app.request('/api/playtest', {
        method: 'POST',
        headers: { authorization: 'Bearer cached', 'X-Deeper-Generation': round },
        body: JSON.stringify({ action, sessionId }),
      }),
  };
}

it.each([
  ['pre-cutoff', cutoff - 1, cutoff - 1],
  ['exact cutoff', cutoff, cutoff],
  ['refreshed old session', cutoff - 1, cutoff + 10],
])('refuses %s before issuing a lease', async (_, auth_time, iat) => {
  const app = await fixture(String(cutoff));
  verifyIdToken.mockResolvedValue({ uid: 'retired', auth_time, iat });
  for (const action of ['acquire', 'renew', 'release']) {
    const response = await app.post(action);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 'AUTH_BEFORE_CUTOVER' });
  }
  expect(verifyIdToken).toHaveBeenCalledWith('cached', false);
  expect(lease).not.toHaveBeenCalled();
});

it.each(['anonymous', 'google.com'])(
  'admits fresh %s authentication without a lookup',
  async (provider) => {
    const app = await fixture(String(cutoff));
    verifyIdToken.mockResolvedValue({
      uid: 'fresh',
      auth_time: cutoff + 1,
      firebase: { sign_in_provider: provider },
    });
    expect((await app.post()).status).toBe(200);
    expect(verifyIdToken).toHaveBeenCalledExactlyOnceWith('cached', false);
    expect(lease).toHaveBeenCalledWith(
      expect.objectContaining({ p_uid: 'fresh', p_round: 2, p_session: sessionId }),
    );
  },
);

it('rejects unverifiable tokens, absent UIDs and malformed auth times', async () => {
  const app = await fixture(String(cutoff));
  verifyIdToken
    .mockRejectedValueOnce(new Error('bad signature'))
    .mockResolvedValueOnce({ auth_time: cutoff + 1 });
  expect((await app.post()).status).toBe(401);
  expect((await app.post()).status).toBe(401);
  for (const auth_time of [undefined, null, 0, NaN, cutoff + 0.5, String(cutoff + 1), Date.now()]) {
    verifyIdToken.mockResolvedValue({ uid: 'guest', auth_time });
    expect((await app.post()).status).toBe(401);
  }
  expect(lease).not.toHaveBeenCalled();
});

it.each([undefined, '', '0', '-1', '1.5', '1e9', ' 123', '9999999999', '1750000000000'])(
  'fails closed for Round 2 with cutoff %s',
  async (value) => {
    const app = await fixture(value);
    verifyIdToken.mockResolvedValue({ uid: 'fresh', auth_time: cutoff + 1 });
    expect((await app.post('acquire', '1')).status).toBe(503);
    expect((await app.post()).status).toBe(503);
    expect((await app.config()).status).toBe(503);
    expect((await app.post('acquire', '1')).status).toBe(503);
    expect(lease).not.toHaveBeenCalled();
  },
);
