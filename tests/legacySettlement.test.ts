import { afterEach, describe, expect, it, vi } from 'vitest';
import '../server/index';

// Exercise the legacy HTTP and SQL Connect paths without opening a socket.
const app = vi.hoisted(() => ({}) as { fetch(req: Request): Promise<Response> });
vi.mock('@hono/node-server', () => ({ serve: (options: object) => Object.assign(app, options) }));
vi.mock('@hono/node-server/serve-static', () => ({ serveStatic: () => () => {} }));
vi.mock('../server/auth.js', () => ({
  localPostgrest: 'http://127.0.0.1:3001',
  verifyBearerToken: async () => ({ uid: 'miner', auth_time: 1 }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const raw = { submissionId: 'example', rawPower: 10 };
const delta = { submissionId: 'example', deltaMeters: 1 };
const reroll = { action: 'reroll' };
const country = { action: 'set_country', countryCode: null };

async function post(payload: object, code: string, message: string, status = 400) {
  const envelope = { code, message, details: 'private', hint: null };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(envelope, { status })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const path = 'action' in payload ? 'profile' : 'dig';
  const request = new Request('http://localhost/api/' + path, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const response = await app.fetch(request);
  const body = await response.json();
  expect(JSON.stringify(body)).not.toContain('private');
  return { status: response.status, code: body.code };
}

describe('legacy SQL errors', () => {
  it.each([raw, reroll, country])('preserves the generation fence for %j', async (payload) => {
    expect(await post(payload, 'P0005', 'REFRESH_REQUIRED')).toEqual({
      status: 409,
      code: 'REFRESH_REQUIRED',
    });
  });

  it.each([raw, reroll, country])('ignores incidental P0005 for %j', async (payload) => {
    expect(await post(payload, 'XX000', 'unrelated P0005')).toEqual({
      status: 502,
      code: 'UPSTREAM_ERROR',
    });
  });

  it.each([raw, delta])('requires the submission-specific conflict for %j', async (payload) => {
    expect(await post(payload, '23505', 'Conflicting duplicate submission_id', 409)).toEqual({
      status: 409,
      code: 'DUPLICATE_SUBMISSION',
    });
    expect(
      await post(payload, '23505', 'duplicate key value violates unique constraint', 409),
    ).toEqual({ status: 502, code: 'UPSTREAM_ERROR' });
  });

  it('keeps HTTP 409 from overriding the generation fence', async () => {
    expect(await post(raw, 'P0005', 'REFRESH_REQUIRED', 409)).toEqual({
      status: 409,
      code: 'REFRESH_REQUIRED',
    });
  });

  it('ignores cooldown text inside an unrelated error', async () => {
    expect(await post(reroll, 'XX000', 'REROLL_COOLDOWN:15')).toEqual({
      status: 502,
      code: 'UPSTREAM_ERROR',
    });
  });

  it('preserves legacy completion, disabled write and cooldown responses', async () => {
    expect(await post(raw, 'P0001', 'EXCAVATION_COMPLETE')).toEqual({
      status: 409,
      code: 'EXCAVATION_COMPLETE',
    });
    expect(await post(delta, 'P0003', 'LEGACY_PATH_DISABLED')).toEqual({
      status: 400,
      code: 'LEGACY_NOT_ALLOWED',
    });
    expect(await post(reroll, 'P0004', 'REROLL_COOLDOWN:15')).toEqual({
      status: 429,
      code: 'REROLL_COOLDOWN',
    });
  });
});
