import { verifyStartup } from './startup-e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { verifyLaunchSteel } from './launch-grounding.mjs';

const start = (page) => page.getByRole('button', { name: 'START DIGGING' });
const ready = (page) => page.locator('.dig:enabled').waitFor();
const save = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('deeper:save:v2')));
const sizes = [
  [375, 667],
  [390, 844],
  [430, 932],
  [768, 1024],
  [844, 390],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
  [1024, 960],
  [1024, 1024],
  [320, 568],
  [320, 840],
  [375, 600],
  [375, 812],
  [375, 900],
  [390, 844, 47, 34],
  [393, 852, 59, 34],
  [402, 874, 62, 34],
  [430, 642, 59, 34],
  [440, 642, 62, 34],
  [640, 320],
  [667, 375],
  [740, 360],
  [812, 375],
  [768, 768],
  [768, 896],
  [768, 897],
  [768, 900],
  [820, 960],
  [834, 980],
  [844, 390, 0, 21, 59],
];
async function geometry(page) {
  const session = await page.context().newCDPSession(page);
  const rows = [];
  for (const [width, height, top = 0, bottom = 0, left = 0] of sizes) {
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top, bottom, left, right: left },
    });
    await page.setViewportSize({ width, height });
    const result = await page.evaluate(
      async ({ width, height, top, bottom, left }) => {
        const { layout } = await import('/src/launch/layout.ts');
        await document.fonts.ready;
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const l = layout(width, height, { top, bottom, left, right: left });
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        const button = rect('.launch-start'),
          tag = rect('.promise'),
          logo = rect('.launch-controls h1'),
          depth = rect('.launch-depth'),
          copy = rect('.disclosure');
        const rigTop = l.deck - Math.round(393 * l.u);
        const clearance = l.split
          ? Math.min(button.left - l.cx - l.width / 2, l.cx - l.width / 2 - logo.right)
          : Math.min(rigTop - tag.bottom, depth.top - l.deck - (l.width * 111) / 384);
        const fit = [button, tag, logo, depth, copy, rect('.launch-help')].every(
          (b) =>
            b.top >= top &&
            b.bottom <= height - bottom &&
            b.left >= left &&
            b.right <= width - left,
        );
        return {
          width,
          height,
          top,
          bottom,
          left,
          clearance,
          fit,
          button: button.toJSON(),
          hit:
            document
              .elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)
              ?.closest('button') !== null,
          overflow: document.documentElement.scrollWidth > width,
        };
      },
      { width, height, top, bottom, left },
    );
    rows.push(result);
  }
  writeFileSync('test-results/launch-geometry.json', JSON.stringify(rows, null, 2));
  assert.deepEqual(
    rows.filter((r) => !r.fit || !r.hit || r.overflow || r.button.height < 44 || r.clearance < 0),
    [],
  );
  await session.detach();
  console.log(rows.length, 'launch geometries passed');
}
export async function verifyLaunch(contextFor, origin) {
  const context = await contextFor();
  const a = await context.newPage();
  await a.setViewportSize({ width: 390, height: 844 });
  const requests = [];
  a.on('request', (r) => requests.push(new URL(r.url()).pathname));
  await a.goto(origin);
  await start(a).waitFor();
  await a
    .locator('.launch-depth')
    .getByText(/\d.*km deep/)
    .waitFor();
  assert.equal(await save(a), null);
  assert.equal(requests.filter((p) => p === '/api/world').length, 1);
  assert(!requests.some((p) => /signUp|api\/(profile|dig)|panorama-v01/.test(p)));
  assert.equal(
    await a.evaluate(async () =>
      (await navigator.locks.query()).held.some((l) => l.name === 'deeper:game'),
    ),
    false,
  );
  await a.reload();
  await start(a).waitFor();
  await geometry(a);
  await verifyLaunchSteel(a);
  const b = await context.newPage();
  await b.goto(origin);
  await start(b).waitFor();
  assert.equal(await save(b), null);
  const signedIn = a.waitForResponse('**/api/profile');
  await start(a).evaluate((el) => {
    el.click();
    el.click();
    el.click();
  });
  await ready(a);
  const saved = await save(a);
  assert.deepEqual([saved.ore, saved.pendingRawPower], [0, 0]);
  await signedIn;
  assert.equal(requests.filter((p) => p.includes('signUp')).length, 1);
  assert(!requests.includes('/api/dig'));
  assert.equal(await b.locator('.dig').count(), 0);
  await a.locator('.dig').click();
  await start(b).press('Enter');
  await ready(b);
  assert.equal((await save(b)).ore, 1);
  await a.close();
  const assets = [];
  b.on('request', (r) => {
    if (r.url().includes('/assets/deeper/launch/')) assets.push(r.url());
  });
  await b.reload();
  await ready(b);
  assert.equal((await save(b)).ore, 1);
  assert.deepEqual(assets, []);
  assert.equal(await b.locator('.first-descent').count(), 0);
  // Keep the emulator identity but remove game data in this disposable
  // context. A Firebase session is not evidence of gameplay.
  const uid = await b.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    await auth.authStateReady();
    return auth.currentUser?.uid;
  });
  assert(uid);
  await b.close();
  const clean = await context.newPage();
  await clean.route('**/storage-fixture', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<title>Local fixture</title>' }),
  );
  await clean.goto(origin + '/storage-fixture');
  await clean.evaluate(async () => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('deeper:')) localStorage.removeItem(key);
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase('deeper:commits');
      req.onsuccess = resolve;
      req.onerror = reject;
    });
  });
  await clean.goto(origin);
  await start(clean).waitFor();
  assert.equal(await save(clean), null);
  const reused = clean.waitForResponse('**/api/profile');
  await start(clean).click();
  await reused;
  await ready(clean);
  assert.equal(
    await clean.evaluate(async () => (await import('/src/firebase.ts')).auth.currentUser.uid),
    uid,
  );
  await context.close();
  console.log(
    'Fresh startup, deferred signup, repeated activation, two-tab handoff and returning bypass passed',
  );

  for (const depth of [0, 34999, 35000, 35964, 2899999, 2900000, 6371000]) {
    const ctx = await contextFor(),
      p = await ctx.newPage();
    let count = 0;
    await p.route('**/api/world', (r) => {
      count++;
      return r.fulfill({ json: { total_depth_meters: depth } });
    });
    if (depth === 35000) await p.emulateMedia({ reducedMotion: 'reduce' });
    if (depth === 2899999) await p.route('**/*rock-occlusion*.png', (r) => r.abort());
    if (depth === 2900000) await p.route('**/*mist*.png', (r) => r.abort());
    if (depth === 6371000) await p.route('**/rig/bit.png', (r) => r.abort());
    await p.goto(origin);
    await start(p).waitFor();
    await p.waitForFunction(() => !document.querySelector('.launch-depth').innerText.includes('—'));
    await p.evaluate(() => document.fonts.ready);
    assert(await p.locator('.launch-depth').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (depth === 35964) {
      const box = await start(p).boundingBox();
      await p.mouse.move(box.x + 50, box.y + 20);
      await p.mouse.down();
      assert.equal(await save(p), null);
      await p.mouse.up();
      await p.setViewportSize({ width: 844, height: 390 });
    } else await start(p).press('Space');
    await ready(p);

    assert(
      (await p.locator('.layer b').innerText())
        .toLowerCase()
        .includes(depth < 35000 ? 'crust' : depth < 2900000 ? 'mantle' : 'core'),
    );
    const s = await save(p);
    assert.deepEqual([s.ore, s.pendingRawPower], [0, 0]);
    assert.equal(count, 1);
    await ctx.close();
  }
  console.log(
    'Seven live-depth boundaries, long labels, orientation, reduced motion and missing textures passed',
  );
  for (const scenario of [
    'offline',
    'auth-delay',
    'world-delay',
    'v1',
    'corrupt',
    'denied',
    'ledger',
  ]) {
    const ctx = await contextFor(),
      p = await ctx.newPage();
    const gate = Promise.withResolvers();
    if (scenario === 'offline') await p.route(/\/api\/world|accounts:signUp/, (r) => r.abort());
    if (scenario.endsWith('-delay'))
      await p.route(scenario === 'auth-delay' ? /accounts:signUp/ : /\/api\/world/, async (r) => {
        await gate.promise;
        await r.abort().catch(() => {});
      });
    await p.addInitScript((mode) => {
      if (mode === 'v1')
        localStorage.setItem(
          'deeper:save:v1',
          JSON.stringify({
            version: 1,
            ore: 17,
            pendingMeters: 0,
            totalContributedMeters: 1,
            confirmedGlobalDepthMeters: 0,
            drillLevel: 1,
            droneLevel: 0,
            capacitorLevel: 0,
            lastAccountedAt: Date.now(),
          }),
        );
      if (mode === 'corrupt') localStorage.setItem('deeper:save:v2', '{bad');
      if (mode === 'denied') {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          if (key.startsWith('deeper:')) throw Error('denied');
          return read.call(this, key);
        };
      }
      if (mode === 'ledger')
        IDBFactory.prototype.open = () => {
          throw Error('blocked');
        };
    }, scenario);
    await p.goto(origin);
    if (['ledger', 'denied'].includes(scenario)) {
      await p.getByText('Save unavailable').waitFor();
      assert.equal(await p.evaluate(() => localStorage['deeper:save:v2']), undefined);
    } else {
      if (!['v1', 'corrupt'].includes(scenario)) await start(p).click();
      await ready(p);
      gate.resolve();
      if (scenario === 'v1') assert.equal((await save(p)).ore, 17);
      else if (scenario === 'corrupt')
        assert.equal(
          await p.evaluate(() => localStorage['deeper:save:v2:corrupted_backup']),
          '{bad',
        );
      else assert.equal((await save(p)).pendingRawPower, 0);
    }
    await ctx.close();
  }
  console.log(
    'Delayed and offline entry, migration, corrupted save backup and unavailable storage recovery passed',
  );
  for (const scenario of ['hold', 'background', 'slow-art', 'boundary']) {
    const ctx = await contextFor();
    const p = await ctx.newPage();
    const gate = Promise.withResolvers();
    if (scenario === 'slow-art')
      await p.route('**/*rock-occlusion*.png', async (r) => {
        await gate.promise;
        await r.abort().catch(() => {});
      });
    let requests = 0;
    await p.route('**/api/world', (r) =>
      r.fulfill({ json: { total_depth_meters: ++requests === 1 ? 34999 : 35000 } }),
    );
    await p.goto(origin);
    await start(p).waitFor();
    await p.waitForFunction(() => !document.querySelector('.launch-depth').innerText.includes('—'));
    await p.waitForTimeout(scenario === 'boundary' ? 4700 : 850);
    const surface = await p.locator('.first-descent canvas').elementHandle();
    if (scenario === 'hold') {
      await start(p).hover();
      await p.mouse.down();
      await start(p).press('Enter');
    } else await start(p).click();
    if (scenario === 'background') {
      await p.locator('main[inert]').waitFor({ state: 'attached' });
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await ready(p);
    gate.resolve();
    if (scenario === 'hold') await p.mouse.up();
    if (scenario === 'boundary')
      await p
        .locator('.layer b')
        .filter({ hasText: /mantle/i })
        .waitFor();
    const snapshot = () => surface.evaluate((c) => c.toDataURL());
    const frame = await snapshot();
    await p.waitForTimeout(150);
    assert.equal((await snapshot()) === frame, true, 'detached launch surface kept drawing');
    assert.equal((await save(p)).pendingRawPower, 0);
    assert.equal((await save(p)).ore, 0);
    await ctx.close();
    console.log('Launch interruption passed', scenario);
  }
  await verifyStartup(contextFor, origin);
}
