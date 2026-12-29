import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const coreManifest = JSON.parse(readFileSync('src/rendering/core.json', 'utf8'));
const clipsMeta = JSON.parse(readFileSync('src/rendering/clips.json', 'utf8'));
const minerClip = clipsMeta.clips.find((c) => c.id === 'miner.idle.32');

const args = process.argv.slice(2);
const reviewDirIdx = args.indexOf('--review-dir');
const reviewDir = reviewDirIdx >= 0 ? args[reviewDirIdx + 1] : null;
const recordVideos = args.includes('--record');
const fullBench = args.includes('--full-bench');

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
      if (!canvas || !canvas.width || !canvas.height) return false;
      const entries = performance.getEntriesByType('resource');
      return entries.some((e) => e.name.includes('/environments/core/iron-ocean.png'));
    },
    null,
    { timeout: timeoutMs },
  );
  await page.waitForTimeout(350);
}

async function sampleCanvasBuffer(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const tmp = document.createElement('canvas');
    tmp.width = 160;
    tmp.height = 90;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(c, 0, 0, 160, 90);
    return Array.from(ctx.getImageData(0, 0, 160, 90).data);
  });
}

function diffBuffers(a, b) {
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.abs(a[i] - b[i]) > 2 ||
      Math.abs(a[i + 1] - b[i + 1]) > 2 ||
      Math.abs(a[i + 2] - b[i + 2]) > 2
    ) {
      changed++;
    }
  }
  return changed;
}

async function measureFps(page, label, warmupMs, durationMs, holdDig = false) {
  let oreBefore = 0;
  let oreAfter = 0;
  if (holdDig) {
    const digBtn = page.locator('.dig');
    assert.ok((await digBtn.count()) > 0, `DIG button missing for benchmark ${label}`);
    oreBefore = await page.evaluate(() => {
      const el = document.querySelector('.ore');
      return el ? Number(el.textContent.replace(/[^0-9]/g, '')) : 0;
    });
    await digBtn.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true });
  }
  await page.waitForTimeout(warmupMs);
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
    const mem = performance.memory
      ? Math.round(performance.memory.usedJSHeapSize / (1024 * 1024))
      : null;
    return {
      frames: deltas.length,
      medianMs: Number(median.toFixed(2)),
      medianFps: Number((1000 / Math.max(median, 0.1)).toFixed(1)),
      p95Ms: Number(pct(95).toFixed(2)),
      p99Ms: Number(pct(99).toFixed(2)),
      worstMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      over50: deltas.filter((d) => d > 50).length,
      heapMb: mem,
    };
  }, durationMs);
  if (holdDig) {
    const digBtn = page.locator('.dig');
    await digBtn.dispatchEvent('pointerup', { pointerId: 1, isPrimary: true });
    oreAfter = await page.evaluate(() => {
      const el = document.querySelector('.ore');
      return el ? Number(el.textContent.replace(/[^0-9]/g, '')) : 0;
    });
    assert.ok(oreAfter > oreBefore, `Expected accepted digging during ${label} (ore ${oreBefore} -> ${oreAfter})`);
  }
  return { label, ...stats, oreDelta: holdDig ? oreAfter - oreBefore : 0 };
}

function rectsOverlap(a, b) {
  return a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
}

function minBoxGap(a, b) {
  const dx = Math.max(0, a.x - b.r, b.x - a.r);
  const dy = Math.max(0, a.y - b.b, b.y - a.b);
  return Math.round(Math.hypot(dx, dy));
}

function projectCompanionBox(viewKey, index, canvasRect) {
  const view = coreManifest.views[viewKey];
  assert.ok(view, `Missing registered Core view ${viewKey}`);
  const [nw, nh] = view.native;
  const cx = Math.floor(nw / 2);
  const cy = Math.floor(nh / 2);
  const flip = index === 0;
  const w = minerClip.frameWidth;
  const h = minerClip.frameHeight;
  const pivotX = flip ? w - minerClip.pivot.x : minerClip.pivot.x;
  const pivotY = minerClip.pivot.y;
  const [anchorX, feetY] = view.minerFeet[index];
  const worldLeft = anchorX - pivotX;
  const worldTop = feetY - pivotY;
  const sx = canvasRect.width / (view.displayWidth - 2 * view.cropLeft);
  const sy = canvasRect.height / (view.displayHeight - 2 * view.cropTop);
  const pxX = (wx) =>
    canvasRect.x + (((cx + wx) * view.displayWidth) / nw - view.cropLeft) * sx;
  const pxY = (wy) =>
    canvasRect.y + (((cy + wy) * view.displayHeight) / nh - view.cropTop) * sy;
  return {
    x: Math.round(pxX(worldLeft)),
    y: Math.round(pxY(worldTop)),
    r: Math.round(pxX(worldLeft + w)),
    b: Math.round(pxY(worldTop + h)),
  };
}

async function recordClipToMp4(page, outMp4, fps, durationSec, holdDig = false) {
  const framesDir = outMp4 + '.frames';
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.max(2, Math.round(fps * durationSec));
  const intervalMs = 1000 / fps;
  if (holdDig) {
    await page.locator('.dig').dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true });
  }
  for (let i = 0; i < totalFrames; i++) {
    const t0 = Date.now();
    await page.screenshot({ path: path.join(framesDir, `f-${String(i).padStart(4, '0')}.png`) });
    const spent = Date.now() - t0;
    if (spent < intervalMs) {
      await page.waitForTimeout(intervalMs - spent);
    }
  }
  if (holdDig) {
    await page.locator('.dig').dispatchEvent('pointerup', { pointerId: 1, isPrimary: true });
  }
  const ff = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-framerate',
      String(fps),
      '-i',
      path.join(framesDir, 'f-%04d.png'),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      outMp4,
    ],
    { stdio: 'ignore' },
  );
  rmSync(framesDir, { recursive: true, force: true });
  assert.equal(ff.status, 0, `ffmpeg failed encoding ${outMp4}`);
}

const REQUIRED_VIEWPORTS = [
  { name: '320x568', w: 320, h: 568 },
  { name: '375x600', w: 375, h: 600 },
  { name: '375x667', w: 375, h: 667 },
  { name: '375x812', w: 375, h: 812 },
  { name: '390x844', w: 390, h: 844 },
  { name: '430x932', w: 430, h: 932 },
  { name: '440x642_62-34', w: 440, h: 642, top: 62, bottom: 34 },
  { name: '430x642_59-34', w: 430, h: 642, top: 59, bottom: 34 },
  { name: '440x656_62-34', w: 440, h: 656, top: 62, bottom: 34 },
  { name: '640x320', w: 640, h: 320 },
  { name: '667x375', w: 667, h: 375 },
  { name: '740x360', w: 740, h: 360 },
  { name: '812x375', w: 812, h: 375 },
  { name: '844x390_44', w: 844, h: 390, side: 44 },
  { name: '844x390_59', w: 844, h: 390, side: 59 },
  { name: '768x896_24-20', w: 768, h: 896, top: 24, bottom: 20 },
  { name: '768x897_24-20', w: 768, h: 897, top: 24, bottom: 20 },
  { name: '768x900_24-20', w: 768, h: 900, top: 24, bottom: 20 },
  { name: '768x1024', w: 768, h: 1024 },
  { name: '820x960_24-20', w: 820, h: 960, top: 24, bottom: 20 },
  { name: '834x980_24-20', w: 834, h: 980, top: 24, bottom: 20 },
  { name: '1280x720', w: 1280, h: 720 },
  { name: '1440x900', w: 1440, h: 900 },
  { name: '1920x1080', w: 1920, h: 1080 },
  { name: '2560x1080', w: 2560, h: 1080 },
];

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
  const passed = [];
  const recordedFiles = [];
  const baseUrl = `http://127.0.0.1:${port}/`;

  try {
    // 1. Crust-only & Mantle-only lazy isolation
    for (const [envName, depth] of [
      ['crust', 0],
      ['mantle', 35_964],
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
      await page.waitForTimeout(450);
      assert.equal(coreRequests.length, 0, `${envName} must fetch 0 Core assets`);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, `progression-${envName}-1440x900.png`) });
      }
      await ctx.close();
      passed.push(`Lazy isolation: ${envName} fetched 0 Core assets`);
    }

    // 2. All 25 responsive viewports with safe-area insets
    const saveShots = new Set([
      '320x568',
      '390x844',
      '844x390_59',
      '768x1024',
      '1440x900',
      '2560x1080',
    ]);
    for (const vp of REQUIRED_VIEWPORTS) {
      const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      if (vp.side || vp.top || vp.bottom) {
        await page.addStyleTag({
          content: `.shell { ${vp.side ? `--left:${vp.side}px !important;--right:${vp.side}px !important;` : ''} ${vp.top ? `--top:${vp.top}px !important;` : ''} ${vp.bottom ? `--bottom:${vp.bottom}px !important;` : ''} }`,
        });
      }
      await waitForCoreReady(page);
      assert.equal(errors.length, 0, `${vp.name} page errors: ${errors.join('; ')}`);

      // Verify canvas is non-blank
      const buf = await sampleCanvasBuffer(page);
      assert.ok(buf && buf.some((v, idx) => idx % 4 !== 3 && v > 20), `${vp.name} canvas appears blank`);

      if (vp.w === 844 && vp.h === 390) {
        const domRects = await page.evaluate(() => {
          const q = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, r: r.right, b: r.bottom, width: r.width, height: r.height };
          };
          return {
            canvas: q('canvas'),
            layer: q('.hud .layer'),
            strong: q('.hud strong'),
            gauge: q('.hud .gauge'),
            nav: q('nav'),
            sync: q('.controls .sync'),
          };
        });
        assert.ok(domRects.canvas && domRects.layer, `Missing canvas or .hud .layer at ${vp.name}`);
        const moleBox = projectCompanionBox('844x390', 0, domRects.canvas);
        const bitBox = projectCompanionBox('844x390', 1, domRects.canvas);
        for (const [hudName, rect] of Object.entries(domRects)) {
          if (hudName === 'canvas' || !rect) continue;
          assert.equal(rectsOverlap(rect, moleBox), false, `${hudName} overlapped Mole at ${vp.name}`);
          assert.equal(rectsOverlap(rect, bitBox), false, `${hudName} overlapped Bit at ${vp.name}`);
        }
        const minClear = Math.min(
          minBoxGap(domRects.layer, moleBox),
          minBoxGap(domRects.layer, bitBox),
        );
        passed.push(`Dynamic clearance ${vp.name}: .hud .layer minGap=${minClear}px (Mole=${JSON.stringify(moleBox)}, Bit=${JSON.stringify(bitBox)})`);
      }
      if (shotsDir && saveShots.has(vp.name)) {
        await page.screenshot({ path: path.join(shotsDir, `core-${vp.name}.png`) });
        if (vp.name === '1440x900') {
          await page.screenshot({ path: path.join(shotsDir, 'progression-core-1440x900.png') });
        }
      }
      await ctx.close();
    }
    passed.push(`All ${REQUIRED_VIEWPORTS.length}/25 responsive viewports verified (non-blank canvas, 0 errors)`);

    // 3. Rendered pixel proof: stalled optional thermal asset NEVER blocks static Core
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.route('**/environments/core/embers.png', () => {
        // Intentionally never fulfill or abort: simulates indefinitely stalled optional request.
      });
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await waitForCoreReady(page);
      const buf = await sampleCanvasBuffer(page);
      // Warm orange/amber Iron Ocean center-left ocean pixel band should be rendered (R > G > B)
      const warmPixels = [];
      for (let i = 0; i < buf.length; i += 4) {
        if (buf[i] > 140 && buf[i + 1] > 50 && buf[i] > buf[i + 2] + 60) warmPixels.push(i);
      }
      assert.ok(warmPixels.length > 50, `Expected static Iron Ocean warm pixels while embers.png stalled (got ${warmPixels.length})`);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-stalled-optional-static.png') });
      }
      await ctx.close();
      passed.push(`P1 verified live: static Iron Ocean rendered (${warmPixels.length} warm ocean pixels) while embers.png stalled indefinitely`);
    }

    // 4. Rendered pixel proof: thermal animates when enabled vs static under reduced motion
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650, { droneLevel: 0 });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      const a = await sampleCanvasBuffer(page);
      await page.waitForTimeout(700);
      const b = await sampleCanvasBuffer(page);
      const changed = diffBuffers(a, b);
      assert.ok(changed > 20, `Expected live Iron Ocean animation pixel delta > 20 (got ${changed})`);
      await ctx.close();
      passed.push(`Live animation verified (${changed} sampled pixels changed over 700 ms)`);
    }

    {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      });
      const page = await ctx.newPage();
      const thermalRequests = [];
      page.on('request', (req) => {
        if (/environments\/core\/(embers|source-ocean|source-channel|mask-)/.test(req.url())) {
          thermalRequests.push(req.url());
        }
      });
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650, { droneLevel: 0 });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      assert.equal(thermalRequests.length, 0, 'Reduced motion should skip optional thermal texture requests');
      const a = await sampleCanvasBuffer(page);
      await page.waitForTimeout(700);
      const b = await sampleCanvasBuffer(page);
      const changed = diffBuffers(a, b);
      assert.equal(changed, 0, `Reduced motion output must remain pixel-stable (got ${changed} diffs)`);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-reduced-motion.png') });
      }
      await ctx.close();
      passed.push('Reduced motion verified (0 optional thermal requests, 0 pixel diff over 700 ms)');
    }

    // 5. Critical failure -> fallback -> online recovery on same canvas
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      let failRock = true;
      await page.route('**/environments/core/rock-bench-and-cut-face.png', (route) =>
        failRock ? route.fulfill({ status: 503, body: 'Unavailable' }) : route.continue(),
      );
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      const canvasBefore = await page.evaluateHandle(() => document.querySelector('canvas'));
      const fallbackBuf = await sampleCanvasBuffer(page);
      if (shotsDir) {
        await page.screenshot({ path: path.join(shotsDir, 'core-asset-fallback.png') });
      }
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
      await page.waitForTimeout(450);
      const recoveredBuf = await sampleCanvasBuffer(page);
      const recoveryDiff = diffBuffers(fallbackBuf, recoveredBuf);
      assert.ok(recoveryDiff > 500, `Expected visible scene change from fallback to Iron Ocean (got ${recoveryDiff})`);
      assert.equal(
        await page.evaluate((prev) => document.querySelector('canvas') === prev, canvasBefore),
        true,
        'Canvas must remain mounted during recovery',
      );
      await ctx.close();
      passed.push(`Critical failure fallback & recovery verified (${recoveryDiff} sampled pixels updated, same canvas)`);
    }

    // 6. Mantle-to-Core breakthrough transition pixel proof
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const apiState = { depth: 2_899_999 };
      await attachMockApi(page, apiState);
      await seedSave(page, 2_899_999);
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      const mantleBuf = await sampleCanvasBuffer(page);
      const canvasBefore = await page.evaluateHandle(() => document.querySelector('canvas'));
      apiState.depth = 2_900_005;
      await page.waitForFunction(() => document.body.innerText.includes('Core'), null, { timeout: 8000 });
      if (shotsDir) {
        for (let i = 1; i <= 4; i++) {
          await page.screenshot({ path: path.join(shotsDir, `transition-mantle-to-core-0${i}.png`) });
          await page.waitForTimeout(240);
        }
      } else {
        await page.waitForTimeout(950);
      }
      const coreBuf = await sampleCanvasBuffer(page);
      const transitionDiff = diffBuffers(mantleBuf, coreBuf);
      assert.ok(transitionDiff > 500, `Expected visible Mantle->Core pixel change (got ${transitionDiff})`);
      assert.equal(
        await page.evaluate((prev) => document.querySelector('canvas') === prev, canvasBefore),
        true,
        'Canvas must not remount during Mantle->Core transition',
      );
      await ctx.close();
      passed.push(`Mantle-to-Core breakthrough verified (${transitionDiff} sampled pixels changed, same canvas)`);
    }

    // 7. Representative performance benchmarks (warm-up 2.4s, sampling 15s when --full-bench else 2.5s)
    const warmupMs = fullBench ? 2400 : 1000;
    const sampleMs = fullBench ? 15000 : 2500;
    const benchSpecs = [
      { label: '390x844_dpr1_ambient', w: 390, h: 844, dpr: 1, hold: false },
      { label: '390x844_dpr1_digging', w: 390, h: 844, dpr: 1, hold: true },
      { label: '390x844_dpr3_ambient', w: 390, h: 844, dpr: 3, hold: false },
      { label: '1440x900_dpr1_ambient', w: 1440, h: 900, dpr: 1, hold: false },
      { label: '1440x900_dpr1_digging', w: 1440, h: 900, dpr: 1, hold: true },
      { label: '1440x900_dpr1_low_quality', w: 1440, h: 900, dpr: 1, hold: false, lowQuality: true },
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
      if (b.lowQuality) {
        await page.addInitScript(() => {
          globalThis.__deeperCoreThermal = { quality: 'low' };
        });
      }
      await attachMockApi(page, { depth: 3_482_650 });
      await seedSave(page, 3_482_650, b.hold ? { droneLevel: 0 } : {});
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForCoreReady(page);
      benchmarks.push(await measureFps(page, b.label, warmupMs, sampleMs, b.hold));
      await ctx.close();
    }
    passed.push(`Benchmarks completed (${benchmarks.length} profiles, warmup=${warmupMs}ms, sample=${sampleMs}ms)`);

    // 8. Real H.264 MP4 recordings using system ffmpeg (12-24 fps)
    if (videosDir && recordVideos && hasFfmpeg()) {
      const clips = [
        { name: 'mobile-core-ambient-idle.mp4', w: 390, h: 844, fps: 12, sec: 10, hold: false },
        { name: 'desktop-core-ambient-idle.mp4', w: 1440, h: 900, fps: 12, sec: 10, hold: false },
        { name: 'mobile-core-sustained-drilling.mp4', w: 390, h: 844, fps: 12, sec: 10, hold: true },
        { name: 'desktop-core-sustained-drilling.mp4', w: 1440, h: 900, fps: 12, sec: 10, hold: true },
        { name: 'desktop-core-reduced-motion.mp4', w: 1440, h: 900, fps: 12, sec: 4, hold: false, reduced: true },
        { name: 'desktop-core-thermal-off.mp4', w: 1440, h: 900, fps: 12, sec: 4, hold: false, thermalOff: true },
      ];
      for (const c of clips) {
        const ctx = await browser.newContext({
          viewport: { width: c.w, height: c.h },
          reducedMotion: c.reduced ? 'reduce' : 'no-preference',
        });
        const page = await ctx.newPage();
        if (c.thermalOff) {
          await page.addInitScript(() => {
            globalThis.__deeperCoreThermal = { mode: 'off' };
          });
        }
        await attachMockApi(page, { depth: 3_482_650 });
        await seedSave(page, 3_482_650);
        await page.goto(baseUrl, { waitUntil: 'networkidle' });
        await waitForCoreReady(page);
        await recordClipToMp4(page, path.join(videosDir, c.name), c.fps, c.sec, c.hold);
        recordedFiles.push(`recordings/${c.name}`);
        await ctx.close();
      }
      passed.push(`Recorded ${recordedFiles.length} H.264 MP4 clips via ffmpeg`);
    }

    if (reviewDir) {
      const csvHeader = 'profile,frames,median_fps,median_ms,p95_ms,p99_ms,worst_ms,over_50ms,heap_mb,ore_delta';
      const csvRows = benchmarks.map((b) =>
        [b.label, b.frames, b.medianFps, b.medianMs, b.p95Ms, b.p99Ms, b.worstMs, b.over50, b.heapMb ?? '', b.oreDelta].join(','),
      );
      writeFileSync(path.join(reviewDir, 'measurements.csv'), [csvHeader, ...csvRows].join('\n') + '\n');
      writeFileSync(path.join(reviewDir, 'report.json'), JSON.stringify({ passed, benchmarks, recordedFiles }, null, 2) + '\n');
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>DEEPER Phase 3G.1 — Iron Ocean Review Package</title>
<style>body{font-family:system-ui,sans-serif;background:#0d0b14;color:#f4ece1;margin:24px}h1,h2{color:#ffcf5c}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px}figure{background:#191321;border:1px solid #352740;border-radius:8px;padding:12px;margin:0}img,video{width:100%;height:auto;image-rendering:pixelated;border-radius:4px}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #352740;padding:8px;text-align:left}th{background:#22192e}</style></head><body>
<h1>DEEPER — Phase 3G.1: The Iron Ocean Review Package</h1>
<p>Verified live Chromium captures, pixel-level assertions, 25 responsive viewports, and H.264 MP4 gameplay clips. Headless Chromium FPS reflects software/SwiftShader rendering, not physical mobile GPU performance.</p>
<h2>Performance Benchmarks (<a href="measurements.csv" style="color:#7dd3fc">measurements.csv</a>)</h2>
<table><tr><th>Profile</th><th>Frames</th><th>Median FPS</th><th>Median ms</th><th>P95 ms</th><th>P99 ms</th><th>Worst ms</th><th>&gt;50ms</th><th>Heap MB</th><th>Ore Δ</th></tr>
${benchmarks.map((b) => `<tr><td>${b.label}</td><td>${b.frames}</td><td>${b.medianFps}</td><td>${b.medianMs}</td><td>${b.p95Ms}</td><td>${b.p99Ms}</td><td>${b.worstMs}</td><td>${b.over50}</td><td>${b.heapMb ?? 'n/a'}</td><td>${b.oreDelta}</td></tr>`).join('')}
</table>
<h2>Actual Application Screenshots</h2><div class="grid">
${[
  ['progression-crust-1440x900.png', 'Crust (0 m)'],
  ['progression-mantle-1440x900.png', 'Mantle (35,964 m)'],
  ['progression-core-1440x900.png', 'Core — Iron Ocean (3,482,650 m)'],
  ['core-390x844.png', 'Mobile Portrait (390×844)'],
  ['core-320x568.png', 'Compact Mobile (320×568)'],
  ['core-844x390_59.png', 'Landscape 844×390 (59 px insets)'],
  ['core-768x1024.png', 'Tablet (768×1024)'],
  ['core-2560x1080.png', 'Ultrawide (2560×1080)'],
  ['core-stalled-optional-static.png', 'Stalled Optional Thermal (Static Core Rendered)'],
  ['core-reduced-motion.png', 'Reduced Motion (0 thermal requests, 0 pixel diff)'],
  ['core-asset-fallback.png', 'Critical Asset Failure Fallback'],
  ['transition-mantle-to-core-01.png', 'Mantle→Core Transition 1'],
  ['transition-mantle-to-core-02.png', 'Mantle→Core Transition 2'],
  ['transition-mantle-to-core-03.png', 'Mantle→Core Transition 3'],
  ['transition-mantle-to-core-04.png', 'Mantle→Core Transition 4'],
].map(([f, c]) => `<figure><img src="screenshots/${f}" alt="${c}"><figcaption>${c}</figcaption></figure>`).join('')}
</div>
${recordedFiles.length ? `<h2>H.264 MP4 Gameplay Recordings</h2><div class="grid">${recordedFiles.map((f) => `<figure><video controls loop muted src="${f}"></video><figcaption>${f}</figcaption></figure>`).join('')}</div>` : ''}
</body></html>`;
      writeFileSync(path.join(reviewDir, 'index.html'), html);
    }

    console.log('CORE_E2E_3G1_PASSED:', JSON.stringify({ passed, benchmarks, recordedFiles }, null, 2));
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
