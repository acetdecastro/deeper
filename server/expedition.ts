import { Hono } from 'hono';
import { z } from 'zod';
import { verifyBearerToken } from './auth.js';
import { normalizeValidatedCountryCode } from './countries.js';
import { decodeSettlementError } from './settlementError.js';
import { expeditionRpc, SqlConnectError } from './sqlConnect.js';

const decimal = z.string().regex(/^(0|[1-9]\d*)$/);
const generation = z.number().int().positive().max(2147483647);
const submissionId = z
  .string()
  .min(1)
  .max(128)
  .refine((s) => s.trim() === s && !s.includes('\0'));
const version = { contractVersion: z.literal(1), worldGeneration: generation };
const appearance = {
  publicPlayerId: z.string().uuid(),
  displayName: z.string(),
  countryCode: z.string().nullable(),
};
const world = z.object({
  id: z.literal('earth'),
  worldGeneration: generation,
  contractVersion: z.union([z.literal(0), z.literal(1)]),
  depthTicks: decimal,
  total_depth_meters: z.number().int(),
  worldRevision: decimal,
  phase: z.enum(['open', 'closed']),
  updated_at: z.string(),
});
const shared = z.object({ world });
const community = shared.extend({
  totalUniqueDiggers: decimal,
  leaderboard: z.array(z.object({ ...appearance, rank: decimal, expeditionDigPower: decimal })),
  recentActivity: z.array(
    z.object({
      ...appearance,
      eventId: z.string().uuid(),
      appliedDigPower: z.number().int(),
      settledMs: decimal,
    }),
  ),
});
const personal = shared.extend({
  profile: z
    .object({
      ...appearance,
      accountRevision: decimal,
      historicalMeters: decimal,
      positiveSessions: decimal,
      lifetimeDigPower: decimal,
      expeditionDigPower: decimal,
      rerollCooldownSeconds: z.number().int(),
    })
    .nullable(),
  budget: z
    .object({
      manual: z.number().nonnegative(),
      rig: z.number().nonnegative(),
      creditAt: z.string(),
      revision: decimal,
      verified: decimal,
    })
    .nullable(),
});
const amount = z.number().int().min(0).max(1000000);
// Keep the wire representation lossless, including revisions above 2^53.
const ledgerDecimal = decimal.max(19).refine((s) => s.length < 19 || s <= '9223372036854775807');
const receipt = z
  .object({
    ...version,
    submissionId,
    kind: z.literal('raw'),
    requestedRawPower: amount.positive(),
    appliedRawPower: amount,
    deferredRawPower: amount,
    surplusRawPower: amount,
    verifiedRawPower: amount,
    eventId: z.string().uuid().nullable(),
    claimId: z.string().uuid().nullable(),
    deltaTicks: ledgerDecimal,
    settledMs: ledgerDecimal,
    receiptRevision: ledgerDecimal.refine((s) => s !== '0'),
  })
  .refine(
    (r) =>
      r.verifiedRawPower === r.appliedRawPower + r.surplusRawPower &&
      r.requestedRawPower === r.verifiedRawPower + r.deferredRawPower &&
      !!r.claimId === !!r.deferredRawPower &&
      !!r.eventId === !!r.appliedRawPower &&
      r.appliedRawPower > 0 === (r.deltaTicks !== '0') &&
      (r.appliedRawPower > 0 || r.surplusRawPower === 0),
  )
  .transform((r, ctx) => {
    // At least one raw per meter, before boundary clipping. Convert only validated integers.
    if (BigInt(r.deltaTicks) > BigInt(r.appliedRawPower) * 536870912n) {
      ctx.addIssue({
        code: 'custom',
        path: ['deltaTicks'],
        message: 'Impossible geological yield',
      });
      return z.NEVER;
    }
    return {
      ...r,
      claimReason: r.deferredRawPower ? ('ALLOWANCE_EXCEEDED' as const) : null,
      claimStatus: r.deferredRawPower ? ('UNRESOLVED' as const) : null,
    };
  });

// Only the final excavated tick can produce surplus. After rollover the
// accompanying world no longer describes that expedition.
function validSurplus(r: z.infer<typeof receipt>, w: z.infer<typeof world>) {
  return !r.surplusRawPower || r.worldGeneration < w.worldGeneration || w.phase === 'closed';
}

const responses = {
  world: shared,
  community,
  profile: personal,
  receipts: personal.extend({
    receipt: receipt.nullable(),
    receiptPhase: z.enum(['open', 'closed', 'archived']),
  }),
  history: personal
    .extend({ receipts: z.array(receipt).max(50) })
    .refine(({ receipts, world }) => receipts.every((r) => validSurplus(r, world))),
  dig: personal.extend({ receipt, alreadyApplied: z.boolean() }),
};
const edit = z.discriminatedUnion('action', [
  z
    .object({
      ...version,
      action: z.literal('set_country'),
      countryCode: z.string().max(8).nullable(),
    })
    .strict(),
  z.object({ ...version, action: z.literal('reroll') }).strict(),
]);

// No cached v1 payloads. Reject a late read racing a known commit. Always
// deliver immutable receipts, even when their separate snapshots are older.
export class RevisionFence {
  private generation = 0;
  private revision = 0n;
  observe(w: Pick<z.infer<typeof world>, 'worldGeneration' | 'worldRevision'>) {
    const n = BigInt(w.worldRevision);
    if (
      w.worldGeneration < this.generation ||
      (w.worldGeneration === this.generation && n < this.revision)
    )
      return false;
    this.generation = w.worldGeneration;
    this.revision = n;
    return true;
  }
}

type Limit = (uid: string) => { allowed: boolean; retryAfterSeconds: number };
export function expeditionRoutes(limit: Limit, maxRaw: number) {
  const api = new Hono();
  const fence = new RevisionFence();
  const dig = z
    .object({
      ...version,
      submissionId,
      rawPower: amount.positive().max(Math.min(maxRaw, 1000000)),
    })
    .strict();
  api.all('/:view', async (c) => {
    c.header('Cache-Control', 'no-store');
    const view = c.req.param('view');
    const post = c.req.method === 'POST';
    if (
      !Object.hasOwn(responses, view) ||
      (post ? !['profile', 'dig'].includes(view) : c.req.method !== 'GET' || view === 'dig')
    )
      return c.notFound();
    const isPublic = view === 'world' || view === 'community';
    const user = isPublic ? null : await verifyBearerToken(c.req.header('authorization'));
    if (!isPublic && !user) return c.json({ code: 'UNAUTHORIZED' }, 401);
    if (view === 'dig' && user) {
      const status = limit(user.uid);
      if (!status.allowed) {
        c.header('Retry-After', String(status.retryAfterSeconds));
        return c.json({ code: 'RATE_LIMITED' }, 429);
      }
    }
    const invalid = () => c.json({ code: 'INVALID_PAYLOAD' }, 400);
    const unresolved = () => c.json({ code: 'RECONCILE_BEFORE_RETRY' }, 503);
    let reroll = false;
    try {
      let data: unknown;
      let expected:
        | { submissionId: string; worldGeneration: number; rawPower?: number }
        | undefined;
      if (post && user) {
        const body: unknown = await c.req.json().catch(() => null);
        if (
          body &&
          typeof body === 'object' &&
          'contractVersion' in body &&
          body.contractVersion !== 1
        )
          return c.json({ code: 'REFRESH_REQUIRED' }, 426);
        if (view === 'dig') {
          const parsed = dig.safeParse(body);
          if (!parsed.success) return invalid();
          const x = parsed.data;
          expected = x;
          data = await expeditionRpc('settle_v1', {
            p_uid: user.uid,
            p_generation: x.worldGeneration,
            p_id: x.submissionId,
            p_raw: x.rawPower,
            p_auth: user.auth_time ?? null,
          });
        } else {
          const parsed = edit.safeParse(body);
          if (!parsed.success) return invalid();
          const x = parsed.data;
          reroll = x.action === 'reroll';
          const country =
            x.action === 'set_country' ? normalizeValidatedCountryCode(x.countryCode) : null;
          if (country === 'invalid') return invalid();
          data = await expeditionRpc('edit_v1', {
            p_uid: user.uid,
            p_generation: x.worldGeneration,
            p_action: x.action,
            p_country: country,
          });
        }
      } else {
        const args: Record<string, unknown> = { p_view: view, p_uid: user?.uid ?? null };
        if (view === 'receipts') {
          const id = submissionId.safeParse(c.req.query('submissionId'));
          const g = generation.safeParse(Number(c.req.query('worldGeneration')));
          if (!id.success || !g.success) return invalid();
          expected = { submissionId: id.data, worldGeneration: g.data };
          args.p_id = id.data;
          args.p_generation = g.data;
        }
        const before = c.req.query('before');
        if (view === 'history' && before !== undefined) {
          if (!ledgerDecimal.safeParse(before).success) return invalid();
          args.p_before = before;
        }
        data = await expeditionRpc('read_v1', args);
      }
      let result;
      // Version 1 and kind raw are fixed by the schemas. Bind the remaining
      // fields to the request, never to the current (possibly newer) snapshot.
      if (expected) {
        result = (view === 'dig' ? responses.dig : responses.receipts).parse(data);
        const r = result.receipt;
        if (
          r &&
          (!validSurplus(r, result.world) ||
            r.submissionId !== expected.submissionId ||
            r.worldGeneration !== expected.worldGeneration ||
            (expected.rawPower !== undefined && r.requestedRawPower !== expected.rawPower))
        )
          return unresolved();
      } else {
        result = responses[view as keyof typeof responses].parse(data);
      }
      if (!fence.observe(result.world) && !post && view !== 'receipts' && view !== 'history')
        return c.json({ code: 'STALE_SNAPSHOT' }, 503);
      if ('receipt' in result && !result.receipt) return c.json({ code: 'NOT_FOUND' }, 404);
      return c.json(result);
    } catch (e) {
      if (post && e instanceof SqlConnectError) {
        const error = decodeSettlementError(e.body);
        if (error?.code === '23505' && view === 'dig')
          return c.json({ code: 'DUPLICATE_SUBMISSION' }, 409);
        if (error?.code === 'P0005' && error.generation !== null)
          return c.json(
            { code: 'WORLD_GENERATION_MISMATCH', currentWorldGeneration: error.generation },
            409,
          );
        if (error?.code === 'P0006' && view === 'dig')
          return c.json({ code: 'EXCAVATION_COMPLETE' }, 409);
        if (error?.code === 'P0007') return c.json({ code: 'ADMISSION_PAUSED' }, 503);
        if (error?.code === 'P0004' && reroll) {
          c.header('Retry-After', String(error.seconds));
          return c.json({ code: 'REROLL_COOLDOWN' }, 429);
        }
      }
      return unresolved();
    }
  });
  return api;
}
