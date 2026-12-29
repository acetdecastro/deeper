import assert from 'node:assert/strict';

// Exercise the actual Canvas sampler at source resolution. No lighting,
// shadows, previous frames or foreground can hide a gap in the assembly.
export async function verifyGrounding(page) {
  const proof = await page.evaluate(async () => {
    const { machine, origin } = await import('/src/rendering/machine.ts');
    const { camera, viewport } = await import('/src/rendering/viewport.ts');
    const { createScene } = await import('/src/rendering/scene.ts');
    const { rig, clips } = await import('/src/rendering/assets.ts');
    const { Pilot } = await import('/src/rendering/characterAnimations.ts');
    const { hydraulicFrame } = await import('/src/rendering/rigMotion.ts');
    const { placements, split } = camera(390, 844);
    const art = new Map();
    async function decode(id, file) {
      const image = new Image();
      image.src = '/assets/deeper/' + file;
      await image.decode();
      art.set(id, image);
    }
    const pilots = [...clips.values()].filter((p) => p.id.startsWith('pilot.'));
    const rocks = placements.filter(
      (p) => p.asset.startsWith('support-') || (p.z >= split && p.z < split + 3),
    );
    await Promise.all([
      ...rig.layers.map((p) => decode(p.id, 'rig/' + p.file)),
      ...pilots.map((p) => decode(p.id, 'characters/' + p.file)),
      ...rocks.map((p) => decode(p.asset, 'environments/crust/' + p.asset + '.png')),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 512;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = false;
    c.setTransform(2, 0, 0, 2, -2 * origin.x, -2 * origin.y);
    const pilot = new Pilot();
    const pixels = () => c.getImageData(0, 0, 384, 512).data;
    const clear = () => c.clearRect(origin.x, origin.y, 192, 256);
    const pose = { dy: 0, bit: 0, hydraulic: 0, track: 0, glow: 0 };
    async function digest(seated) {
      clear();
      machine(c, art, seated, pose);
      const hash = await crypto.subtle.digest('SHA-256', pixels());
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    const bare = await digest(null);
    const occupied = await digest(pilot);

    // Mark exterior transparency in the readback. An unvisited zero alpha
    // pixel is a hole. The assembly has a clear border on all four sides.
    const queue = new Int32Array(384 * 512);
    function verifySilhouette(data) {
      function opaque(x, y) {
        if (data[(y * 384 + x) * 4 + 3] !== 255)
          throw Error('Gap at ' + [x, y] + ' ' + JSON.stringify(pose));
      }
      for (const y of [227, 228]) {
        for (let x = 35; x <= 91; x++) opaque(x, y);
        for (let x = 292; x <= 347; x++) opaque(x, y);
      }
      opaque(192, 503);
      let end = 0;
      function visit(i) {
        if (data[i] === 0) {
          data[i] = 1;
          queue[end++] = i;
        }
      }
      visit(3);
      for (let n = 0; n < end; n++) {
        const i = queue[n];
        visit(i - 4);
        visit(i + 4);
        visit(i - 1536);
        visit(i + 1536);
      }
      for (let i = 3; i < data.length; i += 4) {
        if (!data[i])
          throw Error('Enclosed hole at pixel ' + (i >> 2) + ' ' + JSON.stringify(pose));
      }
    }
    let combinations = 0;
    for (let dy = -2; dy <= 6; dy++) {
      const nearest = [0, 2, 4, 6, -2].flatMap((offset, i) =>
        Math.abs(offset - dy) <= 1 ? [i] : [],
      );
      if (!nearest.includes(hydraulicFrame(dy))) throw Error('Hydraulic mismatch at ' + dy);
      for (const hydraulic of nearest) {
        for (let bit = 0; bit < 12; bit++) {
          for (let track = 0; track < 4; track++) {
            Object.assign(pose, { dy, hydraulic, bit, track });
            clear();
            machine(c, art, pilot, pose);
            verifySilhouette(pixels());
            combinations++;
          }
        }
      }
    }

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
    const grips = rig.layers.find((p) => p.id === 'rig.controls');
    let registrations = 0;
    for (const clip of pilots) {
      pilot.clip = clip;
      pilot.elapsed = 0;
      for (let i = 0; i < clip.frameCount; i++) {
        const hands = clip.attachments[i];
        let resting;
        for (const dy of [0, 2, 4, 6, -2]) {
          const control = mask([
            {
              asset: grips.id,
              scale: 2,
              x: origin.x + grips.x / 2,
              y: origin.y + (grips.y + dy) / 2,
            },
          ]);
          for (const [x, y] of [hands.leftHand, hands.rightHand]) {
            if (!control(128 + 2 * x, 70 + 2 * y + dy)) throw Error('Unregistered grip ' + clip.id);
          }
          clear();
          machine(c, art, pilot, { ...pose, dy, hydraulic: hydraulicFrame(dy) });
          const cockpit = c.getImageData(128, 70 + dy, 128, 128).data;
          resting ??= cockpit;
          if (cockpit.some((v, j) => v !== resting[j])) throw Error('Cockpit shear ' + clip.id);
          registrations++;
        }
        pilot.elapsed += clip.frameDurationMs[i];
      }
    }
    const support = [];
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
          if (y >= 373 && rock(x, y + 1) === 255) backed++;
        }
        support.push(backed);
      }
    }
    const cover = mask(rocks.filter((p) => p.z >= split));
    let buried = 0;
    while (cover(192, 503 - buried) === 255) buried++;

    // Drive the real scene clock, including a resize and a Cinematic toggle.
    const scene = createScene(
      c,
      Object.assign(art, { miners() {}, environment() {} }),
      () => false,
      true,
    );
    const view = { ...viewport(384, 512, 1, 192, 256), scale: 2, x: 192, y: 503 };
    scene.resize(view);
    scene.feedback('impact', false, 1);
    const samples = [];
    const draw = c.drawImage.bind(c);
    c.drawImage = (image, ...args) => {
      if (image === art.get('rig.chassis.main')) samples.push(args[5] * 2 - 138);
      if (image === art.get('rig.bit') && args[5] !== 132) throw Error('Bit movement');
      if (image === art.get('rig.track.left') && args[5] !== 114.5) throw Error('Track movement');
      draw(image, ...args);
    };
    scene.draw(33, 0, false, false);
    scene.resize(view);
    scene.draw(50, 0, false, true);
    scene.draw(42, 0, false, false);
    return { bare, occupied, support, buried, combinations, registrations, samples };
  });
  assert.equal(proof.bare, '90eff08289a52a4a0943946dc4660feb9fc33d0a81546a7281384b53cef5f63b');
  assert.equal(proof.occupied, '1d8429b18669df02cc1d1caa6898b31531cad6f2ce6d61823a2717a0a106fcef');
  assert.deepEqual(proof.support, [99, 99, 99, 99, 98, 98, 98, 98]);
  assert.equal(proof.buried, 13);
  assert.equal(proof.combinations, 624);
  assert.equal(proof.registrations, 105);
  assert.deepEqual(proof.samples, [6, 4, -2]);
  console.log(
    'Both RGBA masters, 624 assemblies, 105 cockpit poses, 197 tread columns and 13 buried rows passed',
  );
}

// Fail cold loads in the real game and inspect what actually reaches the stage.
export async function verifyRigRecovery(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.drawn = new Set();
    const original = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
      if (image.src && /\/(rig|characters\/pilot)\//.test(image.src))
        window.drawn.add(image.src.split('/').pop());
      original.call(this, image, ...args);
    };
  });
  for (const missing of ['bit.png', 'deeper-pilot-blink.png']) {
    const route = '**/' + missing;
    await page.route(route, (r) => r.abort());
    await page.reload();
    await page.waitForFunction(() => window.drawn.has('piloted.png'));
    const ore = () => page.locator('.ore').textContent().then(Number);
    const before = await ore();
    await page.locator('.dig').click();
    await page.waitForFunction(
      (n) => Number(document.querySelector('.ore')?.textContent) > n,
      before,
    );
    const nav = page.getByRole('navigation');
    await nav.getByText('WORKSHOP').click();
    await page.locator('.upgrade-row').first().waitFor();
    await page.evaluate(() => window.drawn.clear());
    await nav.getByText('DIG', { exact: true }).click();
    await page.waitForFunction(() => window.drawn.has('piloted.png'));
    assert.deepEqual(await page.evaluate(() => [...window.drawn]), ['piloted.png']);
    await page.unroute(route);
  }
  console.log(
    'Cold drill and pilot failures use only the piloted fallback across navigation and digging',
  );
}
