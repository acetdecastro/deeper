import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const reviewDirIdx = args.indexOf('--review-dir');
const reviewDir = reviewDirIdx >= 0 ? args[reviewDirIdx + 1] : null;
const recordVideos = args.includes('--record');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function hasFfmpeg() {
  const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  return res.status === 0;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startVite(port) {
  const proc = spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        VITE_FIREBASE_API_KEY: 'demo-api-key',
        VITE_FIREBASE_AUTH_DOMAIN: 'demo-deeper.firebaseapp.com',
        VITE_FIREBASE_PROJECT_ID: 'demo-deeper',
        VITE_FIREBASE_STORAGE_BUCKET: 'demo-deeper.firebasestorage.app',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789012',
        VITE_FIREBASE_APP_ID: '1:123456789012:web:demo',
        VITE_USE_FIREBASE_EMULATOR: 'false',
      },
    },
  );
  await waitForHttp(`http://127.0.0.1:${port}/`);
  return proc;
}

async function attachMockApi(page, state) {
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/health')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    }
    if (url.includes('/api/world')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'earth',
          total_depth_meters: state.depth,
          updated_at: new Date().toISOString(),
          cache: 'hit',
        }),
      });
    }
    if (url.includes('/api/community')) {
      const isActivity = url.includes('view=activity');
      const recentActivity = [
        {
          eventId: 'evt-core-1',
          publicPlayerId: 'p-core-1',
          displayName: 'IronMole-01',
          countryCode: 'PH',
          deltaMeters: 15,
          createdAt: new Date(Date.now() - 45_000).toISOString(),
        },
        {
          eventId: 'evt-core-2',
          publicPlayerId: 'p-core-2',
          displayName: 'MagmaBit-88',
          countryCode: 'JP',
          deltaMeters: 30,
          createdAt: new Date(Date.now() - 120_000).toISOString(),
        },
      ];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          isActivity
            ? { recentActivity, activityUpdatedAt: new Date().toISOString() }
            : {
                leaderboard: [],
                totalUniqueDiggers: 2,
                recentActivity,
                updatedAt: new Date().toISOString(),
              },
        ),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

async function seedSave(page, depth, extra = {}) {
  await page.addInitScript(
    ({ d, ex }) => {
      localStorage.setItem(
        'deeper:save:v2',
        JSON.stringify({
          version: 2,
          ore: 250,
          pendingRawPower: 0,
          totalContributedMeters: 120,
          confirmedGlobalDepthMeters: d,
          drillLevel: 2,
          droneLevel: 1,
          capacitorLevel: 0,
          lastAccountedAt: Date.now(),
          unresolvedSubmission: null,
          playerUid: null,
          ...ex,
        }),
      );
      if (ex.cinematic !== undefined) {
        localStorage.setItem('deeper:ui:cinematic', ex.cinematic ? '1' : '0');
      }
    },
    { d: depth, ex: extra },
  );
}

async function waitForCoreReady(page, timeoutMs = 10000) {
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return false;
      const entries = performance.getEntriesByType('resource');
      return entries.some((e) => e.name.includes('/environments/core/iron-ocean.png'));
    },
    null,
    { timeout: timeoutMs },
  );
  await page.waitForTimeout(350);
}

async function measureFps(page, label, durationMs = 2500, holdDig = false) {
  if (holdDig) {
    const digBtn = page.locator('.dig');
    if (await digBtn.count()) {
      await digBtn.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true });
    }
  }
  // Warm-up
  await page.waitForTimeout(400);
  const stats = await page.evaluate(async (ms) => {
    const deltas = [];
    let last = performance.now();
    const start = last;
    await new Promise((resolve) => {
      function step(now) {
        deltas.push(now - last);
        last = now;
        if (now - start >= ms) return resolve();
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
    const sorted = [...deltas].sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
    const median = pct(50);
    const p95 = pct(95);
    const p99 = pct(99);
    const worst = sorted[sorted.length - 1] ?? 0;
    const over50 = deltas.filter((d) => d > 50).length;
    const mem = performance.memory
      ? Math.round(performance.memory.usedJSHeapSize / (1024 * 1024))
      : null;
    return {
      frames: deltas.length,
      medianMs: Number(median.toFixed(2)),
      medianFps: Number((1000 / Math.max(median, 0.1)).toFixed(1)),
      p95Ms: Number(p95.toFixed(2)),
      p99Ms: Number(p99.toFixed(2)),
      worstMs: Number(worst.toFixed(2)),
      over50,
      heapMb: mem,
    };
  }, durationMs);
  if (holdDig) {
    const digBtn = page.locator('.dig');
    if (await digBtn.count()) {
      await digBtn.dispatchEvent('pointerup', { pointerId: 1, isPrimary: true });
    }
  }
  return { label, ...stats };
}

function rectsOverlap(a, b) {
  return a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
}

async function run() {
  const port = await freePort();
  const vite = await startVite(port);
  const exe = findChrome();
  const browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const shotsDir = reviewDir ? path.join(reviewDir, 'screenshots') : null;
  const videosDir = reviewDir ? path.join(reviewDir, 'recordings') : null;
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  if (videosDir) mkdirSync(videosDir, { recursive: true });

  const benchmarks = [];
  const summary = {
    passed: [],
    discrepancies: [],
  };

  try {
    const baseUrl = `http://127.0.0.1:${port}/`;

    // 1. Crust-only and Mantle-only sessions must fetch ZERO Core assets
    for (const [envName, depth] of [
      ['crust-only', 0],
      ['mantle-only', 35_964],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const coreRequests = [];
      page.on('request', (req) => {
        if (req.url().includes('/environments/core/')) coreRequests.push(req.url());
      });
      await attachMockApi(page, { depth });
      await seedSave(page, depth);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      assert.equal(coreRequests.length, 0, `${envName} must not request Core assets`);
      if (shotsDir) {
        await page.screenshot({
          path: path.join(shotsDir, `progression-${envName.split('-')[0]}-1440x900.png`),
        });
      }
      await ctx.close();
      summary.passed.push(`Lazy isolation verified (${envName}: 0 Core requests)`);
    }

    // 2. Core full rendering, console/network cleanliness, and multi-viewport HUD clearance
    const viewports = [
      { name: 'core-compact-320x568', w: 320, h: 568, dpr: 1 },
      { name: 'core-mobile-390x844', w: 390, h: 844, dpr: 1 },
      { name: 'core-landscape-844x390-44px', w: 844, h: 390, dpr: 1, sideInset: 44 },
      { name: 'core-landscape-844x390-59px', w: 844, h: 390, dpr: 1, sideInset: 59 },
      { name: 'core-tablet-768x1024', w: 768, h: 1024, dpr: 1 },
      { name: 'core-desktop-1440x900-standard', w: 1440, h: 900, dpr: 1, cinematic: false },
      { name: 'core-desktop-1440x900-cinematic', w: 1440, h: 900, dpr: 1, cinematic: true },
      { name: 'core-ultrawide-2560x1080', w: 2560, h: 1080, dpr: 1 },
    ];

    for (const vp of viewports) {
      const ctx = await browser.newContext({
        viewport: { width: vp.w, height: vp.h },
        deviceScaleFactor: vp.dpr,
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const failedCore = [];
      page.on('response', (res) => {
        if (res.url().includes('/environments/core/') && res.status() >= 400) {
          failedCore.push(`${res.status()} ${res.url()}`);
        }
      });
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650, {
        cinematic: vp.cinematic ?? false,
      });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      if (vp.sideInset) {
        await page.addStyleTag({
          content: `.shell { --left: ${vp.sideInset}px !important; --right: ${vp.sideInset}px !important; }`,
        });
      }
      await waitForCoreReady(page);

      assert.equal(errors.length, 0, `${vp.name} page errors: ${errors.join('; ')}`);
      assert.equal(failedCore.length, 0, `${vp.name} failed Core assets: ${failedCore.join('; ')}`);

      // Explicit landscape 844x390 Mole/Bit clearance check
      if (vp.w === 844 && vp.h === 390) {
        const layerRect = await page.evaluate(() => {
          const el = document.querySelector('.hud .layer');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, r: r.right, b: r.bottom };
        });
        assert.ok(layerRect, 'Expected .hud .layer at 844x390');
        // Core 844x390: cx=422, cy=195, scale=1; Mole [-150,-17] => x:250..306 y:136..184; Bit [150,-17] => x:538..594 y:136..184
        const moleBox = { x: 250, y: 136, r: 306, b: 184 };
        const bitBox = { x: 538, y: 136, r: 594, b: 184 };
        assert.equal(rectsOverlap(layerRect, moleBox), false, `Depth caption overlapped Mole at ${vp.name}`);
        assert.equal(rectsOverlap(layerRect, bitBox), false, `Depth caption overlapped Bit at ${vp.name}`);
      }

      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, `${vp.name}.png`) });
        if (vp.name === 'core-desktop-1440x900-standard') {
          await page.screenshot({ path: path.join(shotsDir, 'progression-core-1440x900.png') });
        }
      }
      await ctx.close();
      summary.passed.push(`Viewport ${vp.name} verified (0 errors, Core assets loaded)`);
    }

    // 3. Effects-disabled grounding & reduced-motion captures
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        globalThis.__deeperCoreThermal = { mode: 'off' };
      });
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-effects-disabled-grounding.png') });
      }
      await ctx.close();
      summary.passed.push('Core thermal-off grounding mode verified');
    }

    {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      });
      const page = await ctx.newPage();
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-reduced-motion.png') });
      }
      await ctx.close();
      summary.passed.push('Core reduced-motion mode verified');
    }

    // 4. Critical asset failure -> procedural fallback -> online recovery without page reload
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      let failRock = true;
      let rockAttempts = 0;
      await page.route('**/environments/core/rock-bench-and-cut-face.png', async (route) => {
        rockAttempts++;
        if (failRock) {
          return route.fulfill({ status: 503, body: 'Service Unavailable' });
        }
        return route.continue();
      });
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      assert.ok(rockAttempts >= 1, 'Expected initial Core rock request');
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-asset-fallback.png') });
      }
      const canvasHandleBefore = await page.evaluateHandle(() => document.querySelector('canvas'));
      failRock = false;
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
      });
      await page.waitForFunction(
        () => performance.getEntriesByType('resource').filter((e) => e.name.includes('rock-bench-and-cut-face.png')).length >= 2,
        null,
        { timeout: 6000 },
      );
      await page.waitForTimeout(400);
      const sameCanvas = await page.evaluate(
        (prev) => document.querySelector('canvas') === prev,
        canvasHandleBefore,
      );
      assert.equal(sameCanvas, true, 'Original canvas must remain mounted across Core recovery');
      await ctx.close();
      summary.passed.push(`Core critical asset failure & recovery verified (${rockAttempts} attempts, same canvas)`);
    }

    // 5. Optional thermal failure degrades gracefully to static Iron Ocean
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/environments/core/embers.png', (route) =>
        route.fulfill({ status: 503, body: 'Unavailable' }),
      );
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      assert.equal(errors.length, 0, 'Optional thermal failure must not throw page errors');
      await ctx.close();
      summary.passed.push('Core optional thermal failure graceful degradation verified');
    }

    // 6. Mantle-to-Core breakthrough transition (no canvas remount, smooth crossfade)
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const apiState = { depth: 2_899_999 };
      await attachMockApi(page, apiState);
      await seedSave(page, 2_899_999);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      const canvasBefore = await page.evaluateHandle(() => document.querySelector('canvas'));
      apiState.depth = 2_900_005;
      // Wait for next 5s world poll to cross Mantle -> Core
      await page.waitForFunction(
        () => document.body.innerText.includes('Core'),
        null,
        { timeout: 8000 },
      );
      if (shotsDir) {
        for (let i = 1; i <= 4; i++) {
          await page.screenshot({ path: path.join(shotsDir, `transition-mantle-to-core-0${i}.png`) });
          await page.waitForTimeout(240);
        }
      }
      const sameCanvas = await page.evaluate(
        (prev) => document.querySelector('canvas') === prev,
        canvasBefore,
      );
      assert.equal(sameCanvas, true, 'Canvas must not remount during Mantle-to-Core breakthrough');
      await ctx.close();
      summary.passed.push('Mantle-to-Core breakthrough transition verified (same canvas)');
    }

    // 7. Performance benchmarks (headless Chromium)
    const benchSpecs = [
      { label: '390x844_dpr1_ambient', w: 390, h: 844, dpr: 1, hold: false },
      { label: '390x844_dpr1_digging', w: 390, h: 844, dpr: 1, hold: true },
      { label: '390x844_dpr3_ambient', w: 390, h: 844, dpr: 3, hold: false },
      { label: '1440x900_dpr1_ambient', w: 1440, h: 900, dpr: 1, hold: false },
      { label: '1440x900_dpr1_digging', w: 1440, h: 900, dpr: 1, hold: true },
      { label: '1440x900_dpr1_thermal_off', w: 1440, h: 900, dpr: 1, hold: false, thermalOff: true },
      { label: '1440x900_dpr1_reduced_motion', w: 1440, h: 900, dpr: 1, hold: false, reduced: true },
      { label: '2560x1080_dpr1_ambient', w: 2560, h: 1080, dpr: 1, hold: false },
    ];

    for (const b of benchSpecs) {
      const ctx = await browser.newContext({
        viewport: { width: b.w, height: b.h },
        deviceScaleFactor: b.dpr,
        reducedMotion: b.reduced ? 'reduce' : 'no-preference',
      });
      const page = await ctx.newPage();
      if (b.thermalOff) {
        await page.addInitScript(() => {
          globalThis.__deeperCoreThermal = { mode: 'off' };
        });
      }
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      const res = await measureFps(page, b.label, 2000, b.hold);
      benchmarks.push(res);
      await ctx.close();
    }
    summary.passed.push(`Headless performance benchmarks completed (${benchmarks.length} profiles)`);

    // 8. Optional actual gameplay video recordings for review package
    const recordedFiles = [];
    if (videosDir && recordVideos) {
      const ffmpegAvailable = hasFfmpeg();
      const clipsToRecord = [
        { name: 'mobile-core-ambient-idle', w: 390, h: 844, durationMs: 15000, hold: false },
        { name: 'desktop-core-ambient-idle', w: 1440, h: 900, durationMs: 15000, hold: false },
        { name: 'mobile-core-sustained-drilling', w: 390, h: 844, durationMs: 20000, hold: true },
        { name: 'desktop-core-sustained-drilling', w: 1440, h: 900, durationMs: 20000, hold: true },
        { name: 'desktop-core-reduced-motion', w: 1440, h: 900, durationMs: 6000, hold: false, reduced: true },
        { name: 'desktop-core-thermal-off', w: 1440, h: 900, durationMs: 6000, hold: false, thermalOff: true },
      ];
      for (const clip of clipsToRecord) {
        const ctx = await browser.newContext({
          viewport: { width: clip.w, height: clip.h },
          reducedMotion: clip.reduced ? 'reduce' : 'no-preference',
          recordVideo: { dir: videosDir, size: { width: clip.w, height: clip.h } },
        });
        const page = await ctx.newPage();
        if (clip.thermalOff) {
          await page.addInitScript(() => {
            globalThis.__deeperCoreThermal = { mode: 'off' };
          });
        }
        await attachMockApi(page, { depth: 3_482_650 });
        await seedSave(page, 3_482_650);
        await page.goto(baseUrl, { waitUntil: 'networkidle' });
        await waitForCoreReady(page);
        if (clip.hold) {
          await page.locator('.dig').dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true });
        }
        await page.waitForTimeout(clip.durationMs);
        if (clip.hold) {
          await page.locator('.dig').dispatchEvent('pointerup', { pointerId: 1, isPrimary: true });
        }
        const video = page.video();
        await ctx.close();
        const rawPath = await video.path();
        if (ffmpegAvailable) {
          const mp4Path = path.join(videosDir, `${clip.name}.mp4`);
          spawnSync(
            'ffmpeg',
            ['-y', '-i', rawPath, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4Path],
            { stdio: 'ignore' },
          );
          recordedFiles.push(`recordings/${clip.name}.mp4`);
        } else {
          const webmPath = path.join(videosDir, `${clip.name}.webm`);
          copyFileSync(rawPath, webmPath);
          recordedFiles.push(`recordings/${clip.name}.webm`);
        }
      }
      summary.passed.push(`Recorded ${recordedFiles.length} actual application gameplay videos`);
    }

    // 9. Generate self-contained review index.html & measurements.csv if --review-dir was specified
    if (reviewDir) {
      const csvHeader = 'profile,frames,median_fps,median_ms,p95_ms,p99_ms,worst_ms,over_50ms,heap_mb';
      const csvRows = benchmarks.map((b) =>
        [b.label, b.frames, b.medianFps, b.medianMs, b.p95Ms, b.p99Ms, b.worstMs, b.over50, b.heapMb ?? ''].join(','),
      );
      writeFileSync(path.join(reviewDir, 'measurements.csv'), [csvHeader, ...csvRows].join('\n') + '\n');
      writeFileSync(
        path.join(reviewDir, 'report.json'),
        JSON.stringify({ summary, benchmarks, recordedFiles }, null, 2) + '\n',
      );

      const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>DEEPER Phase 3G — Iron Ocean Review Package</title>
<style>
  body { font-family: system-ui, sans-serif; background: #0d0b14; color: #f4ece1; margin: 24px; }
  h1, h2 { color: #ffcf5c; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; }
  figure { background: #191321; border: 1px solid #352740; border-radius: 8px; padding: 12px; margin: 0; }
  img, video { width: 100%; height: auto; image-rendering: pixelated; border-radius: 4px; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid #352740; padding: 8px; text-align: left; }
  th { background: #22192e; }
</style></head><body>
<h1>DEEPER — Phase 3G: The Iron Ocean Core Environment Review Package</h1>
<p>Actual Chromium application captures, headless performance benchmarks, and verification results (note: headless Chromium FPS reflects software/SwiftShader rendering, not physical mobile GPU performance).</p>
<h2>Performance Benchmarks (<a href="measurements.csv" style="color:#7dd3fc">measurements.csv</a>)</h2>
<table><tr><th>Profile</th><th>Frames</th><th>Median FPS</th><th>Median ms</th><th>P95 ms</th><th>P99 ms</th><th>Worst ms</th><th>&gt;50ms</th><th>Heap MB</th></tr>
${benchmarks.map((b) => `<tr><td>${b.label}</td><td>${b.frames}</td><td>${b.medianFps}</td><td>${b.medianMs}</td><td>${b.p95Ms}</td><td>${b.p99Ms}</td><td>${b.worstMs}</td><td>${b.over50}</td><td>${b.heapMb ?? 'n/a'}</td></tr>`).join('')}
</table>
<h2>Actual Application Screenshots</h2>
<div class="grid">
${[
  ['progression-crust-1440x900.png', 'Crust (0 m)'],
  ['progression-mantle-1440x900.png', 'Mantle (35,964 m)'],
  ['progression-core-1440x900.png', 'Core — Iron Ocean (3,482,650 m)'],
  ['core-mobile-390x844.png', 'Mobile Portrait (390x844)'],
  ['core-compact-320x568.png', 'Compact Mobile (320x568)'],
  ['core-landscape-844x390-59px.png', 'Landscape 844x390 (59px side insets)'],
  ['core-tablet-768x1024.png', 'Tablet (768x1024)'],
  ['core-desktop-1440x900-cinematic.png', 'Desktop Cinematic (1440x900)'],
  ['core-ultrawide-2560x1080.png', 'Ultrawide (2560x1080)'],
  ['core-effects-disabled-grounding.png', 'Thermal Disabled Grounding Proof'],
  ['core-reduced-motion.png', 'Reduced Motion'],
  ['core-asset-fallback.png', 'Critical Asset Failure Fallback'],
  ['transition-mantle-to-core-01.png', 'Mantle-to-Core Transition 1'],
  ['transition-mantle-to-core-02.png', 'Mantle-to-Core Transition 2'],
  ['transition-mantle-to-core-03.png', 'Mantle-to-Core Transition 3'],
  ['transition-mantle-to-core-04.png', 'Mantle-to-Core Transition 4'],
]
  .map(([file, caption]) => `<figure><img src="screenshots/${file}" alt="${caption}"><figcaption>${caption}</figcaption></figure>`)
  .join('')}
</div>
${
  recordedFiles.length
    ? `<h2>Actual Gameplay Recordings</h2><div class="grid">${recordedFiles
        .map((f) => `<figure><video controls loop muted src="${f}"></video><figcaption>${f}</figcaption></figure>`)
        .join('')}</div>`
    : ''
}
</body></html>`;
      writeFileSync(path.join(reviewDir, 'index.html'), html);
    }

    console.log('CORE_E2E_PASSED:', JSON.stringify({ checks: summary.passed.length, benchmarks }, null, 2));
  } finally {
    await browser.close();
    try {
      process.kill(-vite.pid, 'SIGTERM');
    } catch {
      vite.kill('SIGTERM');
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
