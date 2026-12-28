import assert from 'node:assert/strict';

// Use real storage events and two pages sharing the same local save.
export async function verifyNotices(page) {
  const session = await page.context().newCDPSession(page);
  const size = async (width, height, top, bottom) => {
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  };
  const geometry = () =>
    page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const nav = document.querySelector('nav');
      const bottom = parseFloat(getComputedStyle(document.querySelector('.shell')).paddingBottom);
      const dig = rect('.dig');
      if (
        (nav && dig.right > rect('nav').left && dig.bottom > rect('nav').top) ||
        dig.bottom > innerHeight - bottom ||
        dig.height < 44 ||
        dig.width < 44 ||
        (nav && rect('nav').bottom !== innerHeight - bottom - 4) ||
        (nav && getComputedStyle(nav).backgroundColor !== 'rgba(0, 0, 0, 0)') ||
        document.documentElement.scrollWidth !== innerWidth
      )
        throw Error('Invalid notice layout at ' + innerWidth + 'x' + innerHeight);
      return ['canvas', '.hud', '.strip', '.dig', 'nav'].map((s) =>
        document.querySelector(s) ? rect(s).toJSON() : null,
      );
    });
  const sizes = [
    [375, 812, 44, 34],
    [375, 600, 44, 34],
    [320, 568, 0, 0],
    [390, 844, 47, 34],
    [430, 932, 59, 34],
    [844, 390, 0, 21],
    [1280, 800, 0, 0],
    [1440, 900, 0, 0],
  ];
  const desktop = sizes.slice(-2);
  const baseline = new Map();
  async function measure(viewports, cinematic) {
    for (const viewport of viewports) {
      await size(...viewport);
      baseline.set(viewport.join() + cinematic, await geometry());
    }
  }
  await measure(sizes, false);
  await page.getByRole('button', { name: 'Cinematic mode' }).click();
  await measure(desktop, true);
  await page.getByRole('button', { name: 'Show HUD' }).click();
  await size(375, 812, 0, 0);
  const original = await geometry();
  await page.locator('.dig').click();
  await page.route('**/api/world', (r) => r.abort());
  await page.route('**/api/dig', (r) => r.fulfill({ status: 503, json: { error: 'Unavailable' } }));
  await page.locator('.sync button').click();
  await page
    .locator('.sync')
    .getByText(/Retrying in/)
    .waitFor();
  await page.getByText('Offline', { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  // Deny only game writes in this page, leaving ownership messages and auth intact.
  const denyWrites = () =>
    page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'deeper:save:v2') throw new DOMException('Storage full', 'QuotaExceededError');
        write.call(this, key, value);
      };
      window.restoreStorage = () => {
        Storage.prototype.setItem = write;
      };
    });
  await denyWrites();
  await page.locator('.dig').click(); // Let autosave surface the failure.
  await page.getByRole('button', { name: 'Save issue' }).click();
  await page
    .locator('dialog:modal')
    .getByText(/Storage full/)
    .waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(await geometry(), original);
  const dialog = page.locator('.tab-notice:modal');
  const other = await page.context().newPage();
  await other.addInitScript(() => {
    window.BroadcastChannel = undefined;
  });
  await other.route('**/api/dig', (r) => r.abort());
  await other.goto(page.url());
  await dialog.getByText(/Storage full/).waitFor();
  await other.getByText('Waiting for the other tab').waitFor();
  assert(await other.locator('.dig').isDisabled());
  assert.deepEqual(await geometry(), original);
  const ore = () => page.locator('.ore').textContent();

  async function checkBlocked(viewports, mode) {
    const before = await ore();
    for (const viewport of viewports) {
      await size(...viewport);
      const actual = await geometry();
      assert.deepEqual(actual, baseline.get(viewport.join() + mode.includes('cinematic')));
      const [, , , dig, nav] = actual;
      await page.mouse.click(dig.x + dig.width / 2, dig.y + dig.height / 2);
      if (nav) {
        await page.mouse.click(nav.x + nav.width / 2, nav.y + nav.height / 2);
        assert.equal(await page.locator('nav [aria-current]').textContent(), 'DIG');
      }
      await page.keyboard.press('Escape');
      await page.keyboard.press('Space');
      await page.keyboard.press('Enter');
      assert(await dialog.isVisible());
      assert(await page.locator('.dig').isDisabled());
      assert.equal(await ore(), before);
      const action = await dialog.locator('button').boundingBox();
      assert(action.height >= 44 && action.y + action.height <= viewport[1] - viewport[3]);
      assert(
        await dialog.evaluate(
          (d) => d.scrollHeight <= d.clientHeight && d.scrollWidth <= d.clientWidth,
        ),
      );
      if ([375, 1280].includes(viewport[0]))
        await page.screenshot({
          path: `test-results/tabs/${mode}-${viewport[0]}x${viewport[1]}.png`,
        });
    }
  }
  await checkBlocked(sizes, 'failure');
  await page.evaluate(() => window.restoreStorage());
  await dialog.getByText('Retry save').click();
  await dialog.getByText('Take Over Here').waitFor();
  await checkBlocked(sizes, 'takeover');
  await other.locator('.dig:enabled').click();
  const expected = await other.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const { ore, pendingRawPower, unresolvedSubmission } = useGameStore.getState();
    if (JSON.parse(localStorage['deeper:save:v2']).ore >= ore) throw Error('Expected unsaved dig');
    return { ore, pendingRawPower, unresolvedSubmission };
  });
  await dialog.getByText('Take Over Here').click();
  await page.locator('.dig:enabled').waitFor();
  await other.getByText('Take Over Here').waitFor();
  assert.equal(Number(await ore()), expected.ore);
  assert.equal(await page.locator('.save-warning').count(), 0);
  const save = () => page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  const { ore: balance, pendingRawPower, unresolvedSubmission } = await save();
  assert.deepEqual({ ore: balance, pendingRawPower, unresolvedSubmission }, expected);
  await page.locator('.dig').click();
  assert.equal(Number(await ore()), expected.ore + 1);
  await geometry();
  await page.getByRole('button', { name: 'Cinematic mode' }).click();
  await denyWrites();
  await other.getByText('Take Over Here').click();
  await dialog.getByText(/Storage full/).waitFor();
  await checkBlocked(desktop, 'failure-cinematic');
  await page.evaluate(() => window.restoreStorage());
  await dialog.getByText('Retry save').click();
  await dialog.getByText('Take Over Here').waitFor();
  assert.equal((await save()).ore, expected.ore + 1);
  await checkBlocked(desktop, 'cinematic');
  await other.close();
  await dialog.getByText('Take Over Here').click();
  await page.locator('.dig:enabled').waitFor();
  assert.equal((await save()).ore, expected.ore + 1);
  await session.detach();
  console.log('Offline, sync retry, failed save, blocking ownership and takeover passed');
}

// No manual saves. With no synchronization until the last step, the persisted
// and in-memory balances must both progress from zero to three to four.
export async function verifyUnsavedTransfer(page) {
  const context = page.context();
  const b = await context.newPage();
  const saved = () => page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  const check = async (amount) => {
    const { ore, pendingRawPower, drillLevel, droneLevel, capacitorLevel } = await saved();
    assert.deepEqual(
      [ore, pendingRawPower, drillLevel, droneLevel, capacitorLevel],
      [amount, amount, 0, 0, 0],
    );
  };
  const take = page.getByText('Take Over Here');
  await b.clock.install();
  await b.goto(page.url());
  await take.waitFor();
  await b.locator('.dig:enabled').waitFor();
  // Hold the third dig across handoff. Freeze only the game timers.
  await b.clock.pauseAt(new Date((await b.evaluate(() => Date.now())) + 1000));
  await b.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    useGameStore.getState().dig();
    useGameStore.getState().dig();
    document.activeElement.blur();
  });
  await b.keyboard.down('Space');
  assert.equal(await b.locator('.ore').textContent(), '3');
  await check(0);
  await take.evaluate((button) => {
    button.click();
    button.click();
  });
  await b.getByText('Take Over Here').waitFor();
  await b.clock.runFor(1200);
  await b.keyboard.up('Space');
  assert.equal(await b.locator('.ore').textContent(), '3');
  assert(await b.locator('.dig').isDisabled());
  await check(3);
  await page.locator('.dig:enabled').click();
  assert.equal(await page.locator('.ore').textContent(), '4');
  await check(3);
  const c = await context.newPage();
  await c.route('**/api/dig', (r) => r.abort());
  await c.goto(page.url());
  await c.locator('.dig:enabled').waitFor();
  await check(4);
  assert(await page.locator('.dig').isDisabled());
  assert(await b.locator('.dig').isDisabled());
  await b.clock.resume();
  const session = await context.newCDPSession(c);
  // A lifecycle freeze can run pagehide and voluntarily release the lock.
  // Suspend JavaScript mid-task to model a genuinely unresponsive holder.
  await session.send('Debugger.enable');
  const paused = new Promise((resolve) => session.once('Debugger.paused', resolve));
  await session.send('Runtime.evaluate', { expression: 'setTimeout(() => { debugger; }, 0)' });
  await paused;
  await take.click();
  await page.getByText('Waiting for the other tab').waitFor();
  assert(await page.locator('.dig').isDisabled());
  const queue = await page.evaluate(() => navigator.locks.query());
  assert.equal(queue.pending.filter((lock) => lock.name === 'deeper:game').length, 1);
  await c.close();
  await page.locator('.dig:enabled').waitFor();
  await check(4);
  console.log('Three-tab transfer, held Space, frozen owner closure and 4 ore / 4 pending passed');
}
