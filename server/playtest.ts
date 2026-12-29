import { resetWorldStateCache } from './worldCache.js';
import { resetCommunityCaches } from './communityCache.js';
import { type Context, type Hono } from 'hono';
import { z } from 'zod';
import { verifyBearerToken } from './auth.js';
import { decodeSettlementError } from './settlementError.js';
import { playtestGeneration, playtestLease, SqlConnectError } from './sqlConnect.js';

const flag = process.env.DEEPER_PLAYTEST_ENABLED ?? 'false';
if (flag !== 'true' && flag !== 'false') throw new Error('Invalid DEEPER_PLAYTEST_ENABLED');
export const playtestEnabled = flag === 'true';
if (playtestEnabled && process.env.DEEPER_ECONOMY_V1 === 'true')
  throw new Error('Early Access requires the legacy economy');

const capacity = process.env.DEEPER_PLAYTEST_MAX_PLAYERS ?? '100';
if (playtestEnabled && !/^(?:[1-9]\d?|100)$/.test(capacity))
  throw new Error('DEEPER_PLAYTEST_MAX_PLAYERS must be an integer from 1 to 100');
const maxPlayers = playtestEnabled ? Number(capacity) : 100;

const config = {
  enabled: playtestEnabled,
  maxPlayers,
  feedbackUrl: playtestEnabled ? 'https://forms.gle/1fZ1DK71aHZmdud2A' : null,
};

const sessionId = z.string().uuid();
const request = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('acquire'), sessionId, previousSessionId: sessionId.optional() })
    .strict(),
  z.object({ action: z.literal('renew'), sessionId }).strict(),
  z.object({ action: z.literal('release'), sessionId }).strict(),
]);

// Only a disabled server may select the original, unguarded legacy RPCs.
function round(c: Context) {
  const raw = c.req.header('X-Deeper-Generation');
  return raw && /^[1-9]\d{0,9}$/.test(raw) && Number(raw) <= 2147483647 ? Number(raw) : 0;
}
export function writeSession(c: Context) {
  if (!playtestEnabled) return undefined;
  const id = sessionId.safeParse(c.req.header('X-Deeper-Session'));
  return id.success ? { id: id.data, round: round(c) } : null;
}

export function playtestWriteError(c: Context, error: unknown) {
  if (error instanceof SqlConnectError && decodeSettlementError(error.body)?.code === 'PT409')
    return c.json({ code: 'WORLD_GENERATION_MISMATCH' }, 409);
  if (error instanceof SqlConnectError && decodeSettlementError(error.body)?.code === 'PT403')
    return c.json({ code: 'LEASE_REQUIRED' }, 403);
  // An unavailable RPC or lost response cannot prove whether a write committed.
  return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
}

// Fixed per deployment, never inferred from boot time, token issuance or a client claim.
const configured = process.env.DEEPER_PLAYTEST_MIN_AUTH_TIME;
const cutoff = configured && /^[1-9]\d{0,9}$/.test(configured) ? Number(configured) : null;

function cutoffReady(generation: number) {
  if (configured === undefined) return generation === 1;
  return cutoff !== null && cutoff <= Math.floor(Date.now() / 1000);
}

export async function playtestAuthError(c: Context, authTime: number) {
  if (!playtestEnabled) return;
  // Only a SQL-confirmed legacy round can run without a cutoff. A request
  // can reach a cold instance without having fetched its public config there.
  if (configured === undefined && !observedRound && round(c) < 2) {
    if (!(await observeRound().catch(() => 0)))
      return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
  }
  // SQL independently requires the supplied round to equal the locked world row.
  if (!cutoffReady(Math.max(observedRound, round(c))))
    return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
  if (!Number.isSafeInteger(authTime) || authTime <= 0 || authTime > Math.floor(Date.now() / 1000))
    return c.json({ code: 'UNAUTHORIZED' }, 401);
  if (cutoff !== null && authTime <= cutoff) return c.json({ code: 'AUTH_BEFORE_CUTOVER' }, 401);
}

export let observedRound = 0;
async function observeRound() {
  const value = await playtestGeneration();
  if (value < observedRound) throw new Error('Generation regression');
  if (value > observedRound) {
    observedRound = value;
    resetCommunityCaches();
    resetWorldStateCache();
  }
  return value;
}

export function registerPlaytest(app: Hono) {
  if (playtestEnabled)
    app.use('/api/*', async (c, next) => {
      // A request may land on another instance after a reset. Never promote a
      // cache from an untrusted header without checking SQL.
      if (round(c) > observedRound && c.req.method === 'GET' && c.req.path !== '/api/playtest') {
        if (!(await observeRound().catch(() => 0)))
          return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
      }
      await next();
    });
  app.get('/api/playtest', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (!playtestEnabled) return c.json(config);
    const worldGeneration = await observeRound().catch(() => null);
    if (!worldGeneration || !cutoffReady(worldGeneration))
      return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
    return c.json({ ...config, worldGeneration });
  });

  if (!playtestEnabled) return;
  app.post('/api/playtest', async (c) => {
    c.header('Cache-Control', 'no-store');
    const parsed = request.safeParse(await c.req.json().catch(() => null));
    const user = await verifyBearerToken(c.req.header('authorization'));
    if (!user) return c.json({ code: 'UNAUTHORIZED' }, 401);
    const denied = await playtestAuthError(c, user.auth_time);
    if (denied) return denied;
    if (!parsed.success) return c.json({ code: 'INVALID_PAYLOAD' }, 400);
    const body = parsed.data;
    const result = await playtestLease({
      p_uid: user.uid,
      p_action: body.action,
      p_session: body.sessionId,
      p_previous: body.action === 'acquire' ? (body.previousSessionId ?? null) : null,
      p_limit: maxPlayers,
      p_round: round(c),
    }).catch(() => null);
    switch (result) {
      case 'OK':
        return body.action === 'release'
          ? c.json({ ok: true })
          : c.json({ ok: true, leaseMs: 90_000 });
      case 'MINE_FULL':
        c.header('Retry-After', '5');
        return c.json({ code: result, maxPlayers }, 429);
      case 'WORLD_GENERATION_MISMATCH':
      case 'SESSION_ACTIVE':
      case 'LEASE_LOST':
        return c.json({ code: result }, 409);
      default:
        return c.json({ code: 'ADMISSION_UNAVAILABLE' }, 503);
    }
  });
}
