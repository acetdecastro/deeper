import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { expeditionRoutes } from './expedition.js';
import { decodeSettlementError } from './settlementError.js';
import { Hono, type Context } from 'hono';
import { observedRound, playtestAuthError, playtestEnabled, playtestWriteError, registerPlaytest, writeSession } from './playtest.js';
import { z } from 'zod';
import { localPostgrest, verifyBearerToken } from './auth.js';
import {
  getCachedLeaderboard,
  getCachedRecentActivity,
  recordRecentActivityEvent,
  updateCachedPlayerAppearance,
} from './communityCache.js';
import { normalizeValidatedCountryCode } from './countries.js';
import {
  DuplicateSubmissionError,
  ExcavationCompleteError,
  LegacyPathDisabledError,
  RerollCooldownError,
  SqlConnectError,
  fetchCommunityLeaderboard,
  fetchRecentActivity,
  fetchWorldState,
  getPlayerProfile,
  recordDigLegacy,
  recordDigRaw,
  rerollPlayerCallsign,
  updatePlayerCountry,
} from './sqlConnect.js';
import { getCachedWorldState, setCachedWorldState } from './worldCache.js';

export const MAX_DIG_RAW_POWER = Number(process.env.MAX_DIG_RAW_POWER) || 1_000_000;
export const MAX_LEGACY_DELTA_METERS = Number(process.env.MAX_DIG_BATCH_METERS) || 10_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;

const app = new Hono();

const rawPowerBodySchema = z
  .object({
    submissionId: z.string().trim().min(1).max(128),
    rawPower: z
      .number()
      .finite()
      .int()
      .min(1)
      .max(MAX_DIG_RAW_POWER)
      .refine((n) => Number.isSafeInteger(n), 'rawPower must be a safe integer'),
  })
  .strict();

const legacyDeltaBodySchema = z
  .object({
    submissionId: z.string().trim().min(1).max(128),
    deltaMeters: z
      .number()
      .finite()
      .int()
      .min(1)
      .max(MAX_LEGACY_DELTA_METERS)
      .refine((n) => Number.isSafeInteger(n), 'deltaMeters must be a safe integer'),
  })
  .strict();

const digBodySchema = z.union([rawPowerBodySchema, legacyDeltaBodySchema]);

const profileBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reroll') }).strict(),
  z
    .object({
      action: z.literal('set_country'),
      countryCode: z.string().max(8).nullable(),
    })
    .strict(),
]);

// Conservative lazy in-memory per-UID rate limiter (no background timers)
const digTimestampsByUid = new Map<string, number[]>();

function checkDigRateLimit(
  uid: string,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (digTimestampsByUid.get(uid) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    digTimestampsByUid.set(uid, recent);
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000),
    );
    return { allowed: false, retryAfterSeconds };
  }
  recent.push(now);
  digTimestampsByUid.set(uid, recent);

  if (digTimestampsByUid.size > 1000) {
    for (const [key, timestamps] of digTimestampsByUid) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
        digTimestampsByUid.delete(key);
      }
    }
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

registerPlaytest(app);

if (process.env.DEEPER_ECONOMY_V1 === 'true') {
  app.route('/api/v1', expeditionRoutes(checkDigRateLimit, MAX_DIG_RAW_POWER));
}

app.get('/api/health', (c) => c.json({ ok: true }));

app.get('/api/world', async (c) => {
  try {
    const { data, cacheStatus } = await getCachedWorldState(fetchWorldState);
    return c.json({
      ...data,
      cache: cacheStatus,
    });
  } catch (err) {
    if (err instanceof SqlConnectError) {
      console.error('[GET /api/world] SQL Connect error:', err.status, err.body);
      return c.json(
        {
          error: 'World state is temporarily unavailable. Please try again.',
          code: 'UPSTREAM_ERROR',
        },
        502,
      );
    }
    console.error('[GET /api/world] Unexpected error:', err);
    return c.json(
      {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
      },
      500,
    );
  }
});

app.post('/api/dig', async (c) => {
  const decoded = await verifyBearerToken(c.req.header('authorization'));
  if (!decoded) {
    return c.json(
      {
        error: 'Unauthorized: invalid or missing Firebase ID token',
        code: 'UNAUTHORIZED',
      },
      401,
    );
  }

  const denied = await playtestAuthError(c, decoded.auth_time);
  if (denied) return denied;
  const session = writeSession(c);
  if (session === null) return c.json({ code: 'LEASE_REQUIRED' }, 403);

  const rateLimit = checkDigRateLimit(decoded.uid);
  if (!rateLimit.allowed) {
    c.header('Retry-After', String(rateLimit.retryAfterSeconds));
    return c.json(
      {
        error: 'Too many contribution requests. Please wait a moment and retry.',
        code: 'RATE_LIMITED',
      },
      429,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
  }

  const parsed = digBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid contribution payload',
        code: 'INVALID_PAYLOAD',
      },
      400,
    );
  }

  const payload = parsed.data;

  try {
    const result =
      'rawPower' in payload
        ? await recordDigRaw(
            payload.submissionId,
            decoded.uid,
            payload.rawPower,
            decoded.auth_time,
            session,
          )
        : await recordDigLegacy(
            payload.submissionId,
            decoded.uid,
            payload.deltaMeters,
            session,
          );

    if (session && session.round < observedRound) return c.json({ code: 'WORLD_GENERATION_MISMATCH' }, 409);
    setCachedWorldState(result.world);

    // Immediately update bounded recent-activity cache on newly accepted dig
    if (result.acceptedDeltaMeters > 0 && !result.alreadyApplied && result.event) {
      recordRecentActivityEvent(result.event);
    }

    return c.json({
      ok: true,
      submissionId: payload.submissionId,
      acceptedRawPower: result.acceptedRawPower,
      rejectedRawPower: result.rejectedRawPower,
      acceptedDeltaMeters: result.acceptedDeltaMeters,
      alreadyApplied: result.alreadyApplied,
      world: result.world,
      player: result.player,
    });
  } catch (err) {
    if (err instanceof SqlConnectError && decodeSettlementError(err.body)?.code === 'P0005') {
      return c.json({ error: 'Refresh DEEPER and preserve your save.', code: 'REFRESH_REQUIRED' }, 409);
    }
    if (err instanceof LegacyPathDisabledError) {
      return c.json(
        {
          error: err.message,
          code: 'LEGACY_NOT_ALLOWED',
        },
        400,
      );
    }
    if (err instanceof ExcavationCompleteError) {
      return c.json(
        {
          error: err.message,
          code: 'EXCAVATION_COMPLETE',
        },
        409,
      );
    }
    if (err instanceof DuplicateSubmissionError) {
      return c.json(
        {
          error: 'Conflicting duplicate submissionId',
          code: 'DUPLICATE_SUBMISSION',
          submissionId: payload.submissionId,
        },
        409,
      );
    }
    if (playtestEnabled) return playtestWriteError(c, err);
    if (err instanceof SqlConnectError) {
      console.error('[POST /api/dig] SQL Connect error:', err.status, err.body);
      return c.json(
        {
          error: 'Contribution could not be recorded right now. Please retry.',
          code: 'UPSTREAM_ERROR',
        },
        502,
      );
    }
    console.error('[POST /api/dig] Unexpected error:', err);
    return c.json(
      {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
      },
      500,
    );
  }
});

// Authenticated miner profile endpoints (separate from public caches)
app.get('/api/profile', async (c) => {
  const decoded = await verifyBearerToken(c.req.header('authorization'));
  if (!decoded) {
    return c.json(
      {
        error: 'Unauthorized: invalid or missing Firebase ID token',
        code: 'UNAUTHORIZED',
      },
      401,
    );
  }

  const denied = await playtestAuthError(c, decoded.auth_time);
  if (denied) return denied;
  try {
    const profile = await getPlayerProfile(decoded.uid);
    return c.json({
      exists: profile !== null,
      profile,
    });
  } catch (err) {
    if (err instanceof SqlConnectError) {
      console.error('[GET /api/profile] SQL Connect error:', err.status, err.body);
      return c.json(
        { error: 'Profile is temporarily unavailable.', code: 'UPSTREAM_ERROR' },
        502,
      );
    }
    console.error('[GET /api/profile] Unexpected error:', err);
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500);
  }
});

app.post('/api/profile', async (c) => {
  const decoded = await verifyBearerToken(c.req.header('authorization'));
  if (!decoded) {
    return c.json(
      {
        error: 'Unauthorized: invalid or missing Firebase ID token',
        code: 'UNAUTHORIZED',
      },
      401,
    );
  }

  const denied = await playtestAuthError(c, decoded.auth_time);
  if (denied) return denied;
  const session = writeSession(c);
  if (session === null) return c.json({ code: 'LEASE_REQUIRED' }, 403);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
  }

  const parsed = profileBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid profile update payload', code: 'INVALID_PAYLOAD' },
      400,
    );
  }

  try {
    const body = parsed.data;
    if (body.action === 'reroll') {
      const profile = await rerollPlayerCallsign(decoded.uid, session);
      if (session && session.round < observedRound) return c.json({ code: 'WORLD_GENERATION_MISMATCH' }, 409);
      updateCachedPlayerAppearance(
        profile.publicPlayerId,
        profile.displayName,
        profile.countryCode,
      );
      return c.json({ ok: true, profile });
    }

    const validatedCountry = normalizeValidatedCountryCode(body.countryCode);
    if (validatedCountry === 'invalid') {
      return c.json(
        { error: 'Unsupported country code', code: 'INVALID_COUNTRY' },
        400,
      );
    }

    const profile = await updatePlayerCountry(decoded.uid, validatedCountry, session);
    if (session && session.round < observedRound) return c.json({ code: 'WORLD_GENERATION_MISMATCH' }, 409);
    updateCachedPlayerAppearance(
      profile.publicPlayerId,
      profile.displayName,
      profile.countryCode,
    );
    return c.json({ ok: true, profile });
  } catch (err) {
    if (err instanceof SqlConnectError && decodeSettlementError(err.body)?.code === 'P0005') {
      return c.json({ error: 'Refresh DEEPER and preserve your save.', code: 'REFRESH_REQUIRED' }, 409);
    }
    if (err instanceof RerollCooldownError) {
      c.header('Retry-After', String(err.retryAfterSeconds));
      return c.json(
        {
          error: `Please wait ${err.retryAfterSeconds}s before rerolling your callsign.`,
          code: 'REROLL_COOLDOWN',
          retryAfterSeconds: err.retryAfterSeconds,
        },
        429,
      );
    }
    if (playtestEnabled) return playtestWriteError(c, err);
    if (err instanceof SqlConnectError) {
      console.error('[POST /api/profile] SQL Connect error:', err.status, err.body);
      return c.json(
        { error: 'Could not update profile right now.', code: 'UPSTREAM_ERROR' },
        502,
      );
    }
    console.error('[POST /api/profile] Unexpected error:', err);
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500);
  }
});

// Public community endpoint with lazy 15m leaderboard + 60s activity caching
app.get('/api/community', async (c) => {
  const view = c.req.query('view');

  try {
    if (view === 'activity') {
      const activity = await getCachedRecentActivity(fetchRecentActivity);
      return c.json({
        recentActivity: activity.data.recentActivity,
        activityUpdatedAt: activity.data.updatedAt,
        stale: activity.stale,
      });
    }

    const [leaderboard, activity] = await Promise.all([
      getCachedLeaderboard(fetchCommunityLeaderboard),
      getCachedRecentActivity(fetchRecentActivity),
    ]);

    return c.json({
      leaderboard: leaderboard.data.leaderboard,
      totalUniqueDiggers: leaderboard.data.totalUniqueDiggers,
      recentActivity: activity.data.recentActivity,
      leaderboardUpdatedAt: leaderboard.data.updatedAt,
      activityUpdatedAt: activity.data.updatedAt,
      stale: leaderboard.stale || activity.stale,
    });
  } catch (err) {
    if (err instanceof SqlConnectError) {
      console.error('[GET /api/community] SQL Connect error:', err.status, err.body);
      return c.json(
        {
          error: 'Community data is temporarily unavailable.',
          code: 'UPSTREAM_ERROR',
        },
        502,
      );
    }
    console.error('[GET /api/community] Unexpected error:', err);
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500);
  }
});

// Local clients must use Vite, never a previously built production bundle.
if (localPostgrest) {
  app.all('*', (c) => c.notFound());
}

const indexHtmlPath = resolve(process.cwd(), 'dist/client/index.html');
function serveIndex(c: Context) {
  try {
    const html = readFileSync(indexHtmlPath, 'utf-8');
    if (!playtestEnabled) return c.html(html);
    c.header('Cache-Control', 'no-store');
    if (!html.includes('<head>')) return c.text('Playtest unavailable', 503);
    return c.html(html.replace('<head>', '<head><meta name="deeper-playtest" content="enabled">'));
  } catch {
    return c.text('Frontend build not found. Run npm run build.', 503);
  }
}

// Set the runtime marker on the document and all SPA fallbacks. Vite
// handles local HTML separately. Disabled builds retain normal static serving.
const assets = serveStatic({ root: './dist/client' });
if (playtestEnabled && !localPostgrest) {
  app.get('/', serveIndex);
  app.get('/index.html', serveIndex);
  // serveStatic also handles form POSTs by default. Never let a non-GET
  // navigation retrieve an unmarked copy of the index in playtest mode.
  app.get('*', assets);
} else {
  app.use('*', assets);
}
app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404);
  }
  return serveIndex(c);
});

const port = Number(process.env.PORT) || 8080;
const hostname = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`DEEPER server listening on http://localhost:${port}`);
});
