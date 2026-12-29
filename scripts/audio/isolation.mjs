// Inspect a local production build. Fulfill every request from this checkout
// or a fixture. Never contact an API, production site or external provider.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const root = resolve('dist/client');
const files = readdirSync(root, { recursive: true }).filter(path => statSync(resolve(root, path)).isFile());
const sfx = files.filter(path => path.includes('/audio/sfx/'));
assert.equal(sfx.length, 30);
assert(sfx.every(path => path.endsWith('.m4a')));
assert(!files.some(path => path.includes('audio-lab')));
for (const path of files.filter(path => /\.(js|html|css)$/.test(path))) {
  assert.doesNotMatch(readFileSync(resolve(root, path), 'utf8'),
    /audio-lab|deeper:audio:preferences|drill_loop|sync_success|\/audio\/sfx\//);
}

const [{ output }] = await build({
  configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/audio/index.ts', formats: ['iife'], name: 'deeperAudio' } },
});
console.log('Standalone engine and registry (minified / gzip bytes):',
  Buffer.byteLength(output[0].code), gzipSync(output[0].code).length);
const origin = 'http://127.0.0.1:5275';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
try {
  const page = await browser.newPage();
  const requests = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.countContexts = 0;
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args);
        window.countContexts++;
      }
    };
  });
  await page.route('**/*', route => {
    const { origin: source, pathname } = new URL(route.request().url());
    requests.push(pathname);
    if (source !== origin) return route.abort();
    if (pathname === '/api/world') return route.fulfill({
      json: { id: 'earth', total_depth_meters: 0, updated_at: '2026-12-29T00:00:00Z' },
    });
    const path = resolve(root, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!path.startsWith(root + '/') || !existsSync(path)) return route.abort();
    return route.fulfill({ path });
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'START DIGGING' }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.filter(path => /audio|\.m4a/.test(path)), []);
  assert.equal(await page.evaluate(() => window.countContexts), 0);
  console.log('Production launch passed. Zero audio requests, zero AudioContexts, no lab or engine in bundle.');
} finally {
  await browser.close();
}
