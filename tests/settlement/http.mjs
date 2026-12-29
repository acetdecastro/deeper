import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const enabled = process.argv[2] === 'enabled';
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'development',
    PORT: '18873',
    FIREBASE_PROJECT_ID: 'demo-deeper',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    USE_LOCAL_DATABASE: 'true',
    POSTGREST_URL: 'http://127.0.0.1:3001',
    ...(enabled && { DEEPER_ECONOMY_V1: 'true' }),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
async function token(name) {
  const action = enabled && name === 'owner' ? 'signInWithPassword' : 'signUp';
  const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:'+
    action+'?key=demo-api-key', {
    method:'POST', redirect:'error',headers:{'content-type':'application/json'},
    body:JSON.stringify({email:name+'@example.invalid',password:process.env.DEMO_PASSWORD,returnSecureToken:true})
  });
  assert.equal(response.status,200);
  const data=await response.json();
  assert.ok(data.idToken);
  return data.idToken;
}
function expired(auth) {
  const [header,claims]=auth.split('.');
  const fields=JSON.parse(Buffer.from(claims,'base64url'));
  return header+'.'+Buffer.from(JSON.stringify({...fields,exp:1})).toString('base64url')+'.';
}
let a;
async function request(path, auth, body, status = 200) {
  const res = await fetch('http://127.0.0.1:18873/api/' + path, {
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    headers: auth ? { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' } : {},
  });
  const data = await res.json().catch(() => null);
  assert.equal(res.status, status, JSON.stringify(data));
  if (enabled && path.startsWith('v1/')) assert.equal(res.headers.get('cache-control'), 'no-store');
  if (status === 429) assert.ok(Number(res.headers.get('Retry-After')) > 0);
  return data;
}
const payload = {
  contractVersion: 1,
  worldGeneration: 2,
  submissionId: 'private-key',
  rawPower: 12000,
};
async function exercise() {
  const b = await token('second');
  await request('v1/profile', expired(a), null, 401);
  await request('v1/dig', null, payload, 401);
  for (const extra of [{ uid: 'x' }, { timestamp: 0 }, { rawPower: 1.5 }, { rawPower: 1000001 }])
    await request('v1/dig', a, { ...payload, ...extra }, 400);
  await request('v1/dig', a, { ...payload, contractVersion: 2 }, 426);
  await request('dig', a, { submissionId: 'legacy', rawPower: 1 }, 409);
  assert.equal(
    (await request('v1/dig', a, { ...payload, worldGeneration: 1 }, 409)).currentWorldGeneration,
    2,
  );
  assert.equal(
    (await request('dig', a, { submissionId: 'old', rawPower: 10 })).alreadyApplied,
    true,
  );
  await request('profile', b, { action: 'reroll' }, 409);
  const first = await request('v1/dig', a, payload);
  assert.equal(first.receipt.appliedRawPower, 4096);
  assert.equal(first.receipt.deferredRawPower, 7904);
  const lookup = 'v1/receipts?worldGeneration=2&submissionId=private-key';
  assert.deepEqual((await request(lookup, a)).receipt, first.receipt);
  assert.deepEqual(
    await request(lookup, b, null, 404),
    await request(lookup + '-absent', b, null, 404),
  );
  await request('v1/dig', b, payload, 409);
  const update = {
    contractVersion: 1,
    worldGeneration: 2,
    action: 'set_country',
    countryCode: 'ph',
  };
  await request('v1/profile', a, update);
  const edited = await request('v1/profile', a, {
    contractVersion: 1,
    worldGeneration: 2,
    action: 'reroll',
  });
  assert.equal(edited.profile.expeditionDigPower, '4096');
  await request('v1/profile', a, { contractVersion: 1, worldGeneration: 2, action: 'reroll' }, 429);
  const replay = await request('v1/dig', a, payload);
  assert.equal(replay.alreadyApplied, true);
  assert.deepEqual(replay.receipt, first.receipt);
  assert.equal(replay.profile.countryCode, 'PH');
  assert.deepEqual((await request('v1/history', a)).receipts, [first.receipt]);
  assert.deepEqual((await request('v1/history', b)).receipts, []);
  for (const path of ['world', 'community']) {
    const data = await request('v1/' + path);
    assert.doesNotMatch(
      JSON.stringify(data),
      /private-|claimId|budget|deferred|uid|receipt|auth|email/i,
    );
  }
  const actor = await token('throttled');
  for (let i = 0; i < 20; i++)
    await request('v1/dig', actor, { ...payload, submissionId: 'throttle', rawPower: 1 });
  await request('v1/dig', a, { ...payload, contractVersion: 2 }, 426);
  await request('dig', actor, { submissionId: 'other', rawPower: 1 }, 429);
  console.log(
    'Expired/missing auth, validation, legacy and generation fences, lookup, replay, privacy and shared throttle passed',
  );
  const users=await Promise.all(Array.from({length:8},(_,i)=>token('load-'+i)));
  const times = [];
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 8 }, async (_, i) => {
      const auth = users[i];
      for (let j = 0; j < 15; j++) {
        const t = performance.now();
        const ack = await request('v1/dig', auth, {
          ...payload,
          submissionId: i + '-' + j,
          rawPower: 10,
        });
        assert.equal(ack.receipt.appliedRawPower, 10);
        times.push(performance.now() - t);
      }
    }),
  );
  times.sort((x, y) => x - y);
  console.log(
    '120 HTTP commits, 1200 applied, TPS',
    120000 / (performance.now() - start),
    'ms p50/95/99',
    [59, 113, 118].map((i) => times[i]),
  );
}
try {
  const [line] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit')]);
  assert.match(String(line), /listening/);
  a = await token('owner');
  if (enabled) await exercise();
  else {
    await request('v1/world', null, null, 404);
    await request('v1/dig', a, payload, 404);
    await request('world');
    const legacy = await request('dig', a, { submissionId: 'old', rawPower: 10 });
    assert.equal(legacy.acceptedDeltaMeters, 10);
    assert.equal(
      (await request('profile', a, { action: 'set_country', countryCode: 'PH' })).profile
        .countryCode,
      'PH',
    );
    console.log('Default off passed');
  }
} finally {
  server.kill();
}
