import assert from 'node:assert/strict';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const shot = (page, name) => page.screenshot({ path: 'test-results/phase31/' + name + '.png' });
const pending = (page) => page.getByRole('status').filter({ hasText: /checking saved progress/i });
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('deeper:save:v2')));

function trackStartup(page) {
  const requests = [];
  page.on('request', (r) => {
    if (/accounts:signUp|\/api\/(profile|dig)/.test(r.url()))
      requests.push(new URL(r.url()).pathname);
  });
  return requests;
}

async function unstarted(page, requests) {
  assert.deepEqual(requests, []);
  assert.equal(await saved(page), null);
  assert.equal(await page.locator('.dig').count(), 0);
  assert.equal(
    await page.evaluate(async () =>
      (await navigator.locks.query()).held.some((l) => l.name === 'deeper:game'),
    ),
    false,
  );
}

// Delay delivery of one actual IndexedDB event. A retry receives the real
// database and all writes and ownership transfers use the normal ledger.
function delayInspection(mode) {
  window.opens = 0;
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (...args) {
    const request = open.apply(this, args);
    if (args[0] !== 'deeper:commits' || ++window.opens !== 1) return request;
    request.addEventListener(
      'success',
      (event) => {
        const db = request.result;
        const close = db.close.bind(db);
        db.close = () => {
          window.closedLateDB = true;
          close();
        };
        if (mode === 'read') {
          const tx = db.transaction.bind(db);
          db.transaction = (...params) => {
            const read = tx(...params);
            read.addEventListener(
              'complete',
              (e) => {
                e.stopImmediatePropagation();
                window.release = () => read.dispatchEvent(new Event('complete'));
              },
              { once: true },
            );
            return read;
          };
        } else {
          event.stopImmediatePropagation();
          window.release = () => request.dispatchEvent(new Event('success'));
          if (mode === 'blocked') request.dispatchEvent(new Event('blocked'));
        }
      },
      { once: true },
    );
    return request;
  };
}

async function lateCompletion(page) {
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => window.closedLateDB === true);
}

export async function verifyStartup(contextFor, origin) {
  for (const mode of ['blocked', 'open', 'read']) {
    const ctx = await contextFor();
    const page = await ctx.newPage();
    const requests = trackStartup(page);
    const legacy = JSON.stringify({
      version: 1,
      ore: 17,
      pendingMeters: 0,
      totalContributedMeters: 1,
      confirmedGlobalDepthMeters: 0,
      drillLevel: 1,
      droneLevel: 0,
      capacitorLevel: 0,
      lastAccountedAt: Date.now(),
    });
    if (mode === 'blocked')
      await page.addInitScript((raw) => localStorage.setItem('deeper:save:v1', raw), legacy);
    await page.addInitScript(delayInspection, mode);
    await page.goto(origin);
    await page.waitForFunction(() => !!window.release);
    if (mode === 'read') {
      await pending(page).waitFor();
      await shot(page, 'storage-pending');
    }
    const retry = button(page, 'Retry');
    await retry.waitFor({ timeout: 7500 });
    await unstarted(page, requests);
    await shot(page, 'storage-' + mode);
    if (mode === 'blocked')
      assert.equal(await page.evaluate(() => localStorage.getItem('deeper:save:v1')), legacy);
    if (mode === 'read') assert(await page.evaluate(() => window.closedLateDB));
    await retry.click();
    if (mode === 'blocked') {
      await page.locator('.dig:enabled').waitFor();
      await lateCompletion(page);
      assert.equal((await saved(page)).ore, 17);
      assert.equal(await page.locator('.launch-start').count(), 0);
    } else {
      await page.locator('.launch-start').waitFor();
      await lateCompletion(page);
      assert.equal(await page.evaluate(() => window.opens), 2);
      await unstarted(page, requests);
      await page.locator('.launch-start').waitFor();
    }
    await ctx.close();
  }
  console.log('Blocked open, stalled history read, retry and late database cleanup passed');

  // The second inspection can time out even though the initial one succeeded.
  // A peer enters while this tab is still checking. Only a deliberate retry
  // should pass through the real handoff and acquire its unsaved dig.
  const ctx = await contextFor();
  const page = await ctx.newPage();
  const requests = trackStartup(page);
  const peer = await ctx.newPage();
  // Keep the transferred contribution pending even if recovery sync runs immediately.
  for (const tab of [page, peer]) await tab.route('**/api/dig', (r) => r.abort());
  await Promise.all([page.goto(origin), peer.goto(origin)]);
  await peer.locator('.launch-start').waitFor();
  await page.locator('.launch-start').waitFor();
  await page.evaluate(delayInspection, 'open');
  await page.locator('.launch-start').evaluate((el) => {
    el.click();
    el.click();
    el.click();
  });
  await pending(page).waitFor();
  assert(await page.locator('.launch-start').isDisabled());
  await page.waitForFunction(() => !!window.release);
  await unstarted(page, requests);
  await shot(page, 'storage-activation');
  await peer.locator('.launch-start').click();
  await peer.locator('.dig:enabled').click();
  const retry = button(page, 'Retry');
  await retry.waitFor({ timeout: 7500 });
  assert.equal(await page.evaluate(() => window.opens), 1);
  assert.equal(await page.locator('.dig').count(), 0);
  assert.deepEqual(requests, []);
  assert(await peer.locator('.dig').isEnabled());
  await shot(page, 'storage-retry');
  await retry.click();
  await page.locator('.dig:enabled').waitFor();
  await lateCompletion(page);
  assert(await peer.locator('.dig').isDisabled());
  const progress = await saved(page);
  assert.deepEqual([progress.ore, progress.pendingRawPower], [1, 1]);
  await shot(page, 'storage-recovered');
  await ctx.close();
  console.log('Guest inspection timeout, repeated clicks and real peer progress recovery passed');

  for (const failure of ['404', 'interrupted', 'init']) {
    const context = await contextFor();
    const p = await context.newPage();
    const calls = trackStartup(p);
    let downloads = 0;
    await p.route(/\/src\/launch\/Launch\.tsx(?:\?|$)/, (r) => {
      if (++downloads > 1) return r.continue();
      if (failure === '404') return r.fulfill({ status: 404, body: 'Removed chunk' });
      if (failure === 'interrupted') return r.abort('connectionreset');
      return r.fulfill({
        contentType: 'text/javascript',
        body: 'export default function Launch() { throw Error("Initialization failed") }',
      });
    });
    await p.goto(origin);
    await p.getByRole('heading', { name: 'Launch unavailable' }).waitFor();
    await shot(p, 'launch-' + failure);
    await unstarted(p, calls);
    assert.equal(downloads, 1);
    if (failure === '404') {
      await button(p, 'Reload').click();
      await p.locator('.launch-start').waitFor();
      assert.equal(downloads, 2);
      await unstarted(p, calls);
      await p.waitForFunction(() =>
        performance
          .getEntriesByType('resource')
          .some((entry) => entry.name.includes('rock-occlusion')),
      );
      await shot(p, 'launch-recovered');
    } else if (failure === 'interrupted') {
      const profile = p.waitForResponse('**/api/profile');
      await button(p, 'START DIGGING').click();
      await p.locator('.dig:enabled').waitFor();
      await profile;
      assert.equal(calls.filter((path) => path.includes('signUp')).length, 1);
      assert.equal((await saved(p)).pendingRawPower, 0);
    }
    await context.close();
  }
  console.log(
    'Missing, interrupted and throwing launch modules, manual reload and guarded fallback passed',
  );
}
