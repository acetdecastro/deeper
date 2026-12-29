// node --import tsx scripts/audio/layouts.mjs [review-folder]
// Exercise the built client with loopback fixtures. No application server required.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { camera } from '../../src/rendering/viewport.ts';
import { clips, rig } from '../../src/rendering/assets.ts';
import { origin as rigOrigin } from '../../src/rendering/machine.ts';
import { fixtures, origin } from './fixture.mjs';

const folder = process.argv[2];
if (folder) for (const dir of ['Evidence', 'Screenshots']) mkdirSync(join(folder, dir), { recursive: true });
const mobile = [
  [320,568], [375,600], [375,667], [375,812], [390,844], [430,932],
  [430,642], [440,642], [440,656], [440,745],
  [640,320], [667,375], [740,360], [812,375], [844,390],
  [768,896], [768,897], [768,900],
];
const desktop = [[1280,720], [1440,900], [1920,1080], [2560,1080]];
// Width, height, top, bottom, left/right. Includes the tablet camera cutover.
const safe = [
  [375,600,44,34], [390,844,47,34], [430,642,59,34],
  [440,642,62,34], [440,656,62,34], [440,745,62,34],
  [812,375,0,21,44], [844,390,0,0,44], [844,390,0,0,59],
  [768,896,24,20], [768,897,24,20], [768,900,24,20],
];
const sizes = [...mobile, ...safe, ...desktop];
const results = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });

// The complete rebounding machine (including cockpit, roof lamp and bit)
// and the visible pixels of both companions at every animation frame.
function clearance({ width, height, button, canvasLeft }) {
  const c = camera(width, height);
  const x = n => canvasLeft + (n + c.cx) * c.displayWidth / c.w - c.cropLeft;
  const y = n => (n + c.cy) * c.displayHeight / c.h - c.cropTop;
  const gap = (l, t, r, b) => Math.max(button.left - x(r), x(l) - button.right,
    button.top - y(b) - 1, y(t) - button.bottom);
  const rigGap = gap(rigOrigin.x, rigOrigin.y + Math.min(...rig.poses) / 2,
    rigOrigin.x + rig.canvas.width, rigOrigin.y + rig.canvas.height + Math.max(...rig.poses) / 2);
  const miners = [...clips.values()].filter(clip => /^miner\..*\.32$/.test(clip.id));
  const companionGap = Math.min(...c.feet.flatMap(([ax, ay], i) => miners.flatMap(clip =>
    clip.visibleBounds.map(([l, t, r, b]) => gap(ax + (i ? l - clip.pivot.x : clip.pivot.x - r),
      ay + t - clip.pivot.y, ax + (i ? r - clip.pivot.x : clip.pivot.x - l), ay + b - clip.pivot.y)))));
  assert.ok(rigGap > 0 && companionGap > 0 && Number.isFinite(companionGap), 'scene collision');
  return { rigGap, companionGap };
}

async function measure(canvas, sample) {
  const { width, height, top, bottom, side, scene, enabled, gutter, fallback } = sample;
  const check = (ok, reason) => { if (!ok) throw Error(JSON.stringify(sample) + ' ' + reason); };
  await document.fonts.ready;
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  const sound = document.querySelector('.sound-toggle');
  check(document.querySelectorAll('[data-sound-toggle]').length === 1, 'duplicate control');
  check(sound.ariaLabel === 'Sound' && sound.ariaPressed === String(enabled), 'toggle state');
  const sprite = sound.querySelector('img');
  await sprite.decode();
  check(sprite.src.endsWith('sound-' + (enabled ? 'on' : 'muted') + '-24-v02.png'), 'sprite');
  const button = sound.getBoundingClientRect();
  const { left, right, x, y } = button;
  check(button.width >= 44 && button.height >= 44, 'small target');
  check(y >= top && left >= side && right <= width - side - gutter && button.bottom <= height - bottom,
    'unsafe target ' + JSON.stringify(button));
  check(document.documentElement.scrollWidth <= width && !scrollY, 'overflow');
  check(canvas.isConnected && canvas.getBoundingClientRect().width === width &&
    canvas.getBoundingClientRect().height === height, 'canvas remounted or resized');
  for (const family of ['Jersey 10', 'Jersey 25'])
    check([...document.fonts].some(f => f.family.includes(family) &&
      f.status === (fallback ? 'error' : 'loaded')), 'unexpected font ' + family);
  const blocked = scene === 'secondary';
  for (const dx of [2, 22, 42]) for (const dy of [2, 22, 42])
    check(sound.contains(document.elementFromPoint(x + dx, y + dy)) !== blocked, 'hit testing');
  for (const node of document.querySelectorAll(
    '.mast > :not(.sound-toggle), .hud > *, .dig, .sync, .tutorial, nav, .panel')) {
    const r = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    if (!r.width || style.visibility === 'hidden') continue;
    let start = r.top;
    // Inline text includes the font's empty ascender space above its ink.
    // Measure the actual digits when the compact HUD uses that inline box.
    if (node.matches('.hud strong') && style.display === 'inline' && button.bottom > start) {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.fontSize + ' ' + style.fontFamily;
      const ink = ctx.measureText(node.textContent);
      start += ink.fontBoundingBoxAscent - ink.actualBoundingBoxAscent;
    }
    check(right <= r.left || left >= r.right || button.bottom <= start || y >= r.bottom,
      'overlaps ' + node.tagName + '.' + node.className);
  }
  for (const nav of document.querySelectorAll('nav, nav > div')) {
    const style = getComputedStyle(nav);
    check(style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' &&
      style.boxShadow === 'none', 'navigation backing');
  }
  return { ...sample, button: button.toJSON(), canvasLeft: canvas.getBoundingClientRect().left };
}

async function run(fallback) {
  const context = await browser.newContext({ reducedMotion: fallback ? 'reduce' : 'no-preference' });
  context.setDefaultTimeout(90_000);
  const state = await fixtures(context, resolve('dist/client'));
  if (fallback) await context.route('**/assets/deeper/ui/*.woff2', route => route.abort());
  const page = await context.newPage();
  const gutter = fallback ? 15 : 0;
  const toggle = page.getByRole('button', { name: 'Sound', exact: true });
  const errors = [];
  const setup = async target => {
    target.on('pageerror', error => errors.push(error.message));
    await target.goto(origin);
    if (gutter) await target.addStyleTag({
      content: 'html{scrollbar-gutter:stable;overflow-y:scroll}html::-webkit-scrollbar{width:15px}',
    });
  };
  await setup(page);
  await page.locator('.launch-start').click();
  await page.locator('.tutorial').waitFor();
  const canvas = await page.locator('canvas').elementHandle();
  const session = await context.newCDPSession(page);
  const inspect = async (scene, cases, enabled = true) => {
    console.log('Checking', scene, cases.length, { fallback, enabled });
    for (const [width, height, top = 0, bottom = 0, side = 0] of cases) {
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom, left: side, right: side } });
      await page.setViewportSize({ width, height });
      if (scene === 'profile') await page.locator('.miner-profile h2').scrollIntoViewIfNeeded();
      const row = await canvas.evaluate(measure,
        { width, height, top, bottom, side, scene, enabled, gutter, fallback });
      results.push({ ...row, ...clearance(row) });
      const hero = !top && !side && (width === 390 || width === 1440);
      if (folder && ((!fallback && hero && ['standard','tutorial','profile','cinematic','workshop','secondary'].includes(scene)) ||
          (scene === 'tutorial' && ((width === 440 && top && height === 642) || width === 640 || width === 320)))) {
        const name = [scene, width + 'x' + height, enabled ? 'on' : 'muted', fallback ? 'fallback' : 'jersey'];
        await page.screenshot({ path: join(folder, 'Screenshots', name.join('-') + '.png') });
      }
    }
  };

  await inspect('tutorial', sizes);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await inspect('standard', sizes);
  const balance = await page.locator('.ore').innerText();
  await toggle.press('Space');
  await inspect('standard', sizes, false);
  await toggle.press('Enter');
  assert.equal(await page.locator('.ore').innerText(), balance, 'sound shortcut dug ore');
  await page.getByRole('button', { name: 'Cinematic mode' }).click();
  await inspect('cinematic', desktop);
  await page.getByRole('button', { name: 'Show HUD' }).click();
  for (const panel of ['.world', '.workshop']) {
    const button = page.locator(panel + ' .panel-toggle');
    await button.click();
    await inspect('collapsed' + panel, desktop);
    await button.click();
  }
  await inspect('profile', desktop);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-tab="workshop"]').click();
  await page.locator('.workshop').waitFor();
  await inspect('workshop', mobile);
  await page.locator('[data-tab="world"]').click();
  await page.locator('.world').waitFor();
  await inspect('world', mobile);
  await inspect('profile', mobile);
  await page.locator('[data-tab="dig"]').click();
  state.offline = true;
  await page.locator('.sync').getByText('Offline', { exact: true }).waitFor();
  await inspect('offline', [...mobile, ...desktop]);
  state.offline = false;
  const other = await context.newPage();
  await setup(other);
  // The newly opened tab asks for leadership. Its transient waiting dialog
  // disappears once the original page has saved and become the secondary.
  await page.locator('dialog.tab-notice:modal').getByText('Active in another tab').waitFor();
  await inspect('secondary', [...mobile, ...desktop]);
  assert.deepEqual(errors, []);
  assert.deepEqual(state.errors, []);
  await context.close();
}

try {
  await run(true);
  await run(false);
  if (folder) writeFileSync(join(folder, 'Evidence', 'layouts.json'), JSON.stringify(results, null, 2));
  console.log(results.length, 'sound control layouts passed in Chromium', browser.version());
} finally {
  await browser.close();
}
