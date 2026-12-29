// Run with the lab already listening. --smoke exercises the same paths with shorter loops.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const smoke = process.argv.includes('--smoke');
const origin = 'http://127.0.0.1:5274';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=document-user-activation-required'],
});
const errors = [];
const report = { chromium: browser.version(), smoke };

try {
  const page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === '/audio-check') {
      return route.fulfill({ contentType: 'text/html', body: '<button>Unlock</button>' });
    }
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    errors.push(url.pathname);
    return route.abort();
  });
  await page.goto(origin + '/audio-check');
  const cdp = await page.context().newCDPSession(page);
  const browserCdp = await browser.newBrowserCDPSession();
  async function memory() {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage');
    const { jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    return { heapBytes: usedSize, backingBytes: backingStorageSize, jsEventListeners };
  }
  async function cpuSeconds() {
    const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
    return processInfo.reduce((sum, p) => sum + p.cpuTime, 0);
  }
  // Whole Chromium process tree including the test driver in the page and the audio service.
  async function measure(run) {
    const before = await cpuSeconds();
    const start = performance.now();
    const result = await run();
    const wallMs = Math.round(performance.now() - start);
    const cpuMs = Math.round((await cpuSeconds() - before) * 1000);
    return { wallMs, cpuMs, ...result, ...await memory() };
  }

  await page.evaluate(async () => {
    window.wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.check = (condition, reason) => { if (!condition) throw new Error(reason); };
    let contexts = 0;
    let timing, tap, output;
    const connected = new Set();
    const { connect, disconnect } = AudioNode.prototype;
    window.peaks = { voices: 0, connectedNodes: 0, history: 0 };
    AudioNode.prototype.connect = function (to, ...rest) {
      const result = connect.call(this, to, ...rest);
      connected.add(this);
      peaks.connectedNodes = Math.max(peaks.connectedNodes, connected.size);
      if (to === this.context.destination) {
        // Side tap only. The real graph remains connected to the device destination.
        output = this;
        tap = this.context.createAnalyser();
        tap.fftSize = 8192;
        connect.call(output, tap);
      }
      return result;
    };
    AudioNode.prototype.disconnect = function (...args) {
      const result = disconnect.apply(this, args);
      connected.delete(this);
      return result;
    };
    window.AudioContext = class extends AudioContext {
      constructor(options) {
        const before = performance.now();
        super(options);
        contexts++;
        timing.constructorMs = performance.now() - before;
        this.addEventListener('statechange', () => {
          if (this.state === 'running') timing.runningMs = performance.now() - timing.start;
        }, { once: true });
      }
      decodeAudioData(...args) {
        const decoded = super.decodeAudioData(...args);
        decoded.then(buffer => {
          timing.firstDecodeMs ??= performance.now() - timing.start;
          timing.decodedBytes += buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
        }, () => {});
        return decoded;
      }
    };
    const { AudioEngine } = await import('/src/audio/index.ts');
    check(!contexts && !connected.size, 'Import initialized audio');
    window.inspect = () => {
      const d = engine.diagnostics();
      peaks.voices = Math.max(peaks.voices, d.voices);
      peaks.history = Math.max(peaks.history, d.events.length);
      check(d.voices <= 10 && d.events.length <= 64, 'Resource budget exceeded');
      check(d.loops.length <= 2 && new Set(d.loops).size === d.loops.length, 'Duplicate loop');
      return d;
    };
    window.shutdown = async () => {
      const context = output.context;
      await engine.dispose();
      await engine.dispose();
      const { voices, cached, loops } = inspect();
      check(context.state === 'closed' && !voices && !cached && !loops.length, 'Incomplete disposal');
      check(!connected.size, 'Nodes still connected after disposal');
      window.engine = output = tap = null;
      return { contexts, connectedNodes: connected.size, voices, cached };
    };
    document.querySelector('button').onclick = event => {
      check(event.isTrusted, 'Expected real gesture');
      const previous = contexts;
      const fail = window.corrupt;
      window.engine = new AudioEngine({
        seed: 42,
        ...(fail && {
          fetchAsset: async (id, url, signal) => id === 'ui_primary'
            ? new ArrayBuffer(8)
            : (await fetch(url, { signal })).arrayBuffer(),
        }),
      });
      check(previous === contexts, 'Constructor initialized audio');
      timing = { start: performance.now(), decodedBytes: 0 };
      const { start } = timing;
      const preload = Promise.all([engine.unlock(), engine.unlock()]).then(results => {
        check(results.every(Boolean) && contexts === previous + 1, 'Unlock failed');
        timing.unlockMs = performance.now() - start;
      });
      window.ready = (async () => {
        // As soon as any asset is ready, simulate fresh input using that
        // buffer. No extra network round trip or gating on the full cache.
        while (!inspect().cached) {
          check(performance.now() - start < 5000, 'No first decode');
          await wait(2);
        }
        check(!inspect().played, 'Unexpected autoplay');
        if (fail) {
          await preload;
          engine.cue('ui_primary');
          check(inspect().failed.includes('ui_primary') && !inspect().voices, 'Failed asset played');
          engine.cue('ui_secondary');
        } else {
          // Fetches run concurrently. Try the initial group in order.
          for (const id of ['ui_primary', 'dig_impact_01', 'dig_impact_02', 'dig_impact_03']) {
            engine.audition(id);
            if (inspect().played) break;
          }
        }
        const firstPlayMs = performance.now() - start;
        const samples = new Float32Array(tap.fftSize);
        do {
          await wait(4);
          tap.getFloatTimeDomainData(samples);
          check(performance.now() - start - firstPlayMs < 2000, 'No signal at destination');
        } while (!samples.some(x => Math.abs(x) > 0.0005));
        const firstSignalMs = performance.now() - start;
        disconnect.call(output, tap);
        await preload;
        const { state, sampleRate, cached, bytes, failed, dropped } = inspect();
        check(cached === (fail ? 29 : 30) && state === 'running', 'Incomplete preload');
        const { start: _, ...metrics } = timing;
        return { ...metrics, firstPlayMs, firstSignalMs, sampleRate, cached, bytes, failed, probeMisses: dropped };
      })();
    };
  });

  async function unlock(corrupt = false) {
    await page.evaluate(value => { window.corrupt = value; }, corrupt);
    await page.getByRole('button').click();
    return page.evaluate(() => window.ready);
  }
  report.startup = await unlock();
  await page.waitForTimeout(350);
  report.idle = await measure(async () => {
    await page.waitForTimeout(smoke ? 300 : 4000);
    const { voices, cached, played } = await page.evaluate(() => inspect());
    assert.equal(voices, 0);
    return { voices, cached, played };
  });
  report.drilling = await measure(() => page.evaluate(async seconds => {
    const latencies = [];
    const initial = inspect();
    const start = performance.now();
    const waitUntil = async t => {
      // Headless Chromium's output clock can run slower than wall time.
      // Drive accepted events from rendered time for a full 120 audible seconds.
      while (engine.diagnostics().fatigue.seconds < t) {
        check(performance.now() - start < (seconds + 30) * 1000, 'Audio clock stalled');
        await wait(Math.max(1, (t - engine.diagnostics().fatigue.seconds) * 1000));
      }
    };
    engine.setPassive(true);
    engine.startHold();
    let lastImpact;
    for (let i = 0; i < seconds * 6; i++) {
      await waitUntil(i / 6);
      const before = performance.now();
      engine.acceptedDig();
      latencies.push(performance.now() - before);
      const d = inspect();
      check(d.cached === 30 && d.state === 'running', 'Audio lost during drilling');
      const impact = d.events.findLast(e => e.action === 'play' && e.id.startsWith('dig_impact_'));
      check(impact && impact.id !== lastImpact, 'Missed or repeated impact');
      lastImpact = impact.id;
      if (i >= 6) check(d.loops.length === 2, 'Lost a continuous bed');
    }
    await waitUntil(seconds);
    const { fatigue, played, dropped, bytes } = inspect();
    engine.endHold();
    engine.setPassive(false);
    latencies.sort((a, b) => a - b);
    const percentile = p => latencies[Math.floor(p * latencies.length)];
    return {
      seconds, digs: latencies.length, scheduleMs: { p50: percentile(.5), p95: percentile(.95) },
      fatigue, played: played - initial.played, dropped: dropped - initial.dropped, bytes, ...peaks,
    };
  }, smoke ? 2 : 120));

  report.stress = await page.evaluate(async cycles => {
    await wait(650);
    check(!inspect().voices, 'Drill did not settle');
    engine.setPassive(true);
    engine.startHold();
    await wait(500);
    for (const id of ['rock_crunch_01', 'rock_crunch_02', 'rock_crunch_03', 'rock_crunch_04',
      'ui_primary', 'ui_secondary', 'ui_tab', 'debris_01', 'debris_02']) {
      engine.audition(id);
      inspect();
    }
    const confirm = token => engine.finishSync(token, { receipts: [
      { submissionId: 'pressure', acceptedRawPower: 1, acceptedDeltaMeters: 1, alreadyApplied: false },
    ] });
    confirm(engine.beginSync('manual'));
    await wait(30);
    check(peaks.voices === 10 && inspect().events.some(e => e.action === 'play' && e.id === 'sync_success'),
      'Confirmation lost under pressure');
    engine.setOwned(false);
    engine.setPassive(false);
    await wait(450);
    check(!inspect().voices, 'Ownership loss left audio active');
    engine.setOwned(true);
    engine.startHold();
    await wait(400);
    engine.setVisible(false);
    await wait(200);
    check(!inspect().voices && inspect().state === 'suspended', 'Background suspension failed');
    engine.setVisible(true);
    await wait(200);
    check(!inspect().loops.length, 'Stale hold resumed');
    for (let i = 0; i < cycles; i++) {
      engine.startHold();
      engine.startHold();
      engine.acceptedDig();
      inspect();
      await wait(i % 10 === 0 ? 360 : 15);
      engine.endHold();
      engine.endHold();
      const key = i % 2 ? 'masterMuted' : 'sfxMuted';
      engine.setPreferences({ [key]: true });
      const before = inspect().played;
      engine.acceptedDig();
      check(inspect().played === before, 'Muted event scheduled');
      engine.setPreferences({ [key]: false });
    }
    await wait(700);
    const { state, voices, played, dropped, cached } = inspect();
    check(state === 'running' && !voices && cached === 30, 'Recovery failed');
    return { cycles, muteCycles: cycles, settledVoices: voices, played, dropped, cached, ...peaks };
  }, smoke ? 4 : 100);

  const dispose = () => page.evaluate(() => shutdown());
  await dispose();
  report.firstDisposal = await memory();
  report.corruptAsset = await unlock(true);
  await dispose();
  for (let i = 0; i < (smoke ? 1 : 4); i++) {
    await unlock();
    report.finalDisposal = await dispose();
  }
  Object.assign(report.finalDisposal, await memory());
  assert.ok(report.finalDisposal.jsEventListeners <= report.firstDisposal.jsEventListeners,
    'Event listeners accumulated across disposals');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, (_, n) => typeof n === 'number' ? +n.toFixed(3) : n, 2));
} finally {
  await browser.close();
}
