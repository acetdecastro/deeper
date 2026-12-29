// Inspect a local production build. Fulfill every request from this checkout
// or a fixture. Never contact an API, production site or external provider.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { fixtures, origin, seed } from './fixture.mjs';

const root = resolve('dist/client');
const files = readdirSync(root, { recursive: true }).filter(path => statSync(resolve(root, path)).isFile());
const sfx = files.filter(path => path.includes('/audio/sfx/'));
assert.equal(sfx.length, 30);
assert(sfx.every(path => path.endsWith('.m4a')));
assert(!files.some(path => path.includes('audio-lab')));
for (const path of files.filter(path => /\.(js|html|css)$/.test(path))) {
  assert.doesNotMatch(readFileSync(resolve(root, path), 'utf8'),
    /audio-lab|Local simulation · Escape stops playback/);
}

const [{ output }] = await build({
  configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/audio/index.ts', formats: ['iife'], name: 'deeperAudio' } },
});
console.log('Standalone engine and registry (minified / gzip bytes):',
  Buffer.byteLength(output[0].code), gzipSync(output[0].code).length);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=document-user-activation-required'],
});

async function scenario({ save, muted = false, unsupported = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(45_000);
  const fixture = await fixtures(context, root);
  if (save) await seed(context, save);
  context.on('page', page => page.on('pageerror', error => fixture.errors.push(error.message)));
  await context.addInitScript(({ muted, unsupported, host }) => {
    if (location.origin !== host) return;
    if (muted) localStorage.setItem('deeper:audio:preferences:v1', '{"masterMuted":true}');
    window.probe = { contexts: [], starts: [], playing: new Set(), decoded: 0 };
    if (unsupported) {
      window.AudioContext = undefined;
      return;
    }
    // Identify sounds by their requested files. The two prepared loops have
    // new buffers, so count their actual source lifetimes independently.
    const names = new WeakMap();
    const bytes = Response.prototype.arrayBuffer;
    Response.prototype.arrayBuffer = async function () {
      const data = await bytes.call(this);
      names.set(data, this.url.split('/').pop());
      return data;
    };
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args);
        probe.contexts.push(this);
      }
      async decodeAudioData(data) {
        const buffer = await super.decodeAudioData(data);
        names.set(buffer, names.get(data));
        probe.decoded++;
        return buffer;
      }
      createBufferSource() {
        const node = super.createBufferSource();
        const start = node.start.bind(node);
        node.start = (...args) => {
          start(...args);
          probe.playing.add(node);
          node.addEventListener('ended', () => probe.playing.delete(node), { once: true });
          probe.starts.push(node.loop ? 'loop' : names.get(node.buffer));
        };
        return node;
      }
    };
  }, { muted, unsupported, host: origin });
  const page = await context.newPage();
  const requests = () => fixture.requests.filter(path => path.endsWith('.m4a'));
  const done = async () => {
    await context.close();
    assert.deepEqual(fixture.errors, []);
  };
  await page.goto(origin);
  return { context, page, fixture, requests, done };
}

const dig = page => page.locator('.dig:enabled');
const button = page => page.locator('[data-sound-toggle]');
const snapshot = page => page.evaluate(() => ({
  contexts: probe.contexts.length, starts: probe.starts, decoded: probe.decoded,
}));
const idle = page => page.waitForFunction(() => !probe.playing.size);
const oneMotor = page => page.waitForFunction(() =>
  Array.from(probe.playing).filter(node => node.loop).length === 1);

try {
  {
    const { page, fixture, requests, done } = await scenario();
    const start = page.getByRole('button', { name: 'START DIGGING' });
    await start.waitFor();
    await page.waitForLoadState('networkidle');
    assert.deepEqual(await snapshot(page), { contexts: 0, starts: [], decoded: 0 });
    assert.equal(requests().length, 0);
    fixture.missing.add('*');
    await start.click();
    await dig(page).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(new Set(requests()).size, 30);
    assert.equal(requests().length, 30);
    assert.deepEqual(await snapshot(page), { contexts: 1, starts: [], decoded: 0 });

    fixture.missing.clear();
    await dig(page).click();
    await page.waitForFunction(() => probe.decoded === 30);
    assert.equal(requests().length, 60);
    assert.equal((await snapshot(page)).contexts, 1);
    assert.equal((await snapshot(page)).starts.length, 0, 'missed tap replayed after decode');
    await dig(page).focus();
    await page.keyboard.down('Space');
    await oneMotor(page);
    await page.keyboard.up('Space');
    await idle(page);
    const { starts } = await snapshot(page);
    assert.ok(starts.some(name => name.startsWith('dig_impact_')));
    assert.equal(starts.filter(name => name === 'drill_start.m4a').length, 1);
    assert.equal(starts.filter(name => name === 'loop').length, 1);
    assert.equal(starts.filter(name => name.startsWith('drill_stop_')).length, 1);

    const box = await dig(page).boundingBox();
    await page.mouse.move(box.x + 15, box.y + 15);
    await page.mouse.down();
    await oneMotor(page);
    await page.evaluate(() => document.querySelector('.dig').dispatchEvent(
      new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
    await idle(page);
    await page.mouse.up();
    assert.equal(requests().length, 60);
    await done();
    console.log('Silent launch, gesture recovery, keyboard hold, natural stop and pointer cancellation passed');
  }

  {
    const { page, context, fixture, requests, done } = await scenario({ save: { droneLevel: 1 } });
    await dig(page).waitFor();
    assert.equal(requests().length, 0);
    fixture.missing.add('ui_tab.m4a');
    await dig(page).click();
    await page.waitForFunction(() => probe.decoded === 29);
    await oneMotor(page);
    fixture.missing.clear();
    await dig(page).click();
    await page.waitForFunction(() => probe.decoded === 30);
    assert.equal(requests().length, 31);
    assert.ok(requests().at(-1).endsWith('ui_tab.m4a'));
    await button(page).click();
    await idle(page);
    const muted = await snapshot(page);
    await dig(page).click();
    assert.deepEqual(await snapshot(page), muted);
    await button(page).focus();
    await page.keyboard.press('Space');
    await oneMotor(page);

    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForFunction(() => probe.contexts[0].state === 'suspended');
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await page.waitForFunction(() => probe.contexts[0].state === 'running');
    // pagehide stops the application's simulation. pageshow can resume
    // audio, but only foreground visibility starts the simulation again.
    await idle(page);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await oneMotor(page);
    await page.evaluate(() => probe.contexts[0].suspend());
    await dig(page).click();
    await oneMotor(page);
    assert.equal((await snapshot(page)).contexts, 1);

    const peer = await context.newPage();
    await peer.goto(origin);
    // The new tab automatically queues a Web Lock. The former owner
    // saves, releases the lock and offers an explicit takeover.
    await dig(peer).waitFor();
    assert.equal((await snapshot(peer)).contexts, 0);
    await page.locator('.dig:disabled').waitFor();
    await idle(page);
    const retired = await snapshot(page);
    await page.keyboard.press('Space');
    assert.deepEqual(await snapshot(page), retired);
    await dig(peer).click();
    await oneMotor(peer);
    assert.equal((await snapshot(peer)).contexts, 1);
    await page.getByRole('button', { name: 'Take Over Here' }).click();
    await dig(page).waitFor();
    await idle(peer);
    await oneMotor(page);
    assert.equal((await snapshot(page)).contexts, 1);
    await done();
    console.log('Returning owner, partial repair, mute, suspension, restoration and two-tab takeover passed');
  }

  for (const flags of [{ muted: true }, { unsupported: true }]) {
    const { page, requests, done } = await scenario({ save: {}, ...flags });
    await dig(page).waitFor();
    await dig(page).click();
    await page.locator('.ore[aria-label="Available ore: 1"]').waitFor();
    assert.deepEqual(await snapshot(page), { contexts: 0, starts: [], decoded: 0 });
    assert.equal(requests().length, 0);
    if (flags.muted) {
      assert.equal(await button(page).getAttribute('aria-pressed'), 'false');
      await button(page).click();
      await page.waitForFunction(() => probe.decoded === 30);
      assert.equal((await snapshot(page)).contexts, 1);
    }
    await done();
  }
  console.log('Saved mute, deliberate unmute, unsupported Web Audio and lab exclusion passed');
} finally {
  await browser.close();
}
