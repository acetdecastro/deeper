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
  recordDig,
} from './sqlConnect.js';
import { getCachedWorldState, setCachedWorldState } from './worldCache.js';

export const MAX_DIG_BATCH_METERS = Number(process.env.MAX_DIG_BATCH_METERS) || 10_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;

const app = new Hono();

const digBodySchema = z.object({
  submissionId: z.string().trim().min(1).max(128),
  deltaMeters: z
    .number()
    .finite()
    .int()
    .min(1)
    .max(MAX_DIG_BATCH_METERS)
    .refine((n) => Number.isSafeInteger(n), 'deltaMeters must be a safe integer'),
});

// Conservative lazy in-memory per-UID rate limiter (no background timers)
const digTimestampsByUid = new Map<string, number[]>();

function checkDigRateLimit(uid: string, now: number = Date.now()): boolean {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (digTimestampsByUid.get(uid) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    digTimestampsByUid.set(uid, recent);
    return false;
  }
  recent.push(now);
  digTimestampsByUid.set(uid, recent);

  // Lazy bounded eviction to prevent unbounded memory growth
  if (digTimestampsByUid.size > 1000) {
    for (const [key, timestamps] of digTimestampsByUid) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
        digTimestampsByUid.delete(key);
      }
    }
  }
  return true;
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
          error: err.message,
          upstreamStatus: err.status,
          detail: err.body,
        },
        502,
      );
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[GET /api/world] Unexpected error:', err);
    return c.json({ error: message }, 500);
  }
});

app.post('/api/dig', async (c) => {
  const decoded = await verifyBearerToken(c.req.header('authorization'));
  if (!decoded) {
    return c.json({ error: 'Unauthorized: invalid or missing Firebase ID token' }, 401);
  }

  if (!checkDigRateLimit(decoded.uid)) {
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
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = digBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid request body', issues: parsed.error.issues },
      400,
    );
  }

  const { submissionId, deltaMeters } = parsed.data;

  try {
    const result = await recordDig(submissionId, decoded.uid, deltaMeters);
    setCachedWorldState(result.world);
    return c.json({
      ok: true,
      submissionId,
      playerUid: decoded.uid,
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
          submissionId,
        },
        409,
      );
    }
    if (err instanceof SqlConnectError) {
      console.error('[POST /api/dig] SQL Connect error:', err.status, err.body);
      return c.json(
        {
          error: err.message,
          upstreamStatus: err.status,
          detail: err.body,
        },
        502,
      );
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[POST /api/dig] Unexpected error:', err);
    return c.json({ error: message }, 500);
  }
});

// Serve built Vite static files from dist/client
app.use('*', serveStatic({ root: './dist/client' }));

// SPA fallback for non-API routes
const indexHtmlPath = resolve(process.cwd(), 'dist/client/index.html');
app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found' }, 404);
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
