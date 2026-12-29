import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const reviewDirIdx = args.indexOf('--review-dir');
const reviewDir = reviewDirIdx >= 0 ? args[reviewDirIdx + 1] : null;
const runBenchmarks = !args.includes('--skip-bench') && (args.includes('--bench') || Boolean(reviewDir));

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
          eventId: 'evt-1',
          publicPlayerId: 'p-1',
          displayName: 'BasaltHare-73',
          countryCode: 'PH',
          deltaMeters: 12,
          createdAt: new Date(Date.now() - 60_000).toISOString(),
        },
        {
          eventId: 'evt-2',
          publicPlayerId: 'p-2',
          displayName: 'NickelWren-09',
          countryCode: 'JP',
          deltaMeters: 40,
          createdAt: new Date(Date.now() - 180_000).toISOString(),
        },
      ];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          isActivity
            ? { recentActivity, activityUpdatedAt: new Date().toISOString() }
            : {
                leaderboard: [
                  {
                    publicPlayerId: 'p-2',
                    displayName: 'NickelWren-09',
                    countryCode: 'JP',
                    totalMeters: state.depth,
                  },
                ],
                recentActivity,
                totalUniqueDiggers: 7,
                leaderboardUpdatedAt: new Date().toISOString(),
                activityUpdatedAt: new Date().toISOString(),
              },
        ),
      });
    }
    if (url.includes('/api/profile')) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

async function verifyMantleGrounding(page) {
  return page.evaluate(async () => {
    const { machine, origin } = await import('/src/rendering/machine.ts');
    const { camera } = await import('/src/rendering/viewport.ts');
    const { rig, clips } = await import('/src/rendering/assets.ts');
    const { Pilot } = await import('/src/rendering/characterAnimations.ts');
    const { placements, split } = camera(390, 844, 'mantle');
    const art = new Map();
    async function decode(id, file) {
      const img = new Image();
      img.src = '/assets/deeper/' + file;
      await img.decode();
      art.set(id, img);
    }
    const pilots = [...clips.values()].filter((p) => p.id.startsWith('pilot.'));
    const rocks = placements.filter(
      (p) => p.asset.startsWith('support-') || (p.z >= split && p.z < split + 3),
    );
    await Promise.all([
      ...rig.layers.map((p) => decode(p.id, 'rig/' + p.file)),
      ...pilots.map((p) => decode(p.id, 'characters/' + p.file)),
      ...rocks.map((p) => decode(p.asset, 'environments/mantle/' + p.asset + '.png')),
    ]);

    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 512;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = false;
    c.setTransform(2, 0, 0, 2, -2 * origin.x, -2 * origin.y);
    const clear = () => c.clearRect(origin.x, origin.y, 192, 256);
    const pixels = () => c.getImageData(0, 0, 384, 512).data;

    function mask(parts) {
      clear();
      for (const p of parts) {
        const img = art.get(p.asset);
        const w = p.w ?? img.width;
        c.drawImage(
          img,
          (p.frame ?? 0) * w,
          0,
          w,
          img.height,
          p.x,
          p.y,
          w / (p.scale ?? 1),
          img.height / (p.scale ?? 1),
        );
      }
      const rgba = pixels();
      return (x, y) => rgba[(y * 384 + x) * 4 + 3];
    }

    // 1. Tread support (effects OFF): exact canonical predicate (y in 373..392, rock(x, y+1) === 255)
    const supportFrames = [];
    let flatSole = 0;
    let unsupported = 0;
    for (const side of ['left', 'right']) {
      const rock = mask(rocks.filter((p) => p.asset === 'support-' + side));
      const track = rig.layers.find((p) => p.id === 'rig.track.' + side);
      for (let frame = 0; frame < 4; frame++) {
        const tread = mask([
          {
            asset: track.id,
            frame,
            w: track.w,
            scale: 2,
            x: origin.x + track.x / 2,
            y: origin.y + track.y / 2,
          },
        ]);
        let backed = 0;
        for (let x = track.x; x < track.x + track.w; x++) {
          let y = 392;
          while (y >= 373 && !tread(x, y)) y--;
          if (y < 373) continue;
          if (rock(x, y + 1) === 255) {
            backed++;
            if (frame === 0 && y === 392) flatSole++;
          } else {
            unsupported++;
          }
        }
        supportFrames.push(backed);
      }
    }

    // 2. Foreground drill burial across all 12 auger frames (must be exact 13 source px)
    const foregroundMask = mask(rocks.filter((p) => p.z >= split && p.z < split + 3));
    const bitLayer = rig.layers.find((p) => p.id === 'rig.bit');
    const burialPerFrame = [];
    for (let frame = 0; frame < 12; frame++) {
      const bitMask = mask([
        {
          asset: bitLayer.id,
          frame,
          w: bitLayer.w,
          scale: 2,
          x: origin.x + bitLayer.x / 2,
          y: origin.y + bitLayer.y / 2,
        },
      ]);
      let firstCoveredY = -1;
      let tipY = -1;
      for (let y = 0; y < 512; y++) {
        if (bitMask(192, y) > 0) {
          tipY = y;
          if (firstCoveredY < 0 && foregroundMask(192, y) > 0) firstCoveredY = y;
        }
      }
      burialPerFrame.push(firstCoveredY >= 0 ? tipY - firstCoveredY + 1 : 0);
    }

    // 3. Machine silhouette zero separation at resting pose
    clear();
    machine(c, art, new Pilot(), { dy: 0, bit: 0, hydraulic: 0, track: 0, glow: 0 });
    const restAlpha = pixels()[(503 * 384 + 192) * 4 + 3];

    return {
      supportFrames,
      leftSupport: supportFrames[0],
      rightSupport: supportFrames[4],
      totalSupport: supportFrames[0] + supportFrames[4],
      flatSole,
      unsupported,
      burialPerFrame,
      restTipOpaque: restAlpha === 255,
    };
  });
}

async function verifyLayerIsolationAndFallbacks(page) {
  // Explicitly intercept real HTTP requests for optional and critical Mantle failure tests
  let blockEmber = false;
  let blockSupportLeft = false;
  let supportLeftRequests = 0;
  await page.route('**/assets/deeper/environments/mantle/ember.png', (route) => {
    if (blockEmber) return route.abort('failed');
    return route.continue();
  });
  await page.route('**/assets/deeper/environments/mantle/support-left.png', (route) => {
    supportLeftRequests++;
    if (blockSupportLeft) return route.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' });
    return route.continue();
  });

  // Expose network toggles to page.evaluate so the browser test drives exact failure/recovery phases
  await page.exposeFunction('__setMantleNetFaults', ({ ember, supportLeft }) => {
    if (typeof ember === 'boolean') blockEmber = ember;
    if (typeof supportLeft === 'boolean') blockSupportLeft = supportLeft;
    return { blockEmber, blockSupportLeft, supportLeftRequests };
  });

  const result = await page.evaluate(async () => {
    const { createScene } = await import('/src/rendering/scene.ts');
    const { viewport } = await import('/src/rendering/viewport.ts');
    const { loadArt, envAssetKey } = await import('/src/rendering/assets.ts');

    async function waitUntil(predicate, label, timeoutMs = 8000) {
      const start = performance.now();
      while (performance.now() - start < timeoutMs) {
        if (predicate()) return true;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for: ${label}`);
    }

    const canvas = document.createElement('canvas');
    canvas.width = 390;
    canvas.height = 844;
    const initialCanvas = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const view = viewport(390, 844, 1, 192, 256, 390);

    async function canvasDigest() {
      const hash = await crypto.subtle.digest('SHA-256', ctx.getImageData(0, 0, 390, 844).data);
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
    }

    // 1. Crust startup must not request any Mantle asset
    const requested = [];
    let currentLayer = 'crust';
    const artMain = loadArt(() => {});
    const origEnv = artMain.environment.bind(artMain);
    artMain.environment = (id, env = 'crust') => {
      requested.push(`${env}:${id}`);
      return origEnv(id, env);
    };
    const scene = createScene(ctx, artMain, () => currentLayer, false);
    scene.resize(view);
    const crustRequestedMantle = requested.some((k) => k.startsWith('mantle:'));

    await waitUntil(() => {
      scene.prepare();
      return scene.draw(16, 0, false, false);
    }, 'crust ready');
    const crustHash = await canvasDigest();

    // 2. P2 Exhausted-Retry Reproduction: return HTTP 503 for support-left.png across 4 attempts
    await window.__setMantleNetFaults({ supportLeft: true, ember: false });
    currentLayer = 'mantle';
    scene.prepare();
    await waitUntil(
      () => artMain.failed.has(envAssetKey('mantle', 'support-left')),
      'support-left attempt 1 failure',
    );
    scene.prepare();
    const mantleReadyDuringCriticalFailure = scene.draw(16, 0, false, false);
    const fallbackHash = await canvasDigest();
    const droppedCrustToFallback = fallbackHash !== crustHash;

    // Exhaust attempts 2, 3, and 4 while HTTP 503 persists
    for (let attempt = 2; attempt <= 4; attempt++) {
      scene.recover('online');
      scene.prepare();
      await waitUntil(
        () => artMain.failed.has(envAssetKey('mantle', 'support-left')),
        `support-left attempt ${attempt} failure`,
      );
    }
    const afterBurst = await window.__setMantleNetFaults({});
    const exhaustedAtFour = afterBurst.supportLeftRequests === 4;

    // Event storm (repeated online calls without offline transition) must stay blocked at 4
    for (let i = 0; i < 6; i++) {
      scene.recover('online');
      scene.prepare();
    }
    const afterStorm = await window.__setMantleNetFaults({});
    const stormBlockedAtFour = afterStorm.supportLeftRequests === 4;

    // 3. Restore HTTP 200 & perform genuine offline -> online recovery WITHOUT page reload
    await window.__setMantleNetFaults({ supportLeft: false });
    artMain.markOffline();
    scene.recover('online');
    scene.prepare();
    await waitUntil(() => {
      scene.prepare();
      return scene.draw(16, 0, false, false);
    }, 'mantle recovery after 4 exhausted attempts + offline->online transition');
    const recoveredMantleHash = await canvasDigest();
    const restoredMantleAfterRecovery =
      recoveredMantleHash !== fallbackHash && recoveredMantleHash !== crustHash;
    const sameCanvasPreserved = canvas === initialCanvas;

    // 4. Fresh art loader must also succeed cleanly (no stale cached failure)
    const artFresh = loadArt(() => {});
    const sceneFresh = createScene(ctx, artFresh, () => 'mantle', false);
    sceneFresh.resize(view);
    await waitUntil(() => {
      sceneFresh.prepare();
      return sceneFresh.draw(16, 0, false, false);
    }, 'fresh loader mantle ready');
    const freshLoaderReady = true;

    // 5. Optional asset failure (ember.png aborted) must still allow Mantle to render ready
    // Use a fresh scene after clearing ember via route fault on a dedicated check
    await window.__setMantleNetFaults({ ember: true });
    const artOpt = loadArt(() => {});
    artOpt.failed.add(envAssetKey('mantle', 'ember'));
    const sceneOpt = createScene(ctx, artOpt, () => 'mantle', false);
    sceneOpt.resize(view);
    await waitUntil(() => {
      sceneOpt.prepare();
      return sceneOpt.draw(16, 0, false, false);
    }, 'mantle ready with failed optional ember');
    const mantleReadyWithoutOptional = true;
    await window.__setMantleNetFaults({ ember: false });

    // 6. Crust-to-Mantle transition & reduced-motion direct switch
    let transLayer = 'crust';
    const artTrans = loadArt(() => {});
    const sceneTrans = createScene(ctx, artTrans, () => transLayer, false);
    sceneTrans.resize(view);
    await waitUntil(() => {
      sceneTrans.prepare();
      return sceneTrans.draw(16, 1, false, false);
    }, 'transition start crust ready');

    transLayer = 'mantle';
    await waitUntil(() => {
      sceneTrans.prepare();
      return sceneTrans.draw(16, 1, false, false);
    }, 'transition target mantle ready');
    const transitionActive = sceneTrans.hasEffects();
    sceneTrans.draw(200, 1, false, false);
    const transitionMidFrame = sceneTrans.hasEffects();
    sceneTrans.draw(16, 1, true, false);
    const transitionClearedReduced = !sceneTrans.hasEffects();

    // 7. Mantle-to-Core procedural fallback
    transLayer = 'core';
    sceneTrans.prepare();
    const coreReady = sceneTrans.draw(16, 1, false, false);

    return {
      crustRequestedMantle,
      crustReady: true,
      mantleReadyDuringCriticalFailure,
      droppedCrustToFallback,
      exhaustedAtFour,
      stormBlockedAtFour,
      restoredMantleAfterRecovery,
      sameCanvasPreserved,
      freshLoaderReady,
      mantleReadyWithoutOptional,
      transitionActive,
      transitionMidFrame,
      transitionClearedReduced,
      coreReady,
    };
  });

  await page.unroute('**/assets/deeper/environments/mantle/ember.png');
  await page.unroute('**/assets/deeper/environments/mantle/support-left.png');
  return { ...result, supportLeftRequests };
}

async function seedReturningSave(page, depth, droneLevel = 0) {
  await page.addInitScript(
    ({ d, drones }) => {
      localStorage.setItem(
        'deeper:save:v2',
        JSON.stringify({
          version: 2,
          ore: 25,
          pendingRawPower: 0,
          totalContributedMeters: 10,
          confirmedGlobalDepthMeters: d,
          drillLevel: 1,
          droneLevel: drones,
          capacitorLevel: 0,
          lastAccountedAt: Date.now(),
        }),
      );
    },
    { d: depth, drones: droneLevel },
  );
}

async function runBenchmarkSuite(browser, baseUrl) {
  const configs = [
    { label: '390x844_dpr1', width: 390, height: 844, dpr: 1 },
    { label: '390x844_dpr3', width: 390, height: 844, dpr: 3 },
    { label: '1440x900_dpr1', width: 1440, height: 900, dpr: 1 },
    { label: '2560x1080_dpr1', width: 2560, height: 1080, dpr: 1 },
  ];
  const results = [];
  for (const env of [
    { name: 'crust', depth: 100 },
    { name: 'mantle', depth: 35964 },
  ]) {
    for (const cfg of configs) {
      const ctx = await browser.newContext({
        viewport: { width: cfg.width, height: cfg.height },
        deviceScaleFactor: cfg.dpr,
      });
      const page = await ctx.newPage();
      await seedReturningSave(page, env.depth, 1);
      await attachMockApi(page, { depth: env.depth });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('.dig').first().waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(1200); // warm-up

      // Hold-to-Dig for 15 seconds while recording RAF frame intervals
      const digBtn = page.locator('.dig').first();
      const box = await digBtn.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
      }
      const stats = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const intervals = [];
            let prev = performance.now();
            const start = prev;
            function step(now) {
              intervals.push(now - prev);
              prev = now;
              if (now - start >= 15000) {
                intervals.sort((a, b) => a - b);
                const totalSec = (now - start) / 1000;
                const median = intervals[Math.floor(intervals.length * 0.5)] ?? 0;
                const p95 = intervals[Math.floor(intervals.length * 0.95)] ?? 0;
                const worst = intervals[intervals.length - 1] ?? 0;
                const over50 = intervals.filter((v) => v > 50).length;
                resolve({
                  frames: intervals.length,
                  fps: Number((intervals.length / totalSec).toFixed(2)),
                  medianMs: Number(median.toFixed(2)),
                  p95Ms: Number(p95.toFixed(2)),
                  worstMs: Number(worst.toFixed(2)),
                  framesOver50Ms: over50,
                });
              } else {
                requestAnimationFrame(step);
              }
            }
            requestAnimationFrame(step);
          }),
      );
      if (box) await page.mouse.up();
      results.push({ env: env.name, ...cfg, ...stats });
      await ctx.close();
    }
  }
  return results;
}

async function captureVisualReview(browser, baseUrl, outDir) {
  const shotsDir = path.join(outDir, 'screenshots');
  const vidsDir = path.join(outDir, 'recordings');
  mkdirSync(shotsDir, { recursive: true });
  mkdirSync(vidsDir, { recursive: true });

  async function openAtDepth(width, height, depth, opts = {}) {
    const contextOpts = {
      viewport: { width, height },
      deviceScaleFactor: opts.dpr ?? 1,
      reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
    };
    if (opts.record) {
      contextOpts.recordVideo = { dir: vidsDir, size: { width, height } };
    }
    const ctx = await browser.newContext(contextOpts);
    const page = await ctx.newPage();
    const state = { depth };
    if (!opts.keepCover) {
      await seedReturningSave(page, depth, opts.drones ?? 0);
    }
    await attachMockApi(page, state);
    if (opts.blockAsset) {
      await page.route(`**/${opts.blockAsset}`, (route) => route.abort());
    }
    const url = opts.unlit ? `${baseUrl}/?unlit=1` : baseUrl;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    return { ctx, page, state };
  }

  // 1. Key screenshots: Crust vs Mantle, Procedural Core, Desktop Standard & Cinematic, Effects-disabled grounding
  for (const [name, w, h, depth, opts] of [
    ['01-procedural-core-mobile', 390, 844, 2_900_000, {}],
    ['02-mantle-mobile-390x844', 390, 844, 35_964, {}],
    ['03-crust-mobile-390x844', 390, 844, 100, {}],
    ['04-mantle-desktop-standard-1440x900', 1440, 900, 35_964, {}],
    ['05-crust-desktop-standard-1440x900', 1440, 900, 100, {}],
    ['06-mantle-unlit-grounding-390x844', 390, 844, 35_964, { unlit: true }],
    ['07-mantle-unlit-grounding-1440x900', 1440, 900, 35_964, { unlit: true }],
  ]) {
    const { ctx, page } = await openAtDepth(w, h, depth, opts);
    await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
    if (name === '04-mantle-desktop-standard-1440x900') {
      // Desktop Cinematic parity check
      const cinBtn = page.getByRole('button', { name: /cinematic/i });
      if (await cinBtn.isVisible().catch(() => false)) {
        await cinBtn.click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(shotsDir, '08-mantle-desktop-cinematic-1440x900.png') });
      }
    }
    await ctx.close();
  }

  // 2. All 9 registered cameras + key intermediate viewports
  for (const [w, h] of [
    [375, 667],
    [390, 844],
    [430, 932],
    [768, 1024],
    [844, 390],
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [2560, 1080],
    [320, 568],
    [768, 896],
    [768, 897],
  ]) {
    const { ctx, page } = await openAtDepth(w, h, 35_964);
    await page.screenshot({ path: path.join(shotsDir, `cam-${w}x${h}.png`) });
    await ctx.close();
  }

  // 3. Key recordings (WebM via Chromium built-in MediaRecorder on canvas.captureStream)
  const recordCases = [
    ['mobile-idle', 390, 844, 35_964, {}, async (page) => page.waitForTimeout(2500)],
    [
      'mobile-drilling',
      390,
      844,
      35_964,
      {},
      async (page) => {
        const box = await page.locator('.dig').first().boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.waitForTimeout(2200);
          await page.mouse.up();
        }
      },
    ],
    ['desktop-standard', 1440, 900, 35_964, {}, async (page) => page.waitForTimeout(2200)],
    [
      'desktop-cinematic',
      1440,
      900,
      35_964,
      {},
      async (page) => {
        const cin = page.getByRole('button', { name: /cinematic/i });
        if (await cin.isVisible().catch(() => false)) await cin.click();
        await page.waitForTimeout(2200);
      },
    ],
    [
      'crust-to-mantle-transition',
      390,
      844,
      34_999,
      {},
      async (page, state) => {
        await page.waitForTimeout(800);
        state.depth = 35_000;
        await page.waitForTimeout(6000);
      },
    ],
    ['first-descent-mantle', 390, 844, 35_964, { keepCover: true }, async (page) => {
      await page.waitForTimeout(800);
      const startBtn = page.locator('.first-descent button').first();
      if (await startBtn.isVisible().catch(() => false)) await startBtn.click();
      await page.waitForTimeout(1600);
    }],
    ['auto-rig-passive', 390, 844, 35_964, { drones: 3 }, async (page) => page.waitForTimeout(2400)],
    ['reduced-motion', 390, 844, 35_964, { reducedMotion: true }, async (page) => page.waitForTimeout(1800)],
    ['missing-critical-fallback', 390, 844, 35_964, { blockAsset: 'support-left.png' }, async (page) => page.waitForTimeout(1800)],
  ];

  const recordings = [];
  for (const [label, w, h, depth, opts, action] of recordCases) {
    const { ctx, page, state } = await openAtDepth(w, h, depth, opts);
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const stream = canvas.captureStream(30);
      const chunks = [];
      const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      window.__mantleRecStop = () =>
        new Promise((resolve) => {
          rec.onstop = async () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            const buf = new Uint8Array(await blob.arrayBuffer());
            let bin = '';
            for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
            resolve(btoa(bin));
          };
          rec.stop();
        });
      rec.start(100);
    });
    await action(page, state);
    const b64 = await page.evaluate(() => window.__mantleRecStop());
    const outName = `${label}.webm`;
    writeFileSync(path.join(vidsDir, outName), Buffer.from(b64, 'base64'));
    await ctx.close();
    recordings.push({ label, file: outName });
  }
  return recordings;
}

async function main() {
  const chromePath = findChrome();
  assert(chromePath, 'No Chromium/Chrome binary found for Mantle E2E verification');

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const vite = await startVite(port);
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await attachMockApi(page, { depth: 35_964 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    // 1. Mandatory Physical Grounding Proof (Effects OFF)
    const grounding = await verifyMantleGrounding(page);
    console.log('Mantle Grounding Proof:', JSON.stringify(grounding));
    assert.equal(grounding.leftSupport, 99, 'Expected 99/99 left tread columns supported');
    assert.equal(grounding.rightSupport, 98, 'Expected 98/98 right tread columns supported');
    assert.equal(grounding.totalSupport, 197, 'Expected 197/197 total tread columns supported');
    assert.equal(grounding.flatSole, 130, 'Expected 130/130 flat-sole columns supported');
    assert.equal(grounding.unsupported, 0, 'Expected 0 unsupported tread columns');
    assert.deepEqual(
      grounding.burialPerFrame,
      Array(12).fill(13),
      'Expected exact 13 source px drill burial across all 12 auger frames',
    );
    assert.equal(grounding.restTipOpaque, true, 'Expected opaque drill tip at (192, 503)');

    // 2. Layer Isolation, Optional/Critical Fallback, Exhausted Retry Recovery & Transition
    // Run in a fresh BrowserContext starting at Crust so Mantle assets are genuinely uncached.
    const lifecycleCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const lifecyclePage = await lifecycleCtx.newPage();
    await attachMockApi(lifecyclePage, { depth: 100 });
    await lifecyclePage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const lifecycle = await verifyLayerIsolationAndFallbacks(lifecyclePage);
    await lifecycleCtx.close();
    console.log('Mantle Lifecycle Proof:', JSON.stringify(lifecycle));
    assert.equal(lifecycle.crustRequestedMantle, false, 'Crust startup must not request Mantle');
    assert.equal(lifecycle.crustReady, true, 'Crust must reach ready state');
    assert.equal(
      lifecycle.mantleReadyDuringCriticalFailure,
      false,
      'Mantle must fall back when critical asset fails',
    );
    assert.equal(
      lifecycle.droppedCrustToFallback,
      true,
      'Critical Mantle failure must drop stale Crust world to procedural fallback',
    );
    assert.equal(lifecycle.exhaustedAtFour, true, 'Initial burst must exhaust at 4 attempts');
    assert.equal(
      lifecycle.stormBlockedAtFour,
      true,
      'Event storm during cooldown must not issue extra requests beyond 4',
    );
    assert.equal(
      lifecycle.restoredMantleAfterRecovery,
      true,
      'Registered Mantle must be restored after 4 exhausted attempts + offline->online recovery without page reload',
    );
    assert.equal(lifecycle.sameCanvasPreserved, true, 'Original canvas must remain mounted');
    assert.equal(
      lifecycle.freshLoaderReady,
      true,
      'Fresh art loader must succeed after prior failed decode eviction',
    );
    assert(
      lifecycle.supportLeftRequests >= 5,
      `Expected >= 5 real HTTP requests for support-left.png (4 failed + 1 recovered), got ${lifecycle.supportLeftRequests}`,
    );
    assert.equal(
      lifecycle.mantleReadyWithoutOptional,
      true,
      'Mantle must still render when optional asset fails',
    );
    assert.equal(lifecycle.transitionActive, true, 'Crust-to-Mantle transition must activate');
    assert.equal(lifecycle.transitionMidFrame, true, 'Transition must remain active mid-fade');
    assert.equal(
      lifecycle.transitionClearedReduced,
      true,
      'Reduced motion must complete transition immediately',
    );
    assert.equal(lifecycle.coreReady, true, 'Core procedural fallback must report ready');
    await ctx.close();

    // 3. Optional 15s sustained Hold-to-Dig Benchmarks & Visual Review Bundle
    let benchmarks = [];
    let recordings = [];
    if (runBenchmarks) {
      benchmarks = await runBenchmarkSuite(browser, baseUrl);
      console.log('Mantle Benchmarks:', JSON.stringify(benchmarks, null, 2));
    }
    if (reviewDir) {
      mkdirSync(reviewDir, { recursive: true });
      recordings = await captureVisualReview(browser, baseUrl, reviewDir);
      writeFileSync(
        path.join(reviewDir, 'results.json'),
        JSON.stringify({ grounding, lifecycle, benchmarks, recordings }, null, 2) + '\n',
      );
    }
    console.log('MANTLE E2E VERIFICATION PASSED.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      process.kill(-vite.pid, 'SIGKILL');
    } catch {
      vite.kill('SIGKILL');
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
