// Real browser decoder + AudioBufferSourceNode. No server, network or app required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const [{ output }] = await build({
  configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
  build: {
    write: false,
    lib: { entry: 'src/audio/assets.ts', formats: ['iife'], name: 'assets' },
  },
});

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: output[0].code });
  console.log('Chromium', browser.version());
  for (const [id, hz] of [['drill_loop', 64], ['passive_rig', 80]]) {
    const m4a = readFileSync(`public/assets/deeper/audio/sfx/${id}.m4a`, 'base64');
    for (const rate of [44_100, 48_000]) {
      const result = await page.evaluate(async ({ id, hz, rate, m4a }) => {
        const context = new OfflineAudioContext(1, rate * 120, rate);
        const decoded = await context.decodeAudioData(Uint8Array.from(atob(m4a), c => c.charCodeAt(0)).buffer);
        const buffer = assets.prepareBuffer(id, decoded);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = assets.manifest[id].loopStart;
        source.loopEnd = assets.manifest[id].loopEnd;
        source.connect(context.destination);
        source.start();
        const audio = (await context.startRendering()).getChannelData(0);
        const n = buffer.length;
        const steps = new Float32Array(n - 1);
        for (let i = 1; i < n; i++) steps[i - 1] = Math.abs(audio[i] - audio[i - 1]);
        const p95 = steps.sort()[Math.floor(steps.length * 0.95)];

        let maxError = 0, longestSilence = 0, quiet = 0;
        for (let i = 0; i < audio.length; i++) {
          maxError = Math.max(maxError, Math.abs(audio[i] - audio[i % n]));
          quiet = Math.abs(audio[i]) < 0.0001 ? quiet + 1 : 0;
          longestSilence = Math.max(longestSilence, quiet);
        }

        // The original 64 Hz motor has strong authored ±0.5 Hz sidebands.
        // Estimate its center using all 0.25 Hz bins within ±4 Hz (Goertzel).
        let power = 0, weighted = 0;
        for (let f = hz - 4; f <= hz + 4; f += 0.25) {
          const coeff = 2 * Math.cos(2 * Math.PI * f / rate);
          let a = 0, b = 0;
          for (let i = 0; i < n; i++) {
            const next = audio[i] + coeff * a - b;
            b = a;
            a = next;
          }
          const energy = a * a + b * b - coeff * a * b;
          weighted += f * energy;
          power += energy;
        }
        return {
          id, rate, decoded: decoded.length, start: Math.floor((decoded.length - n) / 2), frames: n,
          seamToP95: Math.abs(audio[n] - audio[n - 1]) / p95,
          centerHz: weighted / power, longestSilence, maxError,
        };
      }, { id, hz, rate, m4a });
      console.log(JSON.stringify(result));
      assert.equal(result.frames, rate * 4);
      assert(result.seamToP95 < 1, 'Seam jump exceeds p95 interior sample step');
      assert(Math.abs(result.centerHz - hz) < 0.05, 'Pitch changed');
      assert(result.longestSilence < rate * 0.001, 'Silent run of 1 ms or longer');
      assert(result.maxError < 1e-6, 'Signal drift between cycles');
    }
  }
} finally {
  await browser.close();
}
