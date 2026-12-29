// Run with the local lab listening. Render to a directory outside the checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const folder = resolve(process.argv[2] ?? 'test-results/audio');
mkdirSync(folder, { recursive: true });
const origin = 'http://127.0.0.1:5274';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
const names = ['01-showcase', '02-single-digs', '03-hold-30s', '04-hold-120s', '05-passive',
  '06-sync', '07-combined', '08-restarts', '09-mute', '10-stress'];
const results = {};
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/render') return route.fulfill({ contentType: 'text/html', body: '<title>Render</title>' });
    return route.continue();
  });
  await page.goto(origin + '/render');
  let chunks;
  await page.exposeFunction('saveChunk', data => chunks.push(Buffer.from(data, 'base64')));
  for (const name of names) {
    chunks = [];
    const metrics = await page.evaluate(async name => {
      const { AudioEngine, manifest } = await import('/src/audio/index.ts');
      const rate = 48000;
      const timeline = new Map();
      // Chromium suspends on 128-frame boundaries. Group all events for the
      // same quantum and schedule the next suspension before resuming.
      function at(time, action) {
        const quantum = Math.round(time * rate / 128);
        if (!timeline.has(quantum)) timeline.set(quantum, []);
        timeline.get(quantum).push(action);
      }
      let duration = 0, expectedDigs = 0, impacts = 0, maxVoices = 0;
      function dig() {
        engine.acceptedDig();
        const now = context.currentTime;
        if (engine.diagnostics().events.some(e =>
          e.id.startsWith('dig_impact') && e.action === 'play' && Math.abs(e.time - now) < 0.001)) impacts++;
      }
      function hold(t, length) {
        at(t, () => engine.startHold());
        for (let i = 0; i < length * 6; i++) at(t + i / 6, dig);
        expectedDigs += Math.ceil(length * 6);
        at(t + length, () => engine.endHold());
      }
      function sync(t, trigger) {
        at(t, () => engine.finishSync(engine.beginSync(trigger), { receipts: [{
          submissionId: String(t), alreadyApplied: false, acceptedDeltaMeters: 1, acceptedRawPower: 1,
        }] }));
      }
      const rig = (t, on) => at(t, () => engine.setPassive(on));
      switch (name) {
        case '01-showcase':
          for (const [id, sound] of Object.entries(manifest)) {
            at(duration, () => engine.audition(id));
            if (sound.loop) at(duration + 5, () => engine.audition(id));
            duration += sound.loop ? 5.7 : Math.max(0.85, sound.duration + 0.45);
          }
          break;
        case '02-single-digs':
          for (let i = 0; i < 10; i++) at(0.15 + i * 1.1, dig);
          duration = 11;
          break;
        case '03-hold-30s':
        case '04-hold-120s': {
          const length = name.startsWith('03') ? 30 : 120;
          hold(0, length);
          duration = length + 0.6;
          break;
        }
        case '05-passive':
          rig(0, true);
          rig(16.25, false);
          duration = 17;
          break;
        case '06-sync':
          for (let i = 0; i < 6; i++) sync(i * 1.5 + 0.15, i % 2 ? 'auto' : 'manual');
          duration = 9;
          break;
        case '07-combined':
          rig(0, true);
          at(1.5, () => engine.cue('offline_collect'));
          at(3, dig);
          at(3.55, dig);
          at(4.3, () => engine.cue('ui_tab'));
          at(5.1, () => engine.cue('upgrade_success'));
          at(6, () => engine.cue('robot_happy'));
          hold(7, 17);
          for (let i = 0; i < 102; i++) at(7 + i / 6, () => engine.orePickup());
          sync(10, 'auto');
          sync(19, 'manual');
          at(25, () => engine.cue('upgrade_max'));
          rig(28, false);
          duration = 29;
          break;
        case '08-restarts':
          for (let i = 0; i < 15; i++) hold(0.7 * i, (i % 3 + 1) / 6);
          duration = 11;
          break;
        case '09-mute':
          rig(0, true);
          hold(0.5, 4);
          at(3, () => engine.setPreferences({ masterMuted: true }));
          at(5, () => engine.setPreferences({ masterMuted: false }));
          hold(6, 4);
          at(8, () => engine.setPreferences({ sfxMuted: true }));
          at(10.5, () => engine.setPreferences({ sfxMuted: false }));
          at(11, dig);
          rig(12, false);
          duration = 13;
          break;
        case '10-stress':
          rig(0, true);
          hold(0, 20);
          for (let i = 1; i < 20; i++) {
            // Competing rewards, drill hits, UI and server confirmation.
            at(i, () => {
              engine.orePickup();
              for (const id of ['ui_secondary', 'ui_tab', 'ui_primary', 'robot_happy',
                'upgrade_success', 'upgrade_max', 'offline_collect']) engine.cue(id);
            });
            sync(i, 'manual');
          }
          rig(20, false);
          duration = 21;
          break;
      }
      const context = new OfflineAudioContext(2, Math.round(duration * rate), rate);
      const engine = new AudioEngine({ seed: 4271, createContext: () => context });
      if (!await engine.unlock() || engine.diagnostics().cached !== 30) throw Error('Missing audio');
      const events = [...timeline].sort(([a], [b]) => a - b);
      const step = ([, actions]) => {
        actions.forEach(fn => fn());
        maxVoices = Math.max(maxVoices, engine.diagnostics().voices);
      };
      if (events[0][0] === 0) step(events.shift());
      const next = () => events.length ? context.suspend((events[0][0] * 128 + 0.5) / rate) : null;
      let pending = next();
      const rendered = context.startRendering();
      while (pending) {
        await pending;
        step(events.shift());
        pending = next();
        await context.resume();
      }
      const buffer = await rendered;
      const { played, dropped } = engine.diagnostics();
      await engine.dispose();
      let peak = 0, sum = 0;
      const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
      for (let base = 0; base < buffer.length; base += 65536) {
        const frames = Math.min(65536, buffer.length - base);
        const pcm = new Int16Array(frames * 2);
        for (let i = 0; i < frames; i++) {
          const a = left[base + i], b = right[base + i];
          peak = Math.max(peak, Math.abs(a), Math.abs(b));
          sum += a * a + b * b;
          pcm[i * 2] = Math.round(a * 32767);
          pcm[i * 2 + 1] = Math.round(b * 32767);
        }
        let text = '';
        const bytes = new Uint8Array(pcm.buffer);
        for (let i = 0; i < bytes.length; i += 8192) {
          text += String.fromCharCode(...bytes.subarray(i, i + 8192));
        }
        await window.saveChunk(btoa(text));
      }
      if (peak >= 1 || !peak) throw Error('Invalid sample peak ' + peak);
      if (name === '06-sync') {
        const level = t => left.subarray(t * rate, (t + 1) * rate).reduce((s, x) => s + x * x, 0);
        if (Math.abs(10 * Math.log10(level(1.5) / level(0)) + 8) > 0.15) throw Error('Sync balance');
      }
      if (name === '09-mute') {
        for (const t of [3.5, 8.5]) {
          if (left.subarray(t * rate, (t + 1) * rate).some(x => x !== 0)) throw Error('Mute leaked');
        }
      }
      if (/^0[34]/.test(name) && impacts !== expectedDigs) throw Error('Missing accepted impact');
      return { seconds: buffer.duration, maxVoices, played, dropped, impacts,
        peakDb: 20 * Math.log10(peak), rmsDb: 10 * Math.log10(sum / (buffer.length * 2)) };
    }, name);
    const file = join(folder, name + '.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 's16le', '-ar', '48000', '-ac', '2',
      '-i', 'pipe:0', '-c:a', 'pcm_s16le', file], { input: Buffer.concat(chunks) });
    const peak = execFileSync('ffprobe', ['-v', 'error', '-f', 'lavfi', '-i',
      'amovie=' + name + '.wav,aresample=192000,astats=metadata=1:reset=0',
      '-show_entries', 'frame_tags=lavfi.astats.Overall.Peak_level', '-of', 'csv=p=0'],
    { cwd: folder, encoding: 'utf8', maxBuffer: 4_000_000 });
    metrics.peak4xDb = Number(peak.trim().split('\n').at(-1));
    assert.ok(metrics.peak4xDb <= -1.5 && metrics.peakDb <= -1.5 && metrics.maxVoices <= 10);
    if (name === '01-showcase') assert.equal(metrics.played, 30);
    if (name === '10-stress') assert.equal(metrics.maxVoices, 10);
    results[name] = metrics;
    console.log(name, metrics);
  }
  writeFileSync(join(folder, 'render.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  await browser.close();
}
