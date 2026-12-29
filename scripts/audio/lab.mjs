// Start the local Vite lab first. Optionally pass a directory for review screenshots.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const shots = process.argv[2];
const origin = 'http://127.0.0.1:5274';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=document-user-activation-required'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  const audio = [];
  let offline = true;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      errors.push(url.href);
      return route.abort();
    }
    if (url.pathname.endsWith('.m4a')) {
      audio.push(url.pathname);
      if (offline) return route.abort('internetdisconnected');
    }
    return route.continue();
  });
  const click = id => page.locator('#' + id).click();
  const text = (id, part) => page.locator('#' + id).filter({ hasText: part }).waitFor({ timeout: 16000 });
  const loop = (id, on) => page.locator(`#${id}[data-on="${on}"]`).waitFor();
  const shot = name => shots && page.screenshot({ path: join(shots, 'lab-' + name + '.png') });

  await page.goto(origin + '/tools/audio-lab/');
  await text('state', 'locked');
  assert.equal(audio.length, 0);
  assert.equal(await page.locator('[data-sound]').count(), 30);
  assert.ok(await page.locator('#dig').isDisabled());
  await click('unlock');
  await text('unlock', 'Retry audio');
  await text('cached', '0 / 30');
  assert.ok(await page.locator('#dig').isDisabled());
  assert.equal(audio.length, 30);
  assert.equal(new Set(audio).size, 30);
  offline = false;
  await click('unlock');
  await text('cached', '30 / 30');
  assert.deepEqual(audio.slice(30).sort(), audio.slice(0, 30).sort());
  await click('dig');
  await text('events', 'dig_impact');
  await click('passive');
  await loop('rig', true);
  await page.locator('#hold').focus();
  await page.keyboard.down('Space');
  await loop('motor', true);
  await page.keyboard.up('Space');
  await loop('motor', false);
  await loop('rig', true);

  await click('long');
  await text('offset', '-3.0 dB');
  await text('blend', '100%');
  await shot('desktop');
  await text('blend', /^0%$/);
  await click('show-sync');
  await click('manual');
  await text('sync-result', 'One cue');
  await click('duplicate');
  await text('sync-result', 'No cue');
  await click('breakthrough');
  await text('sync-result', 'No cue');
  await page.waitForTimeout(450);
  await click('auto');
  await text('events', '-9.41 dB');
  await click('failed');
  await text('events', 'sync_unavailable');
  await page.waitForTimeout(450);
  await click('multi');
  await text('sync-result', 'One cue');
  await click('restore');
  await text('events', 'connection_restored');
  await click('show-lifecycle');
  await click('ownership');
  await loop('motor', false);
  await loop('rig', false);
  await click('ownership');
  await click('show-drill');
  await click('rapid');
  await loop('motor', true);
  await click('show-lifecycle');
  await click('visibility');
  await text('state', 'suspended');
  await click('visibility');
  await text('state', 'running');
  await loop('motor', false);

  await click('failure');
  await click('unlock');
  await text('cached', '29 / 30');
  await text('notice', 'ui_primary');
  const beforeRepair = audio.length;
  await click('failure');
  await text('unlock', 'Retry audio');
  await click('unlock');
  await text('cached', '30 / 30');
  assert.deepEqual(audio.slice(beforeRepair), ['/assets/deeper/audio/sfx/ui_primary.m4a']);
  await click('show-drill');
  for (const bus of ['master', 'sfx']) {
    await click('thirty');
    await loop('motor', true);
    await click(bus + 'Muted');
    await loop('motor', false);
    await click(bus + 'Muted');
    await page.locator('#' + bus + 'Volume').fill('75');
    await text(bus + 'Level', '75%');
  }
  for (const [id, cue] of [['ore', 'ore_pickup'], ['upgrade', 'upgrade_success'], ['offline', 'offline_collect']]) {
    await click(id);
    await text('events', cue);
  }
  await click('recover');
  await loop('motor', true);
  await loop('motor', false);
  await loop('rig', true);
  await page.keyboard.press('Escape');
  await loop('rig', false);
  await click('only-loops');
  assert.equal(await page.locator('[data-sound]').filter({ visible: true }).count(), 2);
  for (const id of ['passive_rig', 'drill_loop']) {
    const play = page.locator(`[data-sound="${id}"]`);
    await play.click();
    assert.equal(await play.getAttribute('aria-pressed'), 'true');
    await play.click();
    assert.equal(await play.getAttribute('aria-pressed'), 'false');
  }
  await click('only-loops');
  await page.locator('#search').fill('robot');
  assert.equal(await page.locator('[data-sound]').filter({ visible: true }).count(), 3);
  await page.locator('[data-sound="robot_happy"]').click();
  await text('events', 'robot_happy');
  await page.evaluate(() => scrollTo(0, 0));
  for (const width of [320, 390, 820, 940, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
    if (width === 390) {
      const box = await page.locator('#hold').boundingBox();
      await page.mouse.move(box.x + 10, box.y + 10);
      await page.mouse.down();
      await loop('motor', true);
      await page.waitForTimeout(1000);
      await shot('mobile');
      await page.mouse.up();
      await loop('motor', false);
    }
  }
  assert.deepEqual(errors, []);
  console.log('Audio lab passed in Chromium ' + browser.version());
} finally {
  await browser.close();
}
