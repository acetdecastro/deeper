import assert from 'node:assert/strict';

// Step the real guest flow. Hold only the selected decode completion, with
// pixels already available, so a release can land exactly between two frames.
export async function verifyTransfer(contextFor, origin) {
  for (const mode of ['animated', 'rotate', 'late-mask', 'motion', 'slow-crust', 'stalled-crust']) {
    const context = await contextFor();
    const page = await context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/world', (r) => r.fulfill({ json: { total_depth_meters: 0 } }));
    if (mode === 'motion') await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((mode) => {
      const gate = Promise.withResolvers();
      const state = (window.transfer = { pending: 0, frames: [], release: gate.resolve });
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function () {
        state.pending++;
        await decode.call(this);
        state.pending--;
        const mask = this.src.includes('rock-occlusion');
        const crust = this.src.endsWith('/excavation.png');
        if (mask) state.mask = true;
        if (crust) state.crust = true;
        if ((mask && mode === 'late-mask') || (crust && mode.endsWith('-crust')))
          await gate.promise;
      };
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        draw.call(this, image, ...args);
        if (image.src?.includes('rock-occlusion') && this.canvas.closest('.first-descent')) {
          const [, y, , height] = args;
          const { width: w, height: h } = this.canvas;
          const rgba = this.getImageData(0, 0, w, h).data;
          let holes = 0;
          for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) holes++;
          state.frames.push({ centered: y === Math.round((h - height) / 2), holes });
        }
      };
    }, mode);
    await page.clock.install();
    await page.goto(origin);
    await page.waitForFunction(() => transfer.mask && transfer.crust && transfer.pending === 0);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.locator('.launch-start').evaluate((el) => el.click());
    await page.locator('main[inert]').waitFor({ state: 'attached' });
    await page.waitForFunction(() => !!localStorage.getItem('deeper:save:v2'), null, {
      polling: 20,
    });
    await page.evaluate(() => {
      const main = document.querySelector('main');
      const observer = new MutationObserver(() => {
        if (main.inert) return;
        observer.disconnect();
        const c = main.querySelector('.cavern canvas');
        transfer.reveal = c.dataset.painted;
        const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        transfer.nonempty = rgba.some((v, i) => i % 4 === 3 && v === 255);
      });
      observer.observe(main, { attributes: true, attributeFilter: ['inert'] });
    });
    const release = () => page.evaluate(() => transfer.release());
    const frames = () => page.evaluate(() => transfer.frames);
    const locked = () => page.locator('main[inert] .dig:disabled').count();
    await page.clock.fastForward(32);
    if (mode === 'rotate') {
      await page.clock.fastForward(220 - 32);
      assert.equal(await locked(), 1);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.locator('.first-descent canvas[width="844"]').waitFor({ state: 'attached' });
      await page.waitForFunction(() => transfer.pending === 0, null, { polling: 20 });
      await page.clock.runFor(500);
      assert.equal(await locked(), 0);
      assert.equal(await page.locator('.cavern canvas').evaluate((c) => c.clientWidth), 844);
    } else if (mode === 'late-mask' || mode === 'motion') {
      if (mode === 'motion') await page.emulateMedia({ reducedMotion: 'no-preference' });
      else await release();
      await page.clock.runFor(96);
      assert.equal(await locked(), 0, mode + ' resumed animated entry');
      assert.deepEqual(await frames(), []);
    } else {
      await page.clock.fastForward(546 - 32);
      assert.equal(await locked(), 1);
      assert.equal((await frames())[0]?.centered, false);
      // fastForward skips intervening animation ticks, unlike runFor.
      await page.clock.fastForward(610 - 546);
      assert.equal(await locked(), 1);
      if (mode === 'animated') {
        assert.deepEqual((await frames())[1], { centered: true, holes: 0 });
      } else {
        assert.equal(await page.locator('.cavern canvas').getAttribute('data-painted'), 'fallback');
        await page.clock.fastForward(160);
        assert.equal(await locked(), 1);
        if (mode === 'slow-crust') await release();
        else await page.clock.fastForward(350);
      }
      await page.clock.runFor(100);
      assert.equal(await locked(), 0, mode + ' did not reveal destination');
      assert(
        (await frames()).some((f) => f.centered && !f.holes),
        mode,
      );
    }
    assert.equal(
      await page.evaluate(() => transfer.reveal),
      mode === 'stalled-crust' ? 'fallback' : 'ready',
    );
    assert(await page.evaluate(() => transfer.nonempty), mode + ' revealed a blank canvas');
    await page.locator('.dig:enabled').waitFor();
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('deeper:save:v2')));
    assert.deepEqual([save.ore, save.pendingRawPower], [0, 0]);
    await context.close();
  }
  console.log(
    'Covered 546 to 610 ms jump, rotation, late mask, motion change and slow Crust arrival passed',
  );
}
