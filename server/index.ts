import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { z } from 'zod';
import { verifyBearerToken } from './auth.js';
import {
  DuplicateSubmissionError,
  ExcavationCompleteError,
  SqlConnectError,
  fetchWorldState,
  recordDigLegacy,
  recordDigRaw,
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
        ? await recordDigRaw(payload.submissionId, decoded.uid, payload.rawPower)
        : await recordDigLegacy(
            payload.submissionId,
            decoded.uid,
            payload.deltaMeters,
          );

    setCachedWorldState(result.world);
    return c.json({
      ok: true,
      submissionId: payload.submissionId,
      playerUid: decoded.uid,
      acceptedRawPower: result.acceptedRawPower,
      acceptedDeltaMeters: result.acceptedDeltaMeters,
      alreadyApplied: result.alreadyApplied,
      world: result.world,
    });
  } catch (err) {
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

// Serve built Vite static files from dist/client
app.use('*', serveStatic({ root: './dist/client' }));

// SPA fallback for non-API routes
const indexHtmlPath = resolve(process.cwd(), 'dist/client/index.html');
app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404);
  }
  try {
    const html = readFileSync(indexHtmlPath, 'utf-8');
    return c.html(html);
  } catch {
    return c.text('Frontend build not found. Run npm run build.', 503);
  }
});

const port = Number(process.env.PORT) || 8080;
const hostname = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`DEEPER server listening on http://localhost:${port}`);
});
