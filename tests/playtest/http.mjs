// Run via verify.sh http. Each phase owns both Hono processes. No external calls.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

const first = 18873,
  second = 18874;
const processes = new Map();

const launch = ['--import', 'tsx', 'server/index.ts'];
const local = {
  PATH: process.env.PATH,
  NODE_ENV: 'development',
  FIREBASE_PROJECT_ID: 'demo-deeper',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  USE_LOCAL_DATABASE: 'true',
  POSTGREST_URL: 'http://127.0.0.1:3001',
};

async function start(port, enabled, config = {}) {
  const child = spawn(process.execPath, launch, {
    env: {
      ...local,
      PORT: String(port),
      ...(enabled && { DEEPER_PLAYTEST_ENABLED: 'true' }),
      ...config,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  processes.set(port, child);
  const [line] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
  assert.match(String(line), /listening/);
}

async function stop(port) {
  const child = processes.get(port);
  if (child.exitCode === null && child.kill()) await once(child, 'exit');
  processes.delete(port);
}

async function identity(guest) {
  const link = guest && {
    idToken: guest.idToken,
    requestUri: 'http://127.0.0.1',
    postBody: new URLSearchParams({
      providerId: 'google.com',
      id_token: JSON.stringify({
        sub: 'link-test',
        email: 'test@example.invalid',
        email_verified: true,
      }),
    }).toString(),
  };
  const method = link ? 'signInWithIdp' : 'signUp';
  const res = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:' +
      method +
      '?key=demo-api-key',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ ...link, returnSecureToken: true }),
    },
  );
  assert.equal(res.status, 200);
  const user = await res.json();
  assert.ok(user.localId && user.idToken);
  if (link) assert.ok(guest.localId === user.localId);
  return { ...user, sessionId: guest?.sessionId ?? randomUUID() };
}

async function request(port, path, owner, body, status = 200, sessionId) {
  const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'X-Deeper-Generation': '1',
      ...(owner && { Authorization: 'Bearer ' + owner.idToken }),
      ...(sessionId && { 'X-Deeper-Session': sessionId }),
    },
  });
  assert.equal(res.status, status, path + ' expected ' + status + ' got ' + res.status);
  if (status === 404) return;
  if (path === 'playtest') assert.equal(res.headers.get('Cache-Control'), 'no-store');
  if (status === 429) assert.ok(Number(res.headers.get('Retry-After')) > 0);
  return res.json();
}

async function lease(port, user, action, status = 200, previousSessionId) {
  const ack = await request(
    port,
    'playtest',
    user,
    { action, sessionId: user.sessionId, previousSessionId },
    status,
  );
  if (status === 200)
    assert.deepEqual(ack, action === 'release' ? { ok: true } : { ok: true, leaseMs: 90_000 });
  if (status === 429) assert.deepEqual(ack, { code: 'MINE_FULL', maxPlayers: 100 });
  return ack;
}

const country = { action: 'set_country', countryCode: 'PH' };
const offer = { submissionId: 'offer', rawPower: 10 };
const requirement = { code: 'LEASE_REQUIRED' };
const outage = { code: 'ADMISSION_UNAVAILABLE' };

async function legacy() {
  for (const config of [
    { DEEPER_PLAYTEST_ENABLED: 'yes' },
    { DEEPER_PLAYTEST_MAX_PLAYERS: '101' },
  ]) {
    const child = spawnSync(process.execPath, launch, {
      encoding: 'utf8',
      timeout: 10000,
      env: { ...local, PORT: String(first), DEEPER_PLAYTEST_ENABLED: 'true', ...config },
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /DEEPER_PLAYTEST_/);
  }
  await start(first, false, { DEEPER_PLAYTEST_FEEDBACK_URL: 'https://example.invalid/feedback' });
  const miner = await identity();
  assert.deepEqual(await request(first, 'playtest'), {
    enabled: false,
    maxPlayers: 100,
    feedbackUrl: null,
  });
  await lease(first, miner, 'acquire', 404);
  const legacyOffer = { ...offer, submissionId: 'legacy' };
  assert.equal((await request(first, 'dig', miner, legacyOffer)).acceptedDeltaMeters, 10);
  assert.equal((await request(first, 'dig', miner, legacyOffer)).alreadyApplied, true);
  await request(first, 'profile', miner, country);
  await request(first, 'v1/world', null, null, 404);
  await stop(first);
  // Enable the guard without the additive SQL. No fallthrough to legacy writes.
  await start(second, true, {
    DEEPER_PLAYTEST_MAX_PLAYERS: '7',
    DEEPER_PLAYTEST_FEEDBACK_URL: 'http://example.invalid',
  });
  assert.deepEqual(await request(second, 'playtest', null, null, 503), outage);
  assert.deepEqual(await lease(second, miner, 'acquire', 503), outage);
  assert.deepEqual(await request(second, 'dig', miner, offer, 503, miner.sessionId), outage);
  assert.deepEqual(await request(second, 'profile', miner, country, 503, miner.sessionId), outage);
  assert.equal((await request(second, 'world')).total_depth_meters, 10);
  console.log(
    'Legacy-only schema passed with guard off. Missing admission backend failed closed with 503.',
  );
}

async function admitted() {
  const feedbackUrl = 'https://forms.gle/1fZ1DK71aHZmdud2A';
  await Promise.all([
    start(first, true),
    start(second, true, { DEEPER_PLAYTEST_FEEDBACK_URL: feedbackUrl }),
  ]);
  assert.deepEqual(await request(second, 'playtest'), {
    enabled: true,
    worldGeneration: 1,
    maxPlayers: 100,
    feedbackUrl,
  });
  assert.deepEqual(await request(first, 'playtest'), {
    enabled: true,
    worldGeneration: 1,
    maxPlayers: 100,
    feedbackUrl,
  });
  await request(first, 'v1/world', null, null, 404);
  await request(first, 'playtest', null, { action: 'acquire', sessionId: randomUUID() }, 401);
  // Issue tokens in batches separately from the timed admission requests.
  const miners = [];
  for (let i = 0; i < 10; i++)
    miners.push(...(await Promise.all(Array.from({ length: 10 }, () => identity()))));
  const a = miners[0],
    b = miners[1],
    extra = await identity();
  await request(
    first,
    'playtest',
    a,
    { action: 'acquire', sessionId: a.sessionId, uid: 'client' },
    400,
  );
  await request(first, 'playtest', a, { action: 'acquire', sessionId: 'bad' }, 400);
  assert.deepEqual(await request(first, 'dig', a, offer, 403), requirement);
  assert.deepEqual(await request(first, 'dig', a, offer, 403, a.sessionId), requirement);
  assert.deepEqual(await request(first, 'profile', a, country, 403), requirement);
  assert.deepEqual(await request(first, 'profile', a, country, 403, a.sessionId), requirement);
  const startMs = performance.now();
  await Promise.all(miners.map((m, i) => lease(i % 2 ? first : second, m, 'acquire')));
  console.log(
    '100 anonymous admissions across two Hono instances in',
    Math.round(performance.now() - startMs),
    'ms',
  );
  await lease(first, extra, 'acquire', 429);
  await lease(second, a, 'acquire');
  await Promise.all([lease(first, a, 'renew'), lease(second, a, 'renew')]);
  assert.deepEqual(await request(first, 'dig', a, offer, 403, b.sessionId), requirement);
  assert.deepEqual(
    await request(first, 'dig', a, { submissionId: 'meters', deltaMeters: 1 }, 403, b.sessionId),
    requirement,
  );
  assert.deepEqual(
    await request(second, 'profile', a, { action: 'reroll' }, 403, b.sessionId),
    requirement,
  );
  assert.deepEqual(await request(first, 'dig', extra, offer, 403, extra.sessionId), requirement);
  const settled = await request(first, 'dig', a, offer, 200, a.sessionId);
  assert.equal(settled.acceptedDeltaMeters, 10);
  assert.equal(settled.alreadyApplied, false);
  await stop(first);
  await start(first, true);
  await lease(first, extra, 'acquire', 429);
  await lease(first, a, 'renew');
  assert.equal((await request(first, 'dig', a, offer, 200, a.sessionId)).alreadyApplied, true);
  assert.equal(
    (await request(first, 'dig', a, { ...offer, rawPower: 11 }, 409, a.sessionId)).code,
    'DUPLICATE_SUBMISSION',
  );
  console.log(
    'Player 101 denied. Direct writes gated on UID and session. Restart, renewal and receipt replay passed.',
  );
  const linked = await identity(a);
  await lease(second, linked, 'renew');
  const fresh = { ...linked, sessionId: randomUUID() };
  assert.deepEqual(await lease(first, fresh, 'acquire', 409), { code: 'SESSION_ACTIVE' });
  await lease(first, fresh, 'acquire', 200, linked.sessionId);
  assert.deepEqual(await lease(second, linked, 'renew', 409), { code: 'LEASE_LOST' });
  await lease(first, linked, 'release');
  await lease(first, extra, 'acquire', 429);
  assert.deepEqual(await request(second, 'dig', linked, offer, 403, linked.sessionId), requirement);
  const profile = await request(first, 'profile', fresh, country, 200, fresh.sessionId);
  assert.equal(profile.profile.countryCode, 'PH');
  assert.equal(profile.profile.totalMeters, 10);
  await request(second, 'profile', fresh, { action: 'reroll' }, 200, fresh.sessionId);
  await request(second, 'profile', fresh, { action: 'reroll' }, 429, fresh.sessionId);
  await lease(second, fresh, 'release');
  await lease(first, fresh, 'release');
  assert.deepEqual(await request(second, 'dig', fresh, offer, 403, fresh.sessionId), requirement);
  await lease(second, extra, 'acquire');
  await lease(first, fresh, 'acquire', 429);
  console.log(
    'Guest-to-emulated Google link, refresh, fencing, stale release, country, reroll, release and reuse passed.',
  );
}

try {
  if (process.argv[2] === 'legacy') await legacy();
  else {
    assert.equal(process.argv[2], 'admitted');
    await admitted();
  }
} finally {
  await Promise.all([...processes.keys()].map(stop));
}
