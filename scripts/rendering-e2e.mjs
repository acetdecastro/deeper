import assert from 'node:assert/strict';

const sizes = [
  [375, 667],
  [390, 844],
  [393, 852], [402, 874], [440, 956], [1024, 960], [1024, 1024],
  [430, 932],
  [844, 390],
  [768, 1024],
  [1100, 620],
  [1180, 650],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
];

// Chromium overrides the env() insets used by the real stylesheet.
async function verifySafeAreas(page) {
  const session = await page.context().newCDPSession(page);
  const insets = (top = 0, bottom = 0, side = 0) =>
    session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top, bottom, left: side, right: side },
    });
  try {
    for (const [width, height, top = 0, bottom = 0, side = 0] of [
      [667, 375], [740, 360], [640, 320], [640, 511], [1000, 530],
      [844, 390, 0, 21], [812, 375, 0, 21], [812, 375, 0, 21, 44],
      [390, 844, 47, 34], [393, 852, 59, 34], [402, 874, 62, 34],
      [402, 874, 0, 34], [375, 600], [375, 600, 44, 34], [320, 568],
      [393, 750, 59, 34], [402, 745, 62, 34], [430, 741, 59, 34],
      [430, 750, 59, 34], [440, 745, 62, 34], [414, 661, 44, 34],
      [440, 661, 62, 34], [440, 838, 62, 34],
      [768, 1024, 24, 20], [768, 900], [768, 900, 24, 20],
      // At 768px wide the panoramic camera ends at 896px, then portrait starts.
      [768, 896, 24, 20], [768, 897, 24, 20], [768, 960, 24, 20],
      [820, 960, 24, 20], [834, 980, 24, 20],
      [430, 642, 59, 34], [430, 680, 59, 34], [440, 656, 62, 34], [440, 642, 62, 34],
      // The 720px media query uses viewport height.
      ...[719, 720, 721].map((h) => [414, h, 44, 34]),
      // Stage height excludes the mast (58+47) and navigation (69+34).
      // A 390px width keeps the aspect-ratio rule from masking the 740px cutoff.
      ...[614, 615, 616, 639, 640, 641, 739, 740, 741].map((h) => [390, h + 208, 47, 34]),
      // The compact mast and navigation use 44+44 and 47+34 pixels.
      ...[479, 480, 481, 519, 520, 521].map((h) => [375, h + 169, 44, 34]),
    ]) {
      await page.setViewportSize({ width, height });
      await insets(top, bottom, side);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas');
        return c.width === innerWidth && c.height === innerHeight;
      });
      await page.evaluate(async ({ top, bottom, side }) => {
        const { camera } = await import('/src/rendering/viewport.ts');
        const { origin } = await import('/src/rendering/machine.ts');
        const { rig } = await import('/src/rendering/assets.ts');
        const check = (ok, message) => {
          if (!ok) throw Error(`${innerWidth}×${innerHeight} (${top}/${bottom}/${side}) ${message}`);
        };
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const nav = rect('nav');
        const canvas = rect('canvas');
        const strip = rect('.strip');
        const landscape = innerWidth > innerHeight;
        const sideKeys = landscape && innerHeight <= 600;
        const limit = sideKeys ? innerHeight - bottom : nav.top;
        check(!scrollY && !canvas.x && !canvas.y && canvas.width === innerWidth &&
          canvas.height === innerHeight, 'initial framing');
        check(document.documentElement.scrollWidth === innerWidth, 'horizontal overflow');
        const style = (selector) => getComputedStyle(document.querySelector(selector));
        check(parseFloat(style('.mast').paddingTop) === top &&
          nav.bottom === innerHeight - bottom - 4, 'safe insets missing');
        for (const node of ['nav', 'nav>div']) {
          const wrapper = style(node);
          check(wrapper.padding === '0px' && wrapper.borderWidth === '0px' &&
            wrapper.backgroundColor === 'rgba(0, 0, 0, 0)' && wrapper.backgroundImage === 'none' &&
            wrapper.boxShadow === 'none', 'navigation must float over the cavern');
        }
        const keys = [...document.querySelectorAll('nav button')].map(b => b.getBoundingClientRect());
        check(keys.length === 3 && keys.every(k => Math.abs(k.width - keys[0].width) < 1), 'key widths');
        for (const [i, k] of keys.slice(1).entries())
          check((sideKeys ? k.top - keys[i].bottom : k.left - keys[i].right) === 7, 'key gap');

        // Match crust.present's rounded destination and include the 1px impact shake.
        const c = camera(canvas.width, canvas.height);
        if (innerWidth === 768 && (innerHeight === 896 || innerHeight === 897)) {
          const portrait = c.placements.some((p) => p.asset === 'upper-vault');
          check(portrait === (innerHeight === 897), 'unexpected camera at tablet boundary');
        }
        const y = (world) => canvas.top + (c.cy + world) * c.displayHeight / c.h - c.cropTop;
        const frame = rig.layers.find((p) => p.id === 'rig.cockpit.foreground');
        check(rect('.hud').bottom <= y(origin.y + (frame.y - 2) / 2), 'HUD covers cockpit');
        // Highest possible edges, even at full rebound. Shake only moves down.
        const roof = rig.layers.find((p) => p.id === 'rig.lamp.roof');
        check(rect('.hud').bottom <= y(origin.y + (roof.y - 2) / 2), 'HUD covers roof light');
        if (!sideKeys) check(y(110) + 1 < nav.top, 'navigation covers impact');
        if (landscape) {
          const center = canvas.left + c.cx * c.displayWidth / c.w - c.cropLeft;
          const halfRig = rig.canvas.width / 2 * c.displayWidth / c.w;
          check(rect('.sync').right < center - halfRig, 'Sync covers rig');
          if (sideKeys) {
            check(nav.left > center + halfRig, 'side navigation covers rig');
            check(Math.max(strip.right, rect('.dig').right) < center - halfRig, 'controls cover rig');
            check(rect('.sync').bottom <= strip.top, 'sync covers status');
          } else {
            check(Math.min(strip.left, rect('.dig').left) > center + halfRig, 'controls cover rig');
          }
        } else {
          check(y(110) + 1 < strip.top, 'status covers impact');
        }
        function target(button, limit) {
          const b = button.getBoundingClientRect();
          check(b.width >= 44 && b.height >= 44 && b.top >= top && b.bottom <= limit &&
            b.left >= side && b.right <= innerWidth - side, button.textContent + ' out of bounds');
          for (const sample of [b.top + 2, b.top + b.height / 2, b.bottom - 2])
            check(button.contains(document.elementFromPoint(b.left + b.width / 2, sample)),
              button.textContent + ' obstructed');
        }
        target(document.querySelector('.dig'), limit);
        for (const tab of document.querySelectorAll('nav button')) target(tab, innerHeight - bottom);
        const sync = document.querySelector('.sync button');
        // Secondary details may sit below the fold on short portrait screens.
        if (!landscape && sync.getBoundingClientRect().top >= nav.top)
          sync.scrollIntoView({ block: 'center' });
        target(sync, limit);
        window.scrollTo(0, 0);
      }, { top, bottom, side });
    }
  } finally {
    await insets();
    await session.detach();
  }
  console.log('Safe-area controls, hit targets, cockpit and impact clearance passed');
}

export async function verifyLayouts(page, dig) {
  const balance = async () => Number((await page.locator('.ore').textContent()).replaceAll(',', ''));
  const initialOre = await balance();
  const start = await page.evaluate(() => performance.now());
  assert(await page.locator('dialog:modal').isVisible());
  await page.getByRole('button', { name: 'Dismiss' }).click();
  // This returning miner has one drone. Dismissal may only accrue elapsed passive ore.
  assert((await balance()) - initialOre <= 1 + (await page.evaluate(() => performance.now()) - start) / 1000);
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (const family of ['Jersey 10', 'Jersey 25']) {
      if (![...document.fonts].some(f => f.family.includes(family) && f.status === 'loaded'))
        throw Error('Missing ' + family);
    }
  });
  await page.locator('img[src$="deeper-sleeper-wake.png"]').waitFor();
  assert.equal(await page.getByText('Welcome back!', { exact: true }).count(), 0);
  await page.locator('img[src$="deeper-sleeper-wake.png"]').waitFor({state:'detached'});
  await page.evaluate(() => window.scrollTo(0, 0));
  await verifySafeAreas(page);
  const selected = page.locator('nav [aria-current]');
  const surface = (el) => el.evaluate(e => getComputedStyle(e, '::before').borderImageSource);
  assert.match(await surface(selected), /nav-selected-v01/);
  await selected.hover();
  await page.mouse.down();
  assert.match(await surface(selected), /nav-selected-pressed/);
  await page.mouse.up();
  assert(await page.locator('nav [aria-current] img:visible').evaluate(img =>
    img.src.includes('selected') && img.naturalWidth === img.width));
  await dig(page).hover();
  await page.mouse.down();
  assert.match(await surface(dig(page)), /dig-primary-(pressed|hold)/);
  await page.clock.runFor(350);
  await page.waitForSelector('.dig.holding');
  assert.match(await surface(dig(page)), /dig-primary-hold/);
  await page.mouse.up();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const wide = width >= 1180 && height >= 650;
    await page.locator(wide ? '.world .self' : 'nav').waitFor();
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas');
      return Math.abs(c.width / c.height - c.clientWidth / c.clientHeight) < 0.05;
    });
    assert.equal(await page.locator('canvas').count(), 1);
    await page.evaluate(async () => {
      const { camera } = await import('/src/rendering/viewport.ts');
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const box = rect('canvas');
      const c = camera(box.width, box.height);
      const y = (world) => box.top + (c.cy + world) * c.displayHeight / c.h - c.cropTop;
      if (rect('.hud').bottom > y(-133.5)) throw Error('Rebounding roof behind HUD at ' + innerWidth);
      const strip = rect('.strip');
      if (strip.left < innerWidth / 2 && strip.right > innerWidth / 2 && strip.top <= y(110) + 1)
        throw Error('Impact behind strip at ' + innerWidth);
    });
    assert((await page.getByRole('progressbar').boundingBox()).width > 100);
    const box = await dig(page).boundingBox();
    const sideKeys = !wide && width > height && height <= 600;
    const bottom = wide || sideKeys ? height : (await page.locator('nav').boundingBox()).y;
    assert(box.y >= 0 && box.y + box.height <= bottom, 'DIG above navigation at ' + width);
    if (!wide && width > height) {
      const edge = width === 844 ? 232 : width * 0.26;
      const sync = await page.locator('.sync').boundingBox();
      const strip = await page.locator('.strip').boundingBox();
      assert(sync.x >= 0 && sync.x + sync.width <= edge, 'left of landscape drill');
      for (const control of [box, strip])
        assert(sideKeys ? control.x >= 0 && control.x + control.width <= edge :
          control.x >= width - edge && control.x + control.width <= width, 'outside landscape drill');
      if (sideKeys) assert((await page.locator('nav').boundingBox()).x >= width - edge);
    } else {
      assert(Math.abs(box.x + box.width / 2 - width / 2) < 2, 'centered controls at ' + width);
    }
    if (wide) {
      await verifyWorkshop(page);
      const left = await page.locator('.workshop').boundingBox();
      const right = await page.locator('.world').boundingBox();
      assert(left.x >= 0 && left.x + left.width <= box.x);
      assert(right.x >= box.x + box.width && right.x + right.width <= width);
    }
    await page.screenshot({ path: 'test-results/view-' + width + 'x' + height + '.png' });
    if ([375, 390, 768].includes(width)) {
      await page.getByRole('navigation').getByText('WORKSHOP').click();
      await verifyWorkshop(page);
      await page.getByRole('navigation').getByText('DIG', { exact: true }).click();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await verifyDesktopModes(page, dig);
  await page.reload();
  const restore = page.getByRole('button', { name: 'Show HUD' });
  await restore.waitFor();
  await page.waitForFunction(() => document.querySelector('canvas').width === 1440);
  await page.screenshot({ path: 'test-results/cinematic-reloaded.png' });
  await restore.click();
  await page.locator('.world .self').waitFor();
  console.log('Viewport, orientation, current player and cinematic persistence passed');
}

export async function verifyWorkshop(page) {
  const shop = page.locator('.workshop');
  assert.equal(await shop.locator('.upgrade-row').count(), 3);
  assert.equal(await shop.locator('canvas,dl').count(), 0);
  const box = await shop.boundingBox();
  assert(box.height < page.viewportSize().height * 0.6);
  assert(await shop.evaluate((el) => el.scrollHeight <= el.clientHeight));
}

async function verifyDesktopModes(page, dig) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const canvas = await page.locator('canvas').elementHandle();
  const camera = () =>
    canvas.evaluate((c) => {
      const { x, y, width, height } = c.getBoundingClientRect();
      return [
        c.isConnected,
        x,
        y,
        width,
        height,
        c.width,
        c.height,
        ...c.getContext('2d').getTransform().toFloat64Array(),
      ];
    });
  const initial = await camera();
  assert.deepEqual(initial.slice(0, 5), [true, 0, 0, 1440, 900]);
  const large = await dig(page).boundingBox();
  // Monitor new timers and image decodes through a full in-place round trip.
  await page.evaluate(() => {
    window.restarts = [];
    for (const [owner, key] of [
      [window, 'setInterval'],
      [HTMLImageElement.prototype, 'decode'],
    ]) {
      const original = owner[key];
      owner[key] = function (...args) {
        window.restarts.push(key);
        return original.apply(this, args);
      };
    }
  });
  for (const [name, content] of [
    ['Workshop', '.upgrade-row'],
    ['World', '.world ol'],
  ]) {
    await button('Collapse ' + name).click();
    assert(await page.locator(content).first().isHidden());
    await button('Expand ' + name).click();
    assert(await page.locator(content).first().isVisible());
  }
  await page.screenshot({ path: 'test-results/standard.png' });
  await button('Cinematic mode').click();
  assert.equal(
    await page
      .locator(
        '.panel:visible,.mast h1:visible,.ore:visible,.strip:visible,.sync:visible,.info:visible',
      )
      .count(),
    0,
  );
  assert((await dig(page).boundingBox()).width < large.width);
  await page.screenshot({ path: 'test-results/cinematic.png' });
  assert.deepEqual(await camera(), initial);
  await page.evaluate(() =>
    document.body.appendChild(document.createElement('dialog')).showModal(),
  );
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert(await button('Show HUD').isVisible());
  await page.keyboard.press('Escape');
  await button('Cinematic mode').click();
  await button('Show HUD').click();
  assert.deepEqual(await camera(), initial);
  assert.deepEqual(await page.evaluate(() => window.restarts), []);
  await button('Cinematic mode').click();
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
  await next.route('**/assets/deeper/ui/*', (route) => route.abort());
  await next.route('**/assets/deeper/rig/*.png', (route) => route.abort());
  await next.route('**/assets/deeper/characters/**/*.png', (route) => route.abort());
  await next.route('**/assets/deeper/environments/crust/*.png', route => route.abort());
  await next.goto(page.url());
  // The real IndexedDB inspection can outlast navigation. Start the paused
  // clock's paint window only once the gameplay canvas has mounted.
  await next.locator('.cavern canvas').waitFor({ state: 'attached' });
  await next.clock.runFor(200);
  assert(
    await next.locator('canvas').evaluate((c) => {
      const ctx = c.getContext('2d');
      return ctx.getImageData(c.width / 2, c.height / 2, 1, 1).data[3] > 0;
    }),
  );
  assert(await dig(next).isVisible());
  assert(await next.locator('.dig img').evaluate(i => !i.naturalWidth));
  await dig(next).click();
  await next.clock.runFor(200);
  assert.deepEqual(failures, []);
  await page.getByText('Active in another tab').waitFor();
  assert(await page.locator('.dig').isDisabled());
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
        averageMs: +((times[90]-times[0])/90).toFixed(2),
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

// Boundary fixtures live in a disposable emulator tab after the network assertions.
export async function verifyHud(page) {
  await page.setViewportSize({width: 320, height: 568});
  await page.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    useGameStore.setState({ ore: 1234567890123, drillLevel: 99, droneLevel: 100, capacitorLevel: 5 });
  });
  const canvas = await page.locator('canvas').elementHandle();
  await page.getByRole('navigation').getByText('WORKSHOP').click();
  await page.locator('.maximum').first().waitFor();
  assert.equal(await page.locator('.maximum:disabled').count(), 2);
  assert(await page.locator('.price').first().isEnabled());
  assert(await page.locator('.ore').evaluate(e => e.scrollWidth <= e.clientWidth));
  assert(await page.locator('.upgrade-row').evaluateAll(rows => rows.every(e => e.scrollWidth <= e.clientWidth)));
  await page.getByRole('navigation').getByText('WORLD').click();
  await page.locator('.score-row').first().waitFor();
  assert(await page.locator('.score-row').evaluateAll(rows => rows.every(e =>
    e.scrollWidth <= e.clientWidth && e.querySelector('.avatar') && e.querySelector('.player-name').clientWidth > 40)));
  await page.getByRole('navigation').getByText('DIG', {exact:true}).click();
  assert(await canvas.evaluate(c => c.isConnected));
}
