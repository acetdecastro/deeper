// Run with bash tests/playtest/verify.sh stack bash tests/playtest/browser.sh
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import {
  collision,
  localPopup,
  openPopup,
  choose,
  signOut,
  miner,
  ready,
} from '../../scripts/auth-e2e.mjs';

const container = process.env.PLAYTEST_DB_CONTAINER;
assert.match(container, /^deeper-admission-[a-f0-9]{20}-db$/);
const origin = 'http://127.0.0.1:5173';
const output = 'test-results/playtest';
mkdirSync(output, { recursive: true });
function sql(input) {
  return execFileSync(
    'docker',
    [
      '--host=unix:///var/run/docker.sock',
      'exec',
      '-i',
      container,
      'psql',
      '-XqAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-f',
      '-',
    ],
    { input, encoding: 'utf8' },
  ).trim();
}
const count = () =>
  Number(sql('SELECT count(*) FROM playtest.leases WHERE expires_at>clock_timestamp();'));
const expire = () => sql("UPDATE playtest.leases SET expires_at=now()-interval '1 second';");
const full = () => {
  sql(
    "SELECT public.playtest_lease('fixture-'||i,'acquire',gen_random_uuid(),null,100) FROM generate_series(1,100) i;",
  );
  assert.equal(count(), 100);
};
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
});
const mobile = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const errors = [];
const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: output + '/' + name + '.png' });
};
const notice = (p, status) =>
  p.locator('dialog.playtest-notice[open][data-status="' + status + '"]');
const enter = async (p) => {
  await ready(p);
  await p.locator('.first-descent').waitFor({ state: 'detached' });
  await p.getByText('EARLY ACCESS', { exact: true }).waitFor();
};
async function context(viewport, record = false) {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    serviceWorkers: 'block',
    ...(record &&
      process.env.PLAYTEST_RECORD === 'true' && { recordVideo: { dir: output, size: viewport } }),
  });
  context.setDefaultTimeout(18000);
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  context.on('weberror', (e) => errors.push(e.error().message));
  return context;
}
async function layout(page, status) {
  const dialog = notice(page, status);
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  assert(await dialog.isVisible());
  assert(await dialog.evaluate((d) => d.contains(document.activeElement)));
  await page.keyboard.press('Tab');
  assert(await dialog.locator('button').evaluate((b) => b === document.activeElement));
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 640, height: 320 },
    desktop,
    mobile,
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => document.fonts.ready);
    const button = await dialog.locator('button').boundingBox();
    assert(button.height >= 44 && button.y >= 0 && button.y + button.height <= viewport.height);
    assert(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
    if (viewport === mobile || viewport === desktop)
      await shot(page, status + '-' + viewport.width);
  }
}

async function capacity() {
  expire();
  full();
  const c = await context(mobile);
  const page = await c.newPage();
  let signup = 0,
    leaseRequests = 0;
  page.on('request', (r) => {
    if (r.url().includes('accounts:signUp')) signup++;
    if (r.url() === origin + '/api/playtest' && r.method() === 'POST') leaseRequests++;
  });
  await page.goto(origin);
  await page.locator('.launch-start').click();
  await layout(page, 'disclosure');
  assert.equal(signup, 0);
  assert.equal(leaseRequests, 0);
  await notice(page, 'disclosure').getByText('CONTINUE').click();
  await layout(page, 'full');
  assert.equal(await page.locator('.dig').count(), 0);
  assert.match(await notice(page, 'full').innerText(), /100 \/ 100 miners underground/);
  assert.equal(count(), 100);
  await page.waitForTimeout(5200);
  assert.equal(leaseRequests, 1);
  const original = (await miner(page)).playerUid;
  await page.reload();
  await notice(page, 'full').waitFor();
  assert.equal((await miner(page)).playerUid, original);
  assert.equal(leaseRequests, 2);
  sql(
    "SELECT public.playtest_lease(uid,'release',session_id,null,100) FROM playtest.leases WHERE uid='fixture-1';",
  );
  await notice(page, 'full').getByRole('button', { name: 'TRY AGAIN' }).click();
  await enter(page);
  assert.equal((await miner(page)).playerUid, original);
  assert.equal(count(), 100);
  assert.equal(signup, 1);
  assert.equal(leaseRequests, 3);
  await page.locator('.tutorial[data-step="1"]').waitFor();
  await c.close();
  sql(
    "SELECT public.playtest_lease(uid,'release',session_id,null,100) FROM playtest.leases WHERE uid LIKE 'fixture-%';",
  );
  console.log(
    'Browser at slot 101 refused, no background retries, accessible disclosure and capacity at four sizes, one signup, manual recovery passed',
  );
}

async function journey() {
  const c = await context(mobile, true);
  const page = await c.newPage();
  await page.goto(origin);
  await page.locator('.launch-start').waitFor();
  await page.waitForTimeout(1600);
  await shot(page, 'launch');
  await page.locator('.launch-start').click();
  await notice(page, 'disclosure').waitFor();
  await page.waitForTimeout(2000);
  await notice(page, 'disclosure').locator('button').click();
  await enter(page);
  await page.locator('.tutorial[data-step="1"]').waitFor();
  await page.waitForTimeout(1200);
  await shot(page, 'guest-crust');
  assert.match(await page.locator('.layer').first().innerText(), /Crust/i);
  const b = await page.locator('.dig').boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(3500);
  await page.mouse.up();
  const guest = await miner(page);
  assert(guest.guest && guest.ore > 0 && guest.pendingRawPower > 0);
  await shot(page, 'digging');
  const sync = page.waitForResponse(origin + '/api/dig');
  await page
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  const res = await sync;
  assert.equal(res.status(), 200);
  assert((await res.json()).acceptedDeltaMeters > 0);
  await page.waitForTimeout(1300);
  await c.close();
  console.log(
    'Guest First Descent, acknowledgment, Mole, Crust hold, ore and admitted sync passed',
  );
}

const retry = (p, status) => notice(p, status).getByRole('button', { name: 'TRY AGAIN' }).click();
const deviceSession = (p) => p.evaluate(() => localStorage.getItem('deeper:playtest:01:session'));
async function recovery() {
  expire();
  const c = await context(desktop);
  await localPopup(c, origin);
  await c.addInitScript((app) => {
    if (window === top && location.origin === app)
      localStorage.setItem('deeper:ui:tutorial:v1', 'completed');
  }, origin);
  const p = await c.newPage();
  await p.emulateMedia({ reducedMotion: 'reduce' });
  let signup = 0;
  c.on('request', (r) => {
    if (r.url().includes('accounts:signUp')) signup++;
  });
  const failures = [503, 401];
  await p.route('**/api/playtest', (route) => {
    if (route.request().method() !== 'POST' || !failures.length) return route.continue();
    return route.fulfill({ status: failures.shift(), json: { ok: false } });
  });
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await notice(p, 'disclosure').locator('button').click();
  await notice(p, 'unavailable').waitFor();
  assert.equal(count(), 0);
  await retry(p, 'unavailable');
  await notice(p, 'auth').waitFor();
  assert.equal(await p.locator('.dig').count(), 0);
  await retry(p, 'auth');
  await enter(p);
  const owner = (await miner(p)).playerUid;
  const session = await deviceSession(p);
  assert(session);
  assert.equal(signup, 1);
  const link = p.getByRole('link', { name: 'Give Feedback' });
  assert.equal(await link.getAttribute('href'), 'https://forms.gle/1fZ1DK71aHZmdud2A');
  assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  await p.reload();
  await enter(p);
  assert.equal(count(), 1);
  assert.notEqual(await deviceSession(p), session);
  assert.equal((await miner(p)).playerUid, owner);
  await p.waitForTimeout(1400);
  await shot(p, 'desktop');
  console.log(
    'Separate outage and authentication notices, manual retry, private feedback, reduced motion, returning guest and single-slot refresh passed',
  );

  await p.locator('.dig').click();
  const effort = (await miner(p)).pendingRawPower;
  assert(effort >= 1);
  expire();
  const denied = p.waitForResponse(origin + '/api/dig');
  await p
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  assert.equal((await denied).status(), 403);
  await notice(p, 'expired').waitFor();
  await shot(p, 'lost');
  const durable = await p.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  const submission = (await denied).request().postDataJSON().submissionId;
  assert.equal(durable.unresolvedSubmission.submissionId, submission);
  assert.equal(durable.pendingRawPower, effort);
  assert.equal(
    await p.evaluate(async () => {
      const state = (await import('/src/stores/gameStore.ts')).useGameStore.getState();
      return state.dig();
    }),
    0,
  );
  // The existing recovery timer uses a 30-second backoff with 10% jitter.
  const synced = p.waitForResponse(origin + '/api/dig', { timeout: 50000 });
  await retry(p, 'expired');
  await enter(p);
  const receipt = await synced;
  assert.equal(receipt.status(), 200);
  assert.equal(receipt.request().postDataJSON().submissionId, submission);
  assert.equal((await receipt.json()).acceptedRawPower, effort);
  await p.waitForFunction(
    () => JSON.parse(localStorage['deeper:save:v2']).unresolvedSubmission === null,
  );
  assert.equal((await miner(p)).pendingRawPower, 0);
  assert.equal((await miner(p)).totalContributedMeters, effort);
  console.log(
    'Forced lease loss during sync blocked store input, preserved durable effort and retried same ID exactly once',
  );

  const peer = await c.newPage();
  await peer.goto(origin);
  await enter(peer);
  await p.getByText('Take Over Here', { exact: true }).waitFor();
  assert.equal(count(), 1);
  assert.equal((await miner(peer)).playerUid, owner);
  assert.equal((await miner(peer)).ore, effort);
  await p.getByText('Take Over Here', { exact: true }).click();
  await enter(p);
  await peer.getByText('Take Over Here', { exact: true }).waitFor();
  assert.equal(count(), 1);
  assert.equal((await miner(p)).playerUid, owner);
  await peer.close();
  console.log('Two tabs handed ownership back and forth with one lease and one save');

  await googleSwitch(c, p, owner, effort, () => signup);
}

async function guestSwitch() {
  const email = crypto.randomUUID() + '@example.test';
  const setup = async () => {
    const c = await context(mobile);
    await localPopup(c, origin);
    await c.addInitScript((appOrigin) => {
      if (window === top && location.origin === appOrigin && location.pathname === '/')
        localStorage.setItem('deeper:playtest:01:acknowledged', 'yes');
    }, origin);
    return c;
  };
  const original = await setup();
  const p = await original.newPage();
  await p.goto(origin);
  await choose(await openPopup(p), email);
  await enter(p);
  const uid = (await miner(p)).playerUid;
  await original.close();
  for (const empty of [false, true]) {
    expire();
    const c = await setup();
    await collision(c, origin, email, empty, uid);
    await c.close();
    console.log(
      empty
        ? 'Verified empty guest switch passed'
        : 'Guest cancellation, confirmed discard and pending receipt isolation passed',
    );
  }
}

async function accounts() {
  expire();
  const c = await context(desktop);
  await localPopup(c, origin);
  const p = await c.newPage();
  await p.emulateMedia({ reducedMotion: 'reduce' });
  let signup = 0;
  c.on('request', (r) => {
    if (r.url().includes('accounts:signUp')) signup++;
  });
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await notice(p, 'disclosure').locator('button').click();
  await enter(p);
  await p.locator('.tutorial').getByText('Skip').click();
  const original = (await miner(p)).playerUid;
  const email = crypto.randomUUID() + '@example.test';
  await choose(await openPopup(p), email);
  await p.getByText('Google account linked.', { exact: true }).waitFor();
  await signOut(p);
  await choose(await openPopup(p), email);
  await enter(p);
  assert.equal((await miner(p)).playerUid, original);
  assert(!(await miner(p)).guest);
  assert.equal(signup, 1);
  assert.equal(count(), 1);
  await signOut(p);
  await p.locator('.launch-start').click();
  await enter(p);
  assert.equal(signup, 2);
  assert.notEqual((await miner(p)).playerUid, original);
  await c.close();
  console.log(
    'Returning Google miner restored at launch without another signup. Deliberate guest after sign-out passed.',
  );
}

async function googleSwitch(c, p, owner, effort, signups) {
  const email = crypto.randomUUID() + '@example.test';
  await choose(await openPopup(p), email);
  await p.getByText('Google account linked.', { exact: true }).waitFor();
  const linked = await miner(p);
  assert.equal(linked.playerUid, owner);
  assert(!linked.guest);
  assert.equal(linked.totalContributedMeters, effort);
  assert.equal(count(), 1);
  const release = p.waitForRequest(
    (r) =>
      r.url() === origin + '/api/playtest' &&
      r.method() === 'POST' &&
      r.postDataJSON().action === 'release',
  );
  await signOut(p);
  await release;
  await p.locator('.launch-start').click();
  await enter(p);
  const other = await miner(p);
  assert.notEqual(other.playerUid, owner);
  assert(other.guest);
  assert.equal(other.ore, 0);
  assert.equal(count(), 1);
  assert.equal(signups(), 2);
  await c.close();
  console.log(
    'Linked guest kept UID and contribution, sign-out released lease, new guest isolated with explicit start',
  );
}

async function automation() {
  expire();
  const c = await context(desktop);
  const p = await c.newPage();
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await notice(p, 'disclosure').locator('button').click();
  await enter(p);
  const uid = (await miner(p)).playerUid;
  await p.locator('.tutorial').getByText('Skip').click();
  const dig = await p.locator('.dig').boundingBox();
  await p.mouse.move(dig.x + dig.width / 2, dig.y + dig.height / 2);
  await p.mouse.down();
  try {
    await p
      .locator('button[aria-label^="Upgrade Auto-Rig Drone"]:enabled')
      .waitFor({ timeout: 30000 });
  } finally {
    await p.mouse.up();
  }
  await p.getByRole('button', { name: /Upgrade Auto-Rig Drone/ }).click();
  const rig = await miner(p);
  assert.equal(rig.equipment[1], 1);
  await p.waitForTimeout(1300);
  assert((await miner(p)).ore >= rig.ore + 1);
  // Simulate suspension where neither timers nor a heartbeat can run.
  // The DB deadline and the two independent browser clocks are tested separately.
  await c.setOffline(true);
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hidden = await miner(p);
  expire();
  await p.evaluate(() => {
    const actual = Date.now;
    Date.now = () => actual() + 95000;
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await notice(p, 'offline').waitFor();
  assert.equal(count(), 0);
  await c.setOffline(false);
  await p.locator('#welcome').waitFor();
  await p.getByRole('button', { name: 'Dismiss' }).click();
  await enter(p);
  const restored = await miner(p);
  assert.equal(restored.playerUid, uid);
  assert.equal(count(), 1);
  assert(restored.ore - hidden.ore >= 95 && restored.ore - hidden.ore < 115);
  assert.equal(restored.equipment[1], 1);
  console.log(
    'Earned 50 Ore, purchased Auto-Rig, expired offline and recovered same miner after 95s.',
    'Ore gained:',
    (restored.ore - hidden.ore).toFixed(3),
  );
  await c.close();
}

// An enabled document may never fall back to legacy mode when runtime
// configuration disappears or a mismatched revision answers the request.
async function configuration() {
  expire();
  const c = await context(mobile);
  const p = await c.newPage();
  let configCalls = 0;
  let signups = 0;
  p.on('request', (r) => {
    if (r.url().includes('accounts:signUp')) signups++;
  });
  await p.route('**/api/playtest', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    configCalls++;
    if (configCalls === 1) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({
      json: { enabled: configCalls > 2, worldGeneration: 1, maxPlayers: 100, feedbackUrl: null },
    });
  });
  await p.goto(origin);
  await notice(p, 'unavailable').waitFor();
  await retry(p, 'unavailable');
  await p.waitForFunction(
    () =>
      performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/api/playtest'))
        .length === 2,
  );
  await notice(p, 'unavailable').waitFor();
  assert.equal(await p.locator('.launch-start, .dig').count(), 0);
  assert.equal(signups, 0);
  assert.equal(count(), 0);
  await retry(p, 'unavailable');
  await p.locator('.launch-start').click();
  await notice(p, 'disclosure').locator('button').click();
  await enter(p);
  await p.getByRole('navigation').getByText('WORLD', { exact: true }).click();
  await p.locator('.how-to-play').waitFor();
  assert.equal(await p.locator('.send-feedback').count(), 0);
  assert.equal(signups, 1);
  await c.close();
  console.log(
    'Missing and inconsistent config fail closed before signup. Absent feedback destination hides the action.',
  );
}

// All writes are confined to verify.sh's random, disposable container.
async function rollover() {
  expire();
  const c = await context(desktop);
  await localPopup(c, origin);
  const p = await c.newPage();
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await notice(p, 'disclosure').locator('button').click();
  await enter(p);
  await p.locator('.tutorial').getByText('Skip').click();
  const uid = (await miner(p)).playerUid;
  const email = crypto.randomUUID() + '@example.test';
  await choose(await openPopup(p), email);
  await p.getByText('Google account linked.', { exact: true }).waitFor();
  await p.evaluate(async () => {
    const { useGameStore: s } = await import('/src/stores/gameStore.ts');
    s.setState({
      ore: 1234,
      drillLevel: 2,
      droneLevel: 1,
      capacitorLevel: 2,
      pendingRawPower: 88,
      unresolvedSubmission: {
        submissionId: crypto.randomUUID(),
        amount: 88,
        kind: 'rawPower',
        playerUid: s.getState().playerUid,
        createdAt: Date.now(),
      },
      lastAccountedAt: Date.now() - 7200000,
    });
    if (!s.getState().saveGame()) throw Error('could not seed save');
  });
  await p.route('**/api/dig', (r) => r.abort());
  await signOut(p);
  await choose(await openPopup(p), email);
  await enter(p);
  if (await p.locator('#welcome').isVisible())
    await p.getByRole('button', { name: 'Dismiss' }).click();
  assert.deepEqual((await miner(p)).equipment, [2, 1, 2]);
  assert((await miner(p)).unresolvedSubmission);
  await signOut(p);
  const archived = await p.evaluate(() => localStorage.getItem('deeper:save:v2'));
  assert(JSON.parse(archived).signedOut);
  const guest = await context(mobile);
  const g = await guest.newPage();
  await g.goto(origin);
  await g.locator('.launch-start').click();
  await notice(g, 'disclosure').locator('button').click();
  await enter(g);
  const guestUid = (await miner(g)).playerUid;
  await g.evaluate(async () => {
    const { useGameStore: s } = await import('/src/stores/gameStore.ts');
    s.setState({
      ore: 300,
      drillLevel: 3,
      droneLevel: 2,
      capacitorLevel: 1,
      pendingRawPower: 23,
      unresolvedSubmission: {
        submissionId: crypto.randomUUID(),
        kind: 'rawPower',
        amount: 23,
        playerUid: s.getState().playerUid,
        createdAt: Date.now(),
      },
      lastAccountedAt: Date.now() - 3600000,
    });
    if (!s.getState().saveGame()) throw Error('could not persist old save');
  });
  const advance = () =>
    sql(
      'BEGIN; LOCK TABLE world_state IN ACCESS EXCLUSIVE MODE; TRUNCATE contributions,dig_zero_receipts,players; UPDATE world_state SET legacy_round=legacy_round+1,total_depth_meters=0,updated_at=now(); COMMIT;',
    );
  advance();
  assert.equal(sql('SELECT public.playtest_generation()'), '2');
  const stale = await g.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    const bearer = 'Bearer ' + (await auth.currentUser.getIdToken());
    const headers = {
      Authorization: bearer,
      'Content-Type': 'application/json',
      'X-Deeper-Session': localStorage['deeper:playtest:01:session'],
    };
    const codes = [];
    for (const n of [null, 1, 2]) {
      if (n) headers['X-Deeper-Generation'] = String(n);
      const res = await fetch('/api/dig', {
        method: 'POST',
        headers,
        body: JSON.stringify({ submissionId: crypto.randomUUID(), rawPower: 40 }),
      });
      codes.push(res.status);
    }
    return codes;
  });
  assert.deepEqual(stale, [409, 409, 403]);
  assert.equal(sql('SELECT total_depth_meters FROM world_state'), '0');
  await g.evaluate(async () => {
    const { admission } = await import('/src/services/admission.ts');
    const { auth } = await import('/src/firebase.ts');
    await admission
      .write(fetch, '/api/dig', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (await auth.currentUser.getIdToken()),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ submissionId: crypto.randomUUID(), rawPower: 1 }),
      })
      .catch(() => {});
  });
  await notice(g, 'changed').waitFor();
  const prior = await g.evaluate(() => localStorage['deeper:save:v2']);
  assert(JSON.parse(prior).unresolvedSubmission);
  const init = await guest.newPage();
  await init.route('**/api/playtest', (r) => r.abort());
  await init.goto(origin);
  await notice(init, 'unavailable').waitFor();
  assert.equal(await init.evaluate(() => localStorage['deeper:highest-round']), '1');
  await init.close();

  // Crash between the durable floor and the localStorage mirror.
  const interrupted = await guest.newPage();
  await interrupted.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'deeper:highest-round') throw new Error('Interrupted');
      return write.call(this, k, v);
    };
  });
  await interrupted.goto(origin);
  await notice(interrupted, 'unavailable').waitFor();
  await interrupted.close();
  const staleConfig = await guest.newPage();
  await staleConfig.route('**/api/playtest', (r) =>
    r.fulfill({ json: { enabled: true, maxPlayers: 100, worldGeneration: 1 } }),
  );
  await staleConfig.goto(origin);
  await notice(staleConfig, 'unavailable').waitFor();
  await staleConfig.close();
  await g.getByRole('button', { name: 'RELOAD' }).click();
  await g.locator('.launch-start').waitFor();
  assert.equal(await g.evaluate(() => localStorage['deeper:highest-round']), '2');
  sql(
    "SELECT public.playtest_lease('new-'||i,'acquire',gen_random_uuid(),null,100,2) FROM generate_series(1,100) i;",
  );
  await g.locator('.launch-start').click();
  await notice(g, 'full').waitFor();
  assert.equal(await g.evaluate(() => localStorage['deeper:save:v2']), prior);
  expire();
  await retry(g, 'full');
  const empty = async (page, expected) => {
    await enter(page);
    await page.locator('.tutorial[data-step="1"]').waitFor();
    const m = await miner(page);
    assert.equal(m.playerUid, expected);
    assert.deepEqual(m.equipment, [0, 0, 0]);
    assert.deepEqual(
      [m.ore, m.pendingRawPower, m.unresolvedSubmission, m.totalContributedMeters],
      [0, 0, null, 0],
    );
    assert.equal(await page.locator('#welcome').count(), 0);
    assert.match(await page.locator('.layer').first().innerText(), /Crust/);
  };
  await empty(g, guestUid);
  await shot(g, 'fresh-round');
  await g.locator('.dig').click();
  const ack = g.waitForResponse(origin + '/api/dig');
  await g
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  assert.equal((await ack).status(), 200);
  assert.equal(sql('SELECT total_depth_meters FROM world_state'), '1');
  await g.reload();
  await enter(g);
  assert.equal((await miner(g)).ore, 1);
  assert.equal(await g.evaluate(() => localStorage['deeper:save:v2']), prior);
  await p.reload();
  await choose(await openPopup(p), email);
  await empty(p, uid);
  assert(!(await miner(p)).guest);
  assert.equal(await p.evaluate(() => localStorage['deeper:save:v2']), archived);
  await p.locator('.dig').click();
  const peer = await c.newPage();
  advance();
  await peer.goto(origin);
  await peer.locator('.launch-start').click();
  await empty(peer, uid);
  await p.getByText('Take Over Here', { exact: true }).waitFor();
  assert.equal(sql('SELECT total_depth_meters FROM world_state'), '0');
  await guest.close();
  await c.close();
  console.log(
    'Generation adoption, old linked archive, delayed guest work, stale clients, failed and interrupted storage, full capacity, reload, Google restoration and two-tab advancement passed',
  );
}

async function smoke() {
  const c = await context(desktop);
  const page = await c.newPage();
  const feedback = async (surface) => {
    const link = surface.getByRole('link', { name: 'Give Feedback' });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), 'https://forms.gle/1fZ1DK71aHZmdud2A');
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  };
  full();
  await page.goto(origin);
  await page.locator('.launch-start').click();
  await feedback(notice(page, 'disclosure'));
  await notice(page, 'disclosure').locator('button').click();
  await notice(page, 'full').waitFor();
  assert.equal(await page.locator('.dig').count(), 0);
  expire();
  await retry(page, 'full');
  await enter(page);
  await feedback(page);
  const guest = await miner(page);
  assert(guest.guest);
  await page.locator('.dig').click();
  assert((await miner(page)).ore > 0);
  console.log('Guest, disclosure, feedback, refusal at 100, retry and digging passed');

  await page.evaluate(async () => {
    const { useGameStore: store } = await import('/src/stores/gameStore.ts');
    const { playerUid } = store.getState();
    store.setState({
      drillLevel: 2,
      droneLevel: 1,
      capacitorLevel: 1,
      pendingRawPower: 20,
      unresolvedSubmission: {
        submissionId: crypto.randomUUID(),
        kind: 'rawPower',
        amount: 20,
        playerUid,
        createdAt: Date.now(),
      },
    });
    if (!store.getState().saveGame()) throw Error('old save unavailable');
  });
  sql('UPDATE world_state SET legacy_round=2,total_depth_meters=0,updated_at=now()');
  await page
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  await notice(page, 'changed').waitFor();
  const prior = await page.evaluate(() => localStorage['deeper:save:v2']);
  assert(JSON.parse(prior).unresolvedSubmission);
  assert.equal(sql('SELECT count(*) FROM contributions'), '0');
  await notice(page, 'changed').locator('button').click();
  await page.locator('.launch-start').click();
  await enter(page);
  await page.locator('.tutorial[data-step="1"]').waitFor();
  const fresh = await miner(page);
  assert.equal(fresh.playerUid, guest.playerUid);
  assert.deepEqual(fresh.equipment, [0, 0, 0]);
  assert.deepEqual([fresh.ore, fresh.pendingRawPower, fresh.unresolvedSubmission], [0, 0, null]);
  assert.equal(await page.evaluate(() => localStorage['deeper:save:v2']), prior);
  console.log(
    'Stale submission refused, old save preserved, same guest, fresh tutorial and empty equipment passed',
  );

  sql('UPDATE world_state SET total_depth_meters=2899999,updated_at=now()');
  await page.locator('.dig').click({ delay: 3300 });
  const before = await miner(page);
  assert(before.pendingRawPower > 10);
  const ack = page.waitForResponse(origin + '/api/dig');
  await page
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  const response = await ack;
  assert.equal(response.status(), 200);
  const receipt = await response.json();
  assert.equal(receipt.acceptedDeltaMeters, 1);
  assert.equal(receipt.acceptedRawPower, 10);
  await notice(page, 'boundary').getByText('THE CORE AWAITS').waitFor();
  await feedback(notice(page, 'boundary'));
  assert.equal(await page.locator('.dig').count(), 0);
  assert.equal(sql('SELECT total_depth_meters FROM world_state'), '2900000');
  const final = await miner(page);
  assert.equal(final.totalContributedMeters, 1);
  assert.equal(final.unresolvedSubmission, null);
  assert.equal(final.pendingRawPower, before.pendingRawPower - 10);
  await page.reload();
  await notice(page, 'boundary').waitFor();
  assert.equal(sql('SELECT count(*) FROM contributions'), '1');
  await c.close();
  console.log(
    'Hold, final Mantle contribution, preserved surplus, Core lock, feedback and reload passed',
  );
}

// Start only on verify.sh's empty disposable database and demo Auth emulator.
async function deletedGuest() {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
  assert.equal(process.env.FIREBASE_PROJECT_ID, 'demo-deeper');
  assert.equal(
    sql(
      'UPDATE world_state SET legacy_round=2 WHERE total_depth_meters=0 AND legacy_round=1 RETURNING legacy_round',
    ),
    '2',
  );
  const c = await context(mobile);
  const p = await c.newPage();
  const prior = JSON.parse(process.env.PLAYTEST_OLD_GUEST);
  await p.route('**/accounts:signUp?*', (route) => route.fulfill({ json: prior }), { times: 1 });
  let oldUid,
    oldToken,
    acquisitions = 0;
  await p.route('**/api/playtest', async (route) => {
    const req = route.request();
    if (
      req.method() === 'POST' &&
      req.postDataJSON().action === 'acquire' &&
      ++acquisitions === 1
    ) {
      oldToken = req.headers().authorization;
      const claims = JSON.parse(Buffer.from(oldToken.split('.')[1], 'base64url'));
      oldUid = claims.sub;
      assert.equal(claims.aud, 'demo-deeper');
      assert(claims.exp * 1000 > Date.now());
      assert.equal(req.headers()['x-deeper-generation'], '2');
      assert.equal(oldUid, prior.localId);
      assert(claims.auth_time <= Number(process.env.DEEPER_PLAYTEST_MIN_AUTH_TIME));
    }
    await route.continue();
  });
  await p.goto(origin);
  await p.locator('.launch-start').click();
  const denied = p.waitForResponse(
    (r) => r.url() === origin + '/api/playtest' && r.request().method() === 'POST',
  );
  await notice(p, 'disclosure').locator('button').click();
  const response = await denied;
  assert.equal(response.status(), 401);
  assert.equal((await response.json()).code, 'AUTH_BEFORE_CUTOVER');
  assert.equal(count(), 0);
  await notice(p, 'deleted').locator('button').click();
  await p.locator('.launch-start').click();
  await enter(p);
  const guest = await miner(p);
  assert(guest.guest && guest.playerUid !== oldUid);
  assert.equal(acquisitions, 2);
  assert.equal(count(), 1);
  const stale = await fetch(origin + '/api/dig', {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: oldToken,
      'Content-Type': 'application/json',
      'X-Deeper-Generation': '2',
      'X-Deeper-Session': await p.evaluate(
        () => localStorage['deeper:playtest:01:session:round:2'],
      ),
    },
    body: JSON.stringify({ submissionId: crypto.randomUUID(), rawPower: 5 }),
  });
  assert.equal(stale.status, 401);
  assert.equal(sql('SELECT count(*) FROM contributions'), '0');
  await p.locator('.dig').click();
  const ack = p.waitForResponse(origin + '/api/dig');
  await p
    .getByRole('button', { name: /sync now/i })
    .first()
    .click();
  assert.equal((await (await ack).json()).acceptedDeltaMeters, 1);
  assert.equal(sql('SELECT player_uid FROM contributions'), guest.playerUid);
  await p.reload();
  await enter(p);
  assert.equal((await miner(p)).playerUid, guest.playerUid);
  await c.close();
  console.log(
    'Pre-cutoff unexpired guest refused before lease, stale dig denied, one fresh guest admitted, 1 m confirmed, UID retained on reload',
  );
}

try {
  const tests = { capacity, journey, recovery, automation, configuration, accounts, rollover };
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(tests))
    await { ...tests, smoke, deletedGuest, guestSwitch }[name]();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
