import { verifyTutorial } from './tutorial-e2e.mjs';
import { verifyTutorialLayout } from './tutorial-layout-e2e.mjs';
import { verifyAccounts } from './auth-e2e.mjs';
import { verifyTransfer } from './transfer-e2e.mjs';
import { verifyLaunch } from './launch-e2e.mjs';
import { verifyCommitVisibility } from './visibility-e2e.mjs';
import { verifyRollout } from './rollout-e2e.mjs';
import { verifyNotices, verifyUnsavedTransfer } from './notices-e2e.mjs';
import { verifyGrounding, verifyRigRecovery } from './grounding-e2e.mjs';
import { verifyHud, verifyWorkshop, verifyLayouts, verifyShortcuts, sampleFrames } from './rendering-e2e.mjs';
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
// Change fixtures only in the disposable E2E Compose project.
function fixture(sql) {
  execFileSync('docker', ['--host=unix:///var/run/docker.sock', 'exec', 'deeper-e2e-db-1',
    'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'deeper_local', '-c', sql]);
}
mkdirSync('test-results', { recursive: true });
const shot = (page, name) => page.screenshot({ path: `test-results/${name}.png` });
const dig = page => page.getByRole('button', { name: /^dig \+/i });
const saved = page => page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
const synced = page => page.waitForResponse(origin + '/api/dig').then(async response => {
  assert.equal(response.status(), 200, await response.text());
  return response.json();
});

async function isolatedContext() {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 430, height: 900 } });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  return context;
}

async function miner(mockClock = true) {
  const context = await isolatedContext();
  // These established-miner HUD and camera fixtures predate the first-play guide.
  await context.addInitScript(() => localStorage.setItem('deeper:ui:tutorial:v1', 'completed'));
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  if (mockClock) await page.clock.install();
  const signup = page.waitForResponse(r => r.url().includes('/accounts:signUp?'));
  const profile = page.waitForResponse(origin + '/api/profile');
  await page.goto(origin);
  await page.getByRole('button', { name: 'START DIGGING' }).click();
  await page.locator('.dig:enabled').waitFor();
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
  await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now()) + 1000));
  await dig(p).click();
  await p.getByText('Pending: ~1 m', { exact: true }).waitFor();
  await dig(p).evaluate(button => { for (let i = 0; i < 100; i++) button.click(); });
  await p.getByText('Pending: ~3 m', { exact: true }).waitFor();
  await p.clock.runFor(600);
  await dig(p).hover();
  await p.mouse.down();
  await p.clock.runFor(10000); // immediate + 59 repeats, no click on release
  await p.mouse.up();
  await p.clock.runFor(500);
  await p.getByText('Pending: ~63 m', { exact: true }).waitFor();
  await dig(p).focus();
  await p.keyboard.down('Space');
  await p.keyboard.down('Space');
  await p.keyboard.up('Space');
  await p.keyboard.down('Enter');
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await p.clock.runFor(500);
  await p.keyboard.up('Enter');
  await p.getByText('Pending: ~65 m', { exact: true }).waitFor();
  await p.clock.resume();
  console.log('Tap, burst, sustained hold, keyboard repeat and blur passed');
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
  await dig(b.page).tap();
  const auto = synced(b.page);
  await b.page.clock.fastForward(2000);
  await b.page.clock.fastForward(31000);
  const second = await auto;
  assert.equal(second.world.total_depth_meters, 66);
  await p.clock.fastForward(6000);
  await p.getByText('66 m', { exact: true }).first().waitFor();
  await shot(p, 'dig');
  console.log('Manual and scheduled sync, replay, conflict and shared depth passed');

  const c = await miner();
  const send = async (submissionId, rawPower) => {
    const response = await api.post(origin + '/api/dig', { headers: c.headers, data: { submissionId, rawPower } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  // Releasing pointer capture and leaving Dig must both cancel a hold.
  const other = c.page;
  await other.clock.pauseAt(new Date(await other.evaluate(() => Date.now()) + 1000));
  await dig(other).hover();
  await other.mouse.down();
  await dig(other).dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true });
  await other.clock.runFor(600);
  await other.mouse.up();
  await other.getByText('Pending: ~1 m', { exact: true }).waitFor();
  await other.mouse.down();
  await other.getByText('WORKSHOP', { exact: true }).evaluate(button => button.click());
  await other.clock.runFor(600);
  await other.mouse.up();
  await other.getByRole('navigation').getByText('DIG', { exact: true }).click();
  await other.getByText('Pending: ~2 m', { exact: true }).waitFor();
  console.log('Touch tap, pointer cancellation and navigation cleanup passed');
  const forged = await api.post(origin + '/api/dig', {
    headers: c.headers, data: { submissionId: 'forged', rawPower: 7265, auth_time: 1 },
  });
  assert.equal(forged.status(), 400);
  const excessive = await send('excess', 1000000);
  assert.equal(excessive.acceptedRawPower, 4096);
  assert.equal(excessive.rejectedRawPower, 995904);
  assert.equal(excessive.world.total_depth_meters, 4162);
  const replay = await send('excess', 1000000);
  assert(replay.alreadyApplied && replay.rejectedRawPower === 995904);
  // Freeze refill to check exact concurrent spending regardless of machine speed.
  fixture(`UPDATE players SET manual_credit=100, drone_credit=0, credit_at=now()+interval '1 minute'
           WHERE total_meters=4096`);
  const races = await Promise.all(['left', 'right'].map(id => send(id, 100)));
  assert.deepEqual(races.map(r => r.acceptedRawPower).sort(), [0, 100]);
  const denied = races.find(r => r.acceptedRawPower === 0);
  assert.equal(denied.rejectedRawPower, 100);
  assert((await send(denied.submissionId, 100)).alreadyApplied);
  const community = await (await api.get(origin + '/api/community')).json();
  const id = excessive.player.publicPlayerId;
  assert.equal(community.leaderboard.find(r => r.publicPlayerId === id).totalMeters, 4196);
  assert.deepEqual(community.recentActivity.filter(r => r.publicPlayerId === id)
    .map(r => r.deltaMeters).sort((x, y) => x - y), [100, 4096]);
  console.log('Server clipping, simultaneous spend, zero replay, leaderboard and activity passed');
  for (const miner of [first.player, second.player]) {
    assert(community.leaderboard.some(row => row.publicPlayerId === miner.publicPlayerId));
    assert(community.recentActivity.some(row => row.publicPlayerId === miner.publicPlayerId));
  }
  assert.equal((await (await api.get(profile, { headers: a.headers })).json()).profile.totalMeters, 65);
  await p.clock.fastForward(6000);
  await p.getByText('4.26 km', { exact: true }).first().waitFor();
  await p.getByText('WORLD', { exact: true }).click();
  await p.getByText(second.player.displayName, { exact: true }).first().waitFor();
  await shot(p, 'world');
  await p.getByText('WORKSHOP', { exact: true }).click();
  const upgrade = p.getByRole('button', { name: /upgrade/i });
  assert(await upgrade.nth(0).isEnabled());
  assert(await upgrade.nth(2).isDisabled());
  await upgrade.nth(0).click();
  await upgrade.nth(1).click();
  await p.clock.fastForward(6000);
  const before = await saved(p);
  assert.equal(before.drillLevel, 1);
  assert.equal(before.droneLevel, 1);
  assert(before.ore >= 5);
  await verifyWorkshop(p);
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
  await reopened.locator('img[src$="deeper-sleeper-breathe.png"]').waitFor();
  await shot(reopened, 'offline');
  assert.deepEqual(errors, []);
  console.log('Community, upgrades, passive progression, saved identity and offline earnings passed');

  await other.context().close();
  await verifyLayouts(reopened, dig);
  await reopened.close();
  await verifyShortcuts(b.page, dig);
  await b.page.context().close();
  const live = await miner(false);
  await sampleFrames(live.page);
  await verifyGrounding(live.page);
  await verifyRigRecovery(live.page);
  const hud = await miner(false);
  await verifyHud(hud.page);
  await hud.page.context().close();
  const launchContext = async () => {
    const ctx = await isolatedContext();
    ctx.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    return ctx;
  };
  await verifyLaunch(launchContext, origin);
  await verifyTransfer(launchContext, origin);
  const visibility = await isolatedContext();
  visibility.on('page', page => page.on('pageerror', e => errors.push(e.message)));
  await verifyCommitVisibility(visibility, origin);
  await visibility.close();
  const isolated = await isolatedContext();
  isolated.on('page', page => page.on('pageerror', e => errors.push(e.message)));
  await verifyRollout(isolated, origin);
  await isolated.close();
  const transfer = await miner(false);
  await verifyUnsavedTransfer(transfer.page);
  await transfer.page.context().close();
  const notices = await miner(false);
  await verifyNotices(notices.page);
  await notices.page.context().close();
  await live.page.context().close();
  await verifyAccounts(launchContext, origin);
  await verifyTutorial(launchContext, origin);
  await verifyTutorialLayout(launchContext, origin);
  assert.deepEqual(errors, []);

  fixture("UPDATE world_state SET total_depth_meters=34995 WHERE id='earth'");
  const crossing = await api.post(origin + '/api/dig', {
    headers: a.headers,
    data: { submissionId: crypto.randomUUID(), rawPower: 25 },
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
