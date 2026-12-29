import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Width, height, safe top, bottom and both sides in CSS pixels.
const sizes = [
  [320, 568],
  [375, 600],
  [375, 667],
  [375, 812],
  [390, 844],
  [393, 852],
  [402, 874],
  [414, 896],
  [430, 932],
  [390, 844, 47, 34],
  [430, 642, 59, 34],
  [440, 642, 62, 34],
  [440, 656, 62, 34],
  [440, 745, 62, 34],
  [768, 896, 24, 20],
  [768, 897, 24, 20],
  [768, 900, 24, 20],
  [768, 1024, 24, 20],
  [820, 960, 24, 20],
  [834, 980, 24, 20],
  [640, 320],
  [667, 375],
  [740, 360],
  [812, 375],
  [844, 390],
  [844, 390, 0, 0, 44],
  [844, 390, 0, 0, 59],
  [1280, 720],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
];

async function measure(hint, sample) {
  const { camera } = await import('/src/rendering/viewport.ts');
  const { rig, clips } = await import('/src/rendering/assets.ts');
  const { origin } = await import('/src/rendering/machine.ts');
  const { width, height, top, bottom, side, step, fallback } = sample;
  const check = (pass, message) => {
    if (!pass) throw Error(`${JSON.stringify(sample)} ${message}`);
  };
  const box = (el) => el.getBoundingClientRect();
  const safe = (b) =>
    b.top >= top && b.left >= side && b.right <= width - side && b.bottom <= height - bottom;
  const rect = (selector) => box(document.querySelector(selector));
  const card = box(hint);
  const gap = (b) =>
    Math.max(card.top - b.bottom, b.top - card.bottom, card.left - b.right, b.left - card.right);
  const compact = (b) => [b.x, b.y, b.width, b.height].map(Math.round);

  check(innerWidth === width && innerHeight === height && !scrollY, 'initial viewport changed');
  check(document.documentElement.scrollWidth <= width, 'horizontal page overflow');
  check(parseFloat(getComputedStyle(document.querySelector('.mast')).paddingTop) === top, 'insets');
  check(safe(card), 'Mole outside safe area ' + compact(card));
  check(
    hint.scrollWidth <= hint.clientWidth + 1 && hint.scrollHeight <= hint.clientHeight + 1,
    'clipped hint',
  );
  const speech = hint.querySelector('p');
  check(
    speech?.innerText.includes('Mole') && speech.clientWidth && speech.clientHeight,
    'hidden message',
  );
  check(
    speech.scrollWidth <= speech.clientWidth + 1 && speech.scrollHeight <= speech.clientHeight + 1,
    'clipped message',
  );
  const spoken = (node) => node.textContent.replace(/\W/g, '');
  check(
    [...document.querySelectorAll('.shell [aria-live="polite"]')].some(
      (el) => spoken(el) === spoken(speech),
    ),
    'no matching live announcement',
  );
  for (const family of ['Jersey 10', 'Jersey 25']) {
    check(
      [...document.fonts].some(
        (f) => f.family.includes(family) && f.status === (fallback ? 'error' : 'loaded'),
      ),
      family + ' load state',
    );
  }
  const desktop = width >= 1180;
  const selector = desktop
    ? ['.dig', '.workshop .panel-title, .workshop .panel-toggle', '.hud']
    : ['.dig', '[data-tab="workshop"]', '[data-tab="world"]'];
  const marks = document.querySelectorAll('[data-tutorial-target]');
  check(marks.length === 1 && marks[0].matches(selector[step - 1]), 'incorrect highlight');
  const target = box(marks[0]);
  check(target.width && target.height && safe(target) && gap(target) >= 0, 'obscured highlight');
  check(hint.querySelectorAll('button').length === (step === 1 ? 1 : 2), 'hint actions');
  check(document.querySelectorAll('nav button').length === (desktop ? 0 : 3), 'navigation');
  if (desktop) {
    const toggle = document.querySelector('.workshop .panel-toggle');
    check(toggle.ariaExpanded === String(!sample.collapsed), 'Workshop changed state');
    if (step > 1 && !sample.collapsed) check(rect('.price:enabled').width, 'missing upgrade');
  }
  for (const el of document.querySelectorAll('.hud > *, .sync, .strip, .mast > *')) {
    const b = box(el);
    if (b.width) check(gap(b) >= 0, 'Mole covers ' + (el.className || el.tagName));
  }
  let hitTests = 0;
  let minTouch = Infinity;
  const buttons = '.tutorial button, .dig, nav button, .panel-toggle, .price:enabled, .mast button';
  for (const button of document.querySelectorAll(buttons)) {
    const b = box(button);
    if (sample.collapsed && button.matches('.price') && !b.width) continue;
    minTouch = Math.min(minTouch, b.width, b.height);
    check(
      safe(b) && b.width >= 44 && b.height >= 44,
      button.className + ' touch bounds ' + compact(b),
    );
    if (hint.contains(button)) {
      check(button.scrollWidth <= button.clientWidth + 1, button.textContent + ' clipped');
      const text = box(speech);
      check(
        text.bottom <= b.top ||
          text.top >= b.bottom ||
          text.right <= b.left ||
          text.left >= b.right,
        'speech under button',
      );
    } else check(gap(b) >= 0, button.className + ' under Mole');
    for (const y of [b.top + 2, b.top + b.height / 2, b.bottom - 2]) {
      check(
        button.contains(document.elementFromPoint(b.x + b.width / 2, y)),
        button.className + ' hit test',
      );
      hitTests++;
    }
  }

  // Use the same projection as crust.present. Check the union of every
  // registered recoil pose, including the extra pixel of downward shake.
  const canvas = rect('canvas');
  check(
    !canvas.x && !canvas.y && canvas.width === width && canvas.height === height,
    'tutorial changed scene framing',
  );
  const c = camera(canvas.width, canvas.height);
  const x = (v) => canvas.left + ((c.cx + v) * c.displayWidth) / c.w - c.cropLeft;
  const y = (v) => canvas.top + ((c.cy + v) * c.displayHeight) / c.h - c.cropTop;
  const clearance = (l, t, r, b) => gap({ left: x(l), top: y(t), right: x(r), bottom: y(b) + 1 });
  const rigGap = (id) => {
    const p = rig.layers.find((layer) => layer.id === id);
    return clearance(
      origin.x + p.x / 2,
      origin.y + (p.y + Math.min(...rig.poses)) / 2,
      origin.x + (p.x + p.w) / 2,
      origin.y + (p.y + p.h + Math.max(...rig.poses)) / 2,
    );
  };
  const miners = [...clips.values()].filter(
    (p) => p.id.startsWith('miner.') && p.id.endsWith('.32'),
  );
  const gaps = {
    roof: rigGap('rig.lamp.roof'),
    // The cockpit frame encloses every visible pixel of all pilot clips.
    cockpit: rigGap('rig.cockpit.foreground'),
    impact: clearance(-5, 106, 5, 115),
    miners: Math.min(
      ...c.feet.flatMap(([ax, ay], i) =>
        miners.flatMap((p) =>
          p.visibleBounds.map(([l, t, r, b]) =>
            clearance(
              ax + (i ? l - p.pivot.x : p.pivot.x - r),
              ay + t - p.pivot.y,
              ax + (i ? r - p.pivot.x : p.pivot.x - l),
              ay + b - p.pivot.y,
            ),
          ),
        ),
      ),
    ),
  };
  for (const [part, px] of Object.entries(gaps)) {
    check(Number.isFinite(px) && px >= 0, `Mole ${compact(card)} clearance to ${part}: ${px}px`);
    gaps[part] = Math.floor(px * 10) / 10;
  }
  return { ...sample, hint: compact(card), target: compact(target), gaps, minTouch, hitTests };
}

export async function verifyTutorialLayout(contextFor, origin) {
  const results = [];
  const shots = process.env.DEEPER_TUTORIAL_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  for (const fallback of [false, true]) {
    const context = await contextFor();
    try {
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      if (fallback) await page.route('**/assets/deeper/ui/*.woff2', (r) => r.abort());
      await page.goto(origin);
      await page.locator('.launch-start').click();
      await page.locator('.tutorial[data-step="1"]').waitFor();
      const canvas = await page.locator('canvas').elementHandle();
      for (const step of [1, 2, 3]) {
        const hint = page.locator(`.tutorial[data-step="${step}"]`);
        await hint.waitFor();
        const inspect = async (
          [width, height, top = 0, bottom = 0, side = 0],
          collapsed = false,
        ) => {
          const insets = { top, bottom, left: side, right: side };
          await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
          await page.setViewportSize({ width, height });
          await page.evaluate(async () => {
            await document.fonts.ready;
            for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          });
          await hint.waitFor();
          results.push(
            await hint.evaluate(measure, {
              width,
              height,
              top,
              bottom,
              side,
              fallback,
              step,
              collapsed,
            }),
          );
          if (shots)
            await page.screenshot({
              path: join(
                shots,
                [
                  fallback ? 'fallback' : 'jersey',
                  step,
                  width,
                  height,
                  top,
                  bottom,
                  side,
                  +collapsed,
                ].join('-') + '.png',
              ),
            });
        };
        if (step === 3) {
          await inspect([1440, 900], true);
          await page.locator('.workshop .panel-toggle').click();
          await page.locator('.world .panel-toggle').click();
        }
        for (const size of step === 3 ? sizes.toReversed() : sizes) await inspect(size);
        assert(await canvas.evaluate((el) => el.isConnected), 'hint or rotation remounted canvas');
        if (step === 1) {
          await page.locator('.dig').focus();
          await page.keyboard.down('Space');
          await page.locator('.price:enabled').first().waitFor();
          assert(await page.locator('.dig.holding').isVisible(), 'tutorial interrupted hold');
          assert.equal(await page.locator('.tutorial:visible').count(), 0);
          await page.keyboard.up('Space');
        } else if (step === 2) {
          await page.locator('.workshop .panel-toggle').click();
          await page.locator('.world .panel-toggle').click();
          await inspect([1440, 900], true);
          await hint.getByRole('button', { name: 'Got it' }).click();
        } else {
          await page.getByRole('navigation').getByText('WORLD').click();
          await page.locator('.world').waitFor();
          await page.locator('.tutorial').waitFor({ state: 'detached' });
          assert.equal(await page.locator('[data-tutorial-target]').count(), 0);
        }
      }
    } finally {
      await context.close();
    }
  }
  writeFileSync('test-results/tutorial-layout.json', JSON.stringify(results, null, 2));
  console.log(
    results.length,
    'Mole hint layouts passed, including font failure and desktop collapse',
  );
}
