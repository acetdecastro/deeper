// Render the actual handoff automation as two normalized channels, then
// exercise the live engine with the approved AAC sources. No server needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
try {
  const page = await browser.newPage();
  for (const [name, entry] of [['motor', 'src/audio/motor.ts'], ['audio', 'src/audio/index.ts']]) {
    const [{ output }] = await build({
      configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
      build: { write: false, lib: { entry, formats: ['iife'], name } },
    });
    await page.addScriptTag({ content: output[0].code });
  }
  const registry = JSON.parse(readFileSync('src/audio/manifest.json', 'utf8'));
  const assets = Object.fromEntries(Object.entries(registry).map(([id, { file }]) =>
    [id, readFileSync('public/assets/deeper/audio/sfx/' + file, 'base64')]));
  const result = { chromium: browser.version(), automation: [], playback: [] };
  for (const rate of [44100, 48000]) {
    for (const cancellation of ['cancelAndHoldAtTime', 'cancelScheduledValues']) {
      const check = await page.evaluate(async ({ rate, cancellation }) => {
        const ctx = new OfflineAudioContext(2, rate, rate);
        const channels = ctx.createChannelMerger(2);
        channels.connect(ctx.destination);
        const gains = [0, 1].map(channel => {
          const source = ctx.createConstantSource();
          const scale = ctx.createGain();
          scale.gain.value = 1 - channel;
          source.connect(scale).connect(channels, 0, channel);
          source.start();
          if (cancellation === 'cancelScheduledValues') scale.gain.cancelAndHoldAtTime = undefined;
          return scale.gain;
        });
        // Align 40 ms with a render quantum at either rate. At 44.1 kHz
        // that requires a 28-frame lead-in before the handoff starts.
        const anchor = Math.ceil(0.040 * rate / 128);
        const origin = anchor * 128 / rate - 0.040;
        const h = new motor.MotorHandoff('drill_loop', 'passive_rig', gains[0], gains[1], origin);
        let jumps = 0;
        function reverse(now) {
          const phase = h.phase(now);
          h.request(h.loser, now);
          jumps = Math.max(jumps, Math.abs(h.phase(now) - phase));
        }
        // Both commands run on the same pair of physical nodes.
        const pause = step => ctx.suspend((step * 128 + 0.1) / rate);
        let pending = pause(anchor);
        const rendering = ctx.startRendering();
        await pending;
        reverse(ctx.currentTime);
        reverse(ctx.currentTime + 0.0001);
        const doublePhase = h.phase(ctx.currentTime + 0.0001);
        let step = anchor;
        for (let i = 0; i < 84; i++) {
          // Alternate adjacent render quanta and wider spacings. All
          // following reversals use the live OfflineAudioContext clock.
          step += (i % 5) + 1;
          pending = pause(step);
          await ctx.resume();
          await pending;
          reverse(ctx.currentTime);
        }
        await ctx.resume();
        const output = await rendering;
        const a = output.getChannelData(0), b = output.getChannelData(1);
        let powerError = 0, maxStep = 0;
        for (let i = 1; i < output.length; i++) {
          powerError = Math.max(powerError, Math.abs(a[i] ** 2 + b[i] ** 2 - 1));
          maxStep = Math.max(maxStep, Math.abs(a[i] - a[i - 1]), Math.abs(b[i] - b[i - 1]));
        }
        return { rate, cancellation, reversals: 86, doublePhase, jumps, powerError, maxStep,
          end: [a.at(-1), b.at(-1)] };
      }, { rate, cancellation });
      result.automation.push(check);
      assert.ok(Math.abs(check.doublePhase - 0.49875) < 1e-12 && check.jumps < 1e-9, JSON.stringify(check));
      assert.ok(check.powerError < 0.0002 && check.maxStep < 0.001, JSON.stringify(check));
      assert.deepEqual(check.end, [0, 1]);
    }

    const playback = await page.evaluate(async ({ rate, assets }) => {
      const ctx = new OfflineAudioContext(2, rate * 11, rate);
      const engine = new audio.AudioEngine({
        motorHandoff: true, seed: 4271, createContext: () => ctx,
        fetchAsset: async id => Uint8Array.from(atob(assets[id]), c => c.charCodeAt(0)).buffer,
      });
      if (!await engine.unlock() || !engine.ready) throw new Error('Incomplete preload');
      engine.setPassive(true);
      const steps = [
        [0.5, 'startHold'], [0.54, 'endHold'], [0.55, 'startHold'], [0.7, 'diagnostics'],
        [5.1, 'endHold'], [5.135, 'startHold'], [5.14, 'endHold'], [5.3, 'diagnostics'],
        [10, 'stopAll'], [10.5, 'diagnostics'],
      ];
      const pause = seconds => ctx.suspend((Math.round(seconds * rate / 128) * 128 + 0.1) / rate);
      let pending = pause(steps[0][0]);
      const rendering = ctx.startRendering();
      let maxVoices = 0;
      const snapshots = [];
      for (let i = 0; i < steps.length; i++) {
        await pending;
        const [, method] = steps[i];
        engine[method]();
        const { loops, voices, transfer } = engine.diagnostics();
        snapshots.push({ time: ctx.currentTime, method, loops, voices, target: transfer?.target });
        maxVoices = Math.max(maxVoices, voices);
        if (i + 1 < steps.length) pending = pause(steps[i + 1][0]);
        await ctx.resume();
      }
      const rendered = await rendering;
      let peak = 0, postStop = 0, longestGap = 0;
      for (let c = 0; c < 2; c++) {
        const pcm = rendered.getChannelData(c);
        let gap = 0;
        for (let i = 0; i < pcm.length; i++) {
          const value = Math.abs(pcm[i]);
          peak = Math.max(peak, value);
          if (i >= 10.5 * rate) postStop = Math.max(postStop, value);
          if (i > 0.3 * rate && i < 10 * rate) {
            gap = value < 1e-4 ? gap + 1 : 0;
            longestGap = Math.max(longestGap, gap);
          }
        }
      }
      const events = engine.diagnostics().events;
      await engine.dispose();
      return { rate, snapshots, maxVoices, peak, postStop, longestGap,
        reversals: events.filter(e => e.action === 'reverse').length,
        loopsStarted: events.filter(e => e.action === 'play' && audio.manifest[e.id].loop).map(e => e.id) };
    }, { rate, assets });
    result.playback.push(playback);
    assert.ok(playback.peak > 0 && playback.peak < 1 && playback.postStop === 0, JSON.stringify(playback));
    assert.ok(playback.maxVoices <= 10 && playback.longestGap < rate / 1000, JSON.stringify(playback));
    assert.equal(playback.reversals, 4);
    assert.deepEqual(playback.loopsStarted, ['passive_rig', 'drill_loop', 'passive_rig']);
    assert.deepEqual(playback.snapshots[3].loops, ['drill_loop']);
    assert.deepEqual(playback.snapshots[7].loops, ['passive_rig']);
    assert.equal(playback.snapshots.at(-1).voices, 0);
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
