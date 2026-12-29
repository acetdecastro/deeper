import { beforeEach, expect, it, vi } from 'vitest';
import examples from '../docs/settlement/examples.json';
import { expeditionRoutes } from '../server/expedition';
import { expeditionRpc, SqlConnectError } from '../server/sqlConnect';

vi.mock('../server/auth.js', () => ({ verifyBearerToken: async () => ({ uid: 'private' }) }));
vi.mock('../server/sqlConnect.js', () => ({
  expeditionRpc: vi.fn(),
  SqlConnectError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly body: string,
    ) {
      super(message);
    }
  },
}));

const rpc = vi.mocked(expeditionRpc);
beforeEach(() => {
  rpc.mockReset();
});
const routes = () => expeditionRoutes(() => ({ allowed: true, retryAfterSeconds: 0 }), 1000000);
const request = { method: 'POST', body: JSON.stringify(examples.requests.dig) };
const lookup = '/receipts?worldGeneration=2&submissionId=example';
const dig = examples.responses.dig;
// PostgREST supplies the immutable disposition. Hono derives claim metadata.
const partial = { ...dig.receipt };
Reflect.deleteProperty(partial, 'claimReason');
Reflect.deleteProperty(partial, 'claimStatus');
const held = { claimReason: 'ALLOWANCE_EXCEEDED', claimStatus: 'UNRESOLVED' };
const zero = {
  ...partial,
  appliedRawPower: 0,
  verifiedRawPower: 0,
  deferredRawPower: 12000,
  eventId: null,
  deltaTicks: '0',
};
const ordinary = {
  ...partial,
  appliedRawPower: 12000,
  verifiedRawPower: 12000,
  deferredRawPower: 0,
  claimId: null,
};
const terminal = { ...partial, appliedRawPower: 1, surplusRawPower: 4095, deltaTicks: '1' };
const closed = {
  ...dig.world,
  phase: 'closed',
  depthTicks: '3420404580352000',
  total_depth_meters: 6371000,
};
const next = { ...dig.world, worldGeneration: 3, depthTicks: '0', total_depth_meters: 0 };
const unresolved = { code: 'RECONCILE_BEFORE_RETRY' };

async function reconcile(response: Response) {
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual(unresolved);
}

it.each([
  ['wrong submission', { submissionId: 'another' }],
  ['wrong generation', { worldGeneration: 3 }],
  ['wrong balanced request', { requestedRawPower: 13000, deferredRawPower: 8904 }],
  ['positive with no ticks', { deltaTicks: '0' }],
  ['wrong contract', { contractVersion: 2 }],
  ['wrong kind', { kind: 'meters' }],
  ['incorrect verification', { verifiedRawPower: 4000 }],
  ['incorrect partition', { deferredRawPower: 7903 }],
  ['negative', { surplusRawPower: -1, verifiedRawPower: 4095, deferredRawPower: 7905 }],
  ['fractional', { appliedRawPower: 4095.5, surplusRawPower: 0.5 }],
  ['missing event', { eventId: null }],
  ['malformed event', { eventId: 'private' }],
  ['zero with event', { ...zero, eventId: partial.eventId }],
  ['zero with ticks', { ...zero, deltaTicks: '1' }],
  [
    'surplus without excavation',
    { ...zero, surplusRawPower: 1, verifiedRawPower: 1, deferredRawPower: 11999 },
  ],
  ['terminal surplus on an open expedition', terminal],
  ['missing claim', { claimId: null }],
  ['malformed claim', { claimId: 'private' }],
  ['unnecessary claim', { ...ordinary, claimId: partial.claimId }],
  ['zero sequence', { receiptRevision: '0' }],
  ['revision overflow', { receiptRevision: '9223372036854775808' }],
  ['invalid time', { settledMs: '-1' }],
  ['time overflow', { settledMs: '9223372036854775808' }],
  ['more than a meter per raw', { deltaTicks: String(4096n * 536870912n + 1n) }],
] as const)('reconciles %s', async (_, change) => {
  rpc.mockResolvedValueOnce({ ...dig, receipt: { ...partial, ...change } });
  await reconcile(await routes().request('/dig', request));
});

it.each(['00', '1.2', '1e3', '+1', ' 1', '-1', 1, null, '9223372036854775808'])(
  'rejects invalid ticks %j on every receipt surface',
  async (deltaTicks) => {
    const receipt = { ...partial, deltaTicks };
    const app = routes();
    rpc.mockResolvedValueOnce({ ...dig, receipt });
    await reconcile(await app.request('/dig', request));
    rpc.mockResolvedValueOnce({ ...dig, receipt, receiptPhase: 'open' });
    await reconcile(await app.request(lookup));
    rpc.mockResolvedValueOnce({ ...dig, receipts: [partial, receipt] });
    await reconcile(await app.request('/history'));
  },
);

it.each([null, undefined, {}, 'private'])(
  'reconciles absent or malformed POST receipt %j',
  async (receipt) => {
    rpc.mockResolvedValueOnce({ ...dig, receipt });
    await reconcile(await routes().request('/dig', request));
  },
);

it.each([
  [3, 'another'],
  [2, 'another'],
  [3, 'example'],
])('checks the lookup key %i/%s independently of the world', async (generation, id) => {
  rpc.mockResolvedValueOnce({ ...dig, receipt: partial, receiptPhase: 'open' });
  await reconcile(
    await routes().request(`/receipts?worldGeneration=${generation}&submissionId=${id}`),
  );
});

it('distinguishes an explicit owner miss from a missing lookup field', async () => {
  const app = routes();
  const empty = { ...dig, receiptPhase: 'open', receipt: undefined };
  rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ ...empty, receipt: null });
  await reconcile(await app.request(lookup));
  expect((await app.request(lookup)).status).toBe(404);
});

it.each([
  ['ordinary', ordinary, dig.world, false],
  ['zero', zero, dig.world, false],
  ['partial', partial, dig.world, false],
  ['terminal surplus', terminal, closed, false],
  ['closure replay', partial, closed, true],
  ['archived replay', terminal, next, true],
] as const)(
  'projects a valid %s with exact claim semantics',
  async (_, receipt, world, alreadyApplied) => {
    rpc.mockResolvedValueOnce({ ...dig, world, receipt, alreadyApplied });
    const res = await routes().request('/dig', request);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ...dig,
      world,
      alreadyApplied,
      receipt: {
        ...receipt,
        ...(receipt.deferredRawPower ? held : { claimReason: null, claimStatus: null }),
      },
    });
  },
);

it('recovers the original receipt after a bad ACK without contaminating the revision fence', async () => {
  const app = routes();
  rpc
    .mockResolvedValueOnce({
      ...dig,
      world: { ...next, worldGeneration: 99 },
      receipt: { ...partial, submissionId: 'other' },
    })
    .mockResolvedValueOnce({ world: next })
    .mockResolvedValueOnce({
      ...dig,
      world: next,
      receipt: partial,
      receiptPhase: 'archived',
      budget: null,
      profile: { ...dig.profile, accountRevision: '91' },
    });
  await reconcile(await app.request('/dig', request));
  expect((await app.request('/world')).status).toBe(200);
  const response = await app.request(lookup);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    world: next,
    receipt: { ...partial, ...held },
    receiptPhase: 'archived',
    profile: { accountRevision: '91' },
    budget: null,
  });
  expect(rpc).toHaveBeenLastCalledWith('read_v1', {
    p_view: 'receipts',
    p_uid: 'private',
    p_generation: 2,
    p_id: 'example',
  });
});

it('derives owner history from immutable fields and strips private extras', async () => {
  const second = { ...ordinary, submissionId: 'other', receiptRevision: '9007199254740993' };
  rpc.mockResolvedValueOnce({
    ...dig,
    world: next,
    receipts: [second, { ...partial, uid: 'private', claimStatus: 'REDEEMED' }],
  });
  const response = await routes().request('/history');
  expect(response.status).toBe(200);
  expect((await response.json()).receipts).toEqual([
    { ...second, claimReason: null, claimStatus: null },
    { ...partial, ...held },
  ]);
});

it('rejects a malformed history entry even alongside a valid one', async () => {
  rpc.mockResolvedValueOnce({
    ...dig,
    receipts: [
      { ...partial, receiptRevision: '2', submissionId: 'other' },
      { ...partial, deltaTicks: '0' },
    ],
  });
  await reconcile(await routes().request('/history'));
});

it('keeps claim state and recovery keys out of community data', async () => {
  const shared = examples.responses.community;
  const extra = {
    ...held,
    claimId: partial.claimId,
    uid: 'private',
    submissionId: 'private',
    budget: dig.budget,
  };
  rpc.mockResolvedValueOnce({
    ...shared,
    ...extra,
    world: { ...shared.world, ...extra },
    recentActivity: shared.recentActivity.map((row) => ({ ...row, ...extra })),
  });
  expect(await (await routes().request('/community')).json()).toEqual(shared);
});

const envelope = (code: string, message: string) =>
  JSON.stringify({ code, message, hint: 'private', details: null });
it.each([
  [
    'generation like SQLSTATE',
    envelope('P0005', 'REFRESH_REQUIRED:23505'),
    409,
    { code: 'WORLD_GENERATION_MISMATCH', currentWorldGeneration: 23505 },
  ],
  [
    'generation',
    envelope('P0005', 'REFRESH_REQUIRED:42'),
    409,
    { code: 'WORLD_GENERATION_MISMATCH', currentWorldGeneration: 42 },
  ],
  ['submission conflict', envelope('23505', 'Conflict'), 409, { code: 'DUPLICATE_SUBMISSION' }],
  ['closed', envelope('P0006', 'Closed'), 409, { code: 'EXCAVATION_COMPLETE' }],
  ['paused', envelope('P0007', 'Paused'), 503, { code: 'ADMISSION_PAUSED' }],
] as const)('classifies %s', async (_, body, status, payload) => {
  rpc.mockRejectedValueOnce(new SqlConnectError('private', 400, body));
  const response = await routes().request('/dig', request);
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(payload);
});

it.each([
  ...['23505', 'P0004', 'P0005', 'P0006', 'P0007', 'other'].map((s) =>
    envelope('XX000', 'private ' + s),
  ),
  envelope('23505', 'duplicate key value violates unique constraint "private"'),
  envelope('P0005', 'REFRESH_REQUIRED:2147483648'),
  envelope('P0005', 'private REFRESH_REQUIRED:3'),
  '{"message":"Conflict","details":"23505","hint":"P0004"}',
  'not JSON 23505',
  '',
  'null',
  '[]',
])('preserves unresolved status for %s', async (body) => {
  rpc.mockRejectedValueOnce(new SqlConnectError('private', 409, body));
  const response = await routes().request('/dig', request);
  await reconcile(response);
  expect(response.headers.has('Retry-After')).toBe(false);
});

it.each([17, 61])('returns the validated reroll delay of %i seconds', async (seconds) => {
  const edit = {
    method: 'POST',
    body: JSON.stringify({ contractVersion: 1, worldGeneration: 2, action: 'reroll' }),
  };
  rpc.mockRejectedValueOnce(
    new SqlConnectError('private', 400, envelope('P0004', `REROLL_COOLDOWN:${seconds}`)),
  );
  const res = await routes().request('/profile', edit);
  expect(res.status).toBe(429);
  expect(res.headers.get('Retry-After')).toBe(String(seconds));
  expect(await res.json()).toEqual({ code: 'REROLL_COOLDOWN' });
});

it('rejects a false terminal disposition on lookup and history but accepts an archived one', async () => {
  const app = routes();
  rpc
    .mockResolvedValueOnce({ ...dig, receipt: terminal, receiptPhase: 'open' })
    .mockResolvedValueOnce({ ...dig, receipts: [terminal] })
    .mockResolvedValueOnce({ ...dig, world: next, receipts: [terminal] });
  await reconcile(await app.request(lookup));
  await reconcile(await app.request('/history'));
  const result = await app.request('/history');
  expect(result.status).toBe(200);
  expect((await result.json()).receipts).toEqual([{ ...terminal, ...held }]);
});

it('does not turn a read failure into a definitive write conflict', async () => {
  rpc.mockRejectedValueOnce(new SqlConnectError('private', 409, envelope('23505', 'Conflict')));
  await reconcile(await routes().request(lookup));
});

it.each(['REROLL_COOLDOWN:0', 'REROLL_COOLDOWN:2147483648', 'REROLL_COOLDOWN:17 private'])(
  'does not invent a retry delay for %s',
  async (message) => {
    rpc.mockRejectedValueOnce(new SqlConnectError('private', 500, envelope('P0004', message)));
    const result = await routes().request('/profile', {
      method: 'POST',
      body: JSON.stringify({ contractVersion: 1, worldGeneration: 2, action: 'reroll' }),
    });
    await reconcile(result);
    expect(result.headers.has('Retry-After')).toBe(false);
  },
);
