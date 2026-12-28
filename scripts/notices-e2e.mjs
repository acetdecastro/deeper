import assert from 'node:assert/strict';

// Use real storage events and two pages sharing the same local save.
export async function verifyNotices(page) {
  const session = await page.context().newCDPSession(page);
  const size = async (width, height, top, bottom) => {
    await page.setViewportSize({ width, height });
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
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
        dig.bottom > rect('nav').top ||
        dig.height < 44 ||
        dig.width < 44 ||
        rect('nav').bottom !== innerHeight - bottom - 4 ||
        getComputedStyle(nav).backgroundColor !== 'rgba(0, 0, 0, 0)' ||
        document.documentElement.scrollWidth !== innerWidth
      )
        throw Error('Invalid notice layout at ' + innerWidth + 'x' + innerHeight);
      return ['canvas', '.hud', '.strip', '.dig', 'nav'].map((s) => rect(s).toJSON());
    });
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
  await page.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'deeper:save:v2') throw new DOMException('Storage full', 'QuotaExceededError');
      write.call(this, key, value);
    };
    window.restoreStorage = () => {
      Storage.prototype.setItem = write;
    };
    useGameStore.getState().saveGame();
  });
  await page.getByRole('button', { name: 'Save issue' }).click();
  await page
    .locator('dialog:modal')
    .getByText(/Storage full/)
    .waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(await geometry(), original);
  const other = await page.context().newPage();
  await other.goto(page.url());
  const dialog = page.locator('.tab-notice:modal');
  await dialog.waitFor();
  await dialog.getByText(/Storage full/).waitFor();
  assert.deepEqual(await geometry(), original);
  const ore = () => page.locator('.ore').textContent();
  const before = await ore();
  for (const viewport of [
    [375, 812, 44, 34],
    [375, 600, 44, 34],
    [320, 568, 0, 0],
  ]) {
    await size(...viewport);
    const [, , , dig, nav] = await geometry();
    await page.mouse.click(dig.x + dig.width / 2, dig.y + dig.height / 2);
    await page.mouse.click(nav.x + nav.width / 2, nav.y + nav.height / 2);
    await page.keyboard.press('Escape');
    assert(await dialog.isVisible());
    assert(await page.locator('.dig').isDisabled());
    assert.equal(await page.locator('nav [aria-current]').textContent(), 'DIG');
    assert.equal(await ore(), before);
    const action = await dialog.locator('button').boundingBox();
    assert(action.height >= 44 && action.y + action.height <= viewport[1] - viewport[3]);
  }
  await other.locator('.dig').click();
  const stored = await other.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    if (!useGameStore.getState().saveGame()) throw Error('Owner save failed');
    return JSON.parse(localStorage['deeper:save:v2']).ore;
  });
  await page.evaluate(() => window.restoreStorage());
  await dialog.getByText('Take Over Here').click();
  await other.locator('.tab-notice:modal').waitFor();
  assert.equal(Number(await ore()), stored);
  assert.equal(await page.locator('.save-warning').count(), 0);
  await page.locator('.dig').click();
  assert.equal(Number(await ore()), stored + 1);
  await geometry();
  await other.close();
  await session.detach();
  console.log('Offline, sync retry, failed save, blocking ownership and takeover passed');
}
