import { describe, expect, it, vi } from 'vitest';
import { expeditionRoutes } from '../server/expedition';
import { expeditionRpc } from '../server/sqlConnect';

vi.mock('../server/auth.js', () => ({ verifyBearerToken: async () => ({ uid: 'miner' }) }));
vi.mock('../server/sqlConnect.js', () => ({ expeditionRpc: vi.fn(), SqlConnectError: Error }));

const routes = () => expeditionRoutes(() => ({ allowed: true, retryAfterSeconds: 0 }), 1000000);
function snapshot(revision: string, worldGeneration = 2) {
  return {
    world: {
      id: 'earth',
      contractVersion: 1,
      worldGeneration,
      worldRevision: revision,
      depthTicks: '100',
      total_depth_meters: 0,
      phase: 'open',
      updated_at: '2026-12-30T00:00:00Z',
      uid: 'secret',
    },
    leaderboard: [],
    recentActivity: [],
    totalUniqueDiggers: '0',
    profile: null,
    budget: null,
    submissionId: 'secret',
    claimId: 'secret',
  };
}

describe('versioned projections', () => {
  it.each(['world', 'community', 'profile'])(
    'rejects a late %s read and recovers on refresh',
    async (view) => {
      const app = routes();
      const late = Promise.withResolvers<unknown>();
      vi.mocked(expeditionRpc)
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce(snapshot('9007199254740993'));
      const old = app.request('/' + view);
      await vi.waitFor(() =>
        expect(vi.mocked(expeditionRpc).mock.results.at(-1)?.value).toBe(late.promise),
      );
      expect((await app.request('/world')).status).toBe(200);
      late.resolve(snapshot('9007199254740992'));
      expect((await old).status).toBe(503);
      vi.mocked(expeditionRpc)
        .mockResolvedValueOnce(snapshot('1', 3))
        .mockResolvedValueOnce(snapshot('9007199254740994'));
      expect((await app.request('/' + view)).status).toBe(200);
      expect((await app.request('/' + view)).status).toBe(503);
    },
  );
  it.each(['world', 'community'])('strips unexpected private fields from %s', async (view) => {
    vi.mocked(expeditionRpc).mockResolvedValueOnce(snapshot('1'));
    const r = await routes().request('/' + view);
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    expect(await r.text()).not.toMatch(/secret|claimId|submissionId|budget|profile/);
  });
});

it('keeps synthetic handoff examples compatible with the runtime allowlists', async () => {
  const examples = (await import('../docs/settlement/examples.json')).default;
  const app = routes();
  for (const [key, response] of Object.entries(examples.responses)) {
    vi.mocked(expeditionRpc).mockResolvedValueOnce(response);
    const write = key === 'dig' || key === 'replay';
    const path = key === 'receipts' ? 'receipts?submissionId=example&worldGeneration=2' : key;
    const result = await app.request(
      write ? '/dig' : '/' + path,
      write
        ? {
            method: 'POST',
            body: JSON.stringify(examples.requests.dig),
          }
        : {},
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual(response);
  }
});
