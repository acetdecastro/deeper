import assert from 'node:assert/strict';

const sizes = [
  [375, 667],
  [390, 844],
  [430, 932],
  [844, 390],
  [768, 1024],
  [1100, 620],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
];

export async function verifyLayouts(page, dig) {
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const wide = width >= 1280;
    await page.locator(wide ? '.world .self' : 'nav').waitFor();
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas');
      return Math.abs(c.width / c.height - c.clientWidth / c.clientHeight) < 0.05;
    });
    assert.equal(await page.locator('canvas').count(), 1);
    assert((await page.getByRole('progressbar').boundingBox()).width > 100);
    const box = await dig(page).boundingBox();
    const bottom = wide ? height : (await page.locator('nav').boundingBox()).y;
    assert(box.y >= 0 && box.y + box.height <= bottom, 'DIG above navigation at ' + width);
    assert(Math.abs(box.x + box.width / 2 - width / 2) < 2, 'centered controls at ' + width);
    if (wide) {
      const left = await page.locator('.workshop').boundingBox();
      const right = await page.locator('.world').boundingBox();
      assert(left.x >= 0 && left.x + left.width <= box.x);
      assert(right.x >= box.x + box.width && right.x + right.width <= width);
    }
    await page.screenshot({ path: 'test-results/view-' + width + 'x' + height + '.png' });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Cinematic mode' }).click();
  assert.equal(await page.locator('.panel').count(), 0);
  await page.reload();
  const restore = page.getByRole('button', { name: 'Show panels' });
  await restore.waitFor();
  await page.waitForFunction(() => document.querySelector('canvas').width === 1440);
  await page.screenshot({ path: 'test-results/cinematic.png' });
  await restore.click();
  await page.locator('.world .self').waitFor();
  console.log('Viewport, orientation, current player and cinematic persistence passed');
}

export async function verifyShortcuts(page, dig) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.world').waitFor();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  const ore = async () => Number(await page.locator('.ore').textContent());
  const before = await ore();
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await dig(page).hover();
  await page.mouse.down();
  await page.clock.runFor(990);
  await page.mouse.up();
  await page.keyboard.up('Space');
  await page.clock.runFor(500);
  assert.equal(await ore(), before + 6);
  await page.locator('select').focus();
  await page.locator('select').press('Space');
  await page.keyboard.press('Escape');
  await page.clock.runFor(300);
  assert.equal(await ore(), before + 6);
  await page.evaluate(() => {
    document.activeElement.blur();
    document.body.appendChild(document.createElement('dialog')).showModal();
  });
  await page.keyboard.press('Space');
  await page.evaluate(() => document.querySelector('dialog').remove());
  assert.equal(await ore(), before + 6);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.runFor(1000);
  const pixels = () => page.locator('canvas').evaluate((c) => c.toDataURL());
  const still = await pixels();
  await page.clock.runFor(500);
  assert.equal(still === (await pixels()), true);
  await page.keyboard.press('Space');
  await page.clock.runFor(50);
  assert.equal(await ore(), before + 7);
  assert.notEqual(still === (await pixels()), true);
  const next = await page.context().newPage();
  // Force real decode failures without making a request outside the local origin.
  const failures = [];
  next.on('pageerror', (error) => failures.push(error.message));
  await next.route('**/assets/deeper/**/*.svg', (route) => route.abort());
  await next.goto(page.url());
  await next.clock.runFor(200);
  assert(
    await next.locator('canvas').evaluate((c) => {
      const ctx = c.getContext('2d');
      return ctx.getImageData(c.width / 2, c.height / 2, 1, 1).data[3] > 0;
    }),
  );
  await dig(next).click();
  await next.clock.runFor(200);
  assert.deepEqual(failures, []);
  await page.getByText('Active in another tab').waitFor();
  assert(await dig(page).isDisabled());
  await page.keyboard.press('Space');
  assert.equal(await ore(), before + 7);
  await next.close();
  console.log(
    'Shared Space and pointer hold, forms, dialogs, reduced motion and second tab passed',
  );
}

// A real browser clock, separate from the accelerated economy tests.
export async function sampleFrames(page) {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.keyboard.down('Space');
    const metrics = await page.evaluate(async () => {
      const times = [];
      for (let n = 0; n <= 90; n++) times.push(await new Promise(requestAnimationFrame));
      const gaps = times
        .slice(1)
        .map((v, i) => v - times[i])
        .sort((a, b) => a - b);
      const c = document.querySelector('canvas');
      return {
        fps: Math.round(90000 / (times[90] - times[0])),
        medianMs: +gaps[45].toFixed(1),
        p95Ms: +gaps[85].toFixed(1),
        maxMs: +gaps[89].toFixed(1),
        pixels: c.width * c.height,
        heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576),
      };
    });
    await page.screenshot({ path: 'test-results/holding-' + width + '.png' });
    await page.keyboard.up('Space');
    console.log('Chromium hold', width, JSON.stringify(metrics));
  }
}
