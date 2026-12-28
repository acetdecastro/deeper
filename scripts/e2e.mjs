import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

assert.equal(process.env.NODE_ENV, 'development');
assert.equal(process.env.K_SERVICE, undefined);
assert.equal(process.env.FIREBASE_PROJECT_ID, 'demo-deeper');
assert.equal(process.env.POSTGREST_URL, 'http://127.0.0.1:3001');
const origin = 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
const errors = [];
mkdirSync('test-results', { recursive: true });
const shot = (page, name) => page.screenshot({ path: `test-results/${name}.png`, fullPage: true });
const dig = page => page.getByRole('button', { name: /^dig \+/i });
const saved = page => page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
const synced = page => page.waitForResponse(origin + '/api/dig').then(async response => {
  assert.equal(response.status(), 200, await response.text());
  return response.json();
});

async function miner() {
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install();
  const signup = page.waitForResponse(r => r.url().includes('/accounts:signUp?'));
  const profile = page.waitForResponse(origin + '/api/profile');
  await page.goto(origin);
  const { localId, idToken } = await (await signup).json();
  assert(localId && idToken);
  assert.equal((await profile).status(), 200);
  const headers = { authorization: 'Bearer ' + idToken };
  return { page, localId, headers };
}

try {
  const a = await miner();
  const b = await miner();
  assert.notEqual(a.localId, b.localId);
  const api = a.page.request;
  const backend = 'http://127.0.0.1:8787';
  assert.equal((await api.get(backend + '/', { maxRedirects: 0 })).status(), 404);
  if (existsSync('dist/client/index.html')) {
    assert.equal((await api.get(origin + '/dist/client/index.html')).status(), 403);
  }
  const profile = origin + '/api/profile';
  assert.equal((await api.get(profile, { headers: { authorization: 'Bearer invalid' } })).status(), 401);
  console.log('Two anonymous users and invalid token rejection passed');

  const p = a.page;
  await dig(p).click();
  await dig(p).evaluate(button => { for (let i = 1; i < 65; i++) button.click(); });
  const manual = synced(p);
  await p.getByRole('button', { name: /sync now/i }).first().click();
  const first = await manual;
  assert.equal(first.acceptedDeltaMeters, 65);
  const submit = rawPower => api.post(origin + '/api/dig', {
    headers: a.headers, data: { submissionId: first.submissionId, rawPower },
  });
  assert.equal((await (await submit(65)).json()).alreadyApplied, true);
  assert.equal((await submit(66)).status(), 409);
  await b.page.clock.fastForward(6000);
  await b.page.getByText('65 m', { exact: true }).first().waitFor();
  await dig(b.page).click();
  const auto = synced(b.page);
  await b.page.clock.fastForward(2000);
  await b.page.clock.fastForward(31000);
  const second = await auto;
  assert.equal(second.world.total_depth_meters, 66);
  await p.clock.fastForward(6000);
  await p.getByText('66 m', { exact: true }).first().waitFor();
  await shot(p, 'dig');
  console.log('Manual and scheduled sync, replay, conflict and shared depth passed');

  const community = await (await api.get(origin + '/api/community')).json();
  for (const miner of [first.player, second.player]) {
    assert(community.leaderboard.some(row => row.publicPlayerId === miner.publicPlayerId));
    assert(community.recentActivity.some(row => row.publicPlayerId === miner.publicPlayerId));
  }
  assert.equal((await (await api.get(profile, { headers: a.headers })).json()).profile.totalMeters, 65);
  await p.getByText('WORLD', { exact: true }).click();
  await p.getByText(second.player.displayName, { exact: true }).first().waitFor();
  await shot(p, 'world');
  await p.getByText('WORKSHOP', { exact: true }).click();
  const upgrade = p.getByRole('button', { name: /upgrade/i });
  await upgrade.nth(0).click();
  await upgrade.nth(1).click();
  await p.clock.fastForward(6000);
  const before = await saved(p);
  assert.equal(before.drillLevel, 1);
  assert.equal(before.droneLevel, 1);
  assert(before.ore >= 5);
  await shot(p, 'workshop');

  // Advance the browser clock while the page is closed. Leave the save intact.
  const ctx = p.context();
  await p.close();
  await ctx.clock.fastForward(91000);
  const reopened = await ctx.newPage();
  // A pending pagehide submission may be reconciled before the offline batch.
  const returning = reopened.waitForResponse(r =>
    r.url() === origin + '/api/dig' && r.request().postDataJSON().rawPower >= 90,
  );
  await reopened.goto(origin);
  const returned = await (await returning).json();
  assert(returned.acceptedDeltaMeters >= 90);
  await reopened.getByText('Welcome back!', { exact: true }).waitFor();
  await reopened.waitForFunction(() =>
    JSON.parse(localStorage['deeper:save:v2']).unresolvedSubmission === null,
  );
  const after = await saved(reopened);
  assert.equal(after.playerUid, a.localId);
  assert.equal(after.droneLevel, 1);
  assert(after.ore >= before.ore + 90);
  await shot(reopened, 'offline');
  assert.deepEqual(errors, []);
  console.log('Community, upgrades, passive progression, saved identity and offline earnings passed');

  const world = await (await api.get(origin + '/api/world')).json();
  const crossing = await api.post(origin + '/api/dig', {
    headers: a.headers,
    data: { submissionId: crypto.randomUUID(), rawPower: 35000 - world.total_depth_meters + 20 },
  });
  assert.equal((await crossing.json()).world.total_depth_meters, 35002);
  assert.equal((await api.get(origin + '/.local/password')).status(), 403);
  console.log('Mantle resistance and Vite credential protection passed');

  execFileSync('bash', ['scripts/local-db/db.sh', 'test-outage']);
  const outage = await api.get(profile, { headers: a.headers });
  assert(outage.status() >= 500);
  console.log('PostgREST outage returned', outage.status());
} finally {
  await browser.close();
}
