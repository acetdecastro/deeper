import assert from 'node:assert/strict';

// Exercise the actual Canvas sampler at source resolution. No light or shadow
// textures participate in support or foreground coverage.
export async function verifyGrounding(page) {
  const proof = await page.evaluate(async () => {
    const { machine, origin } = await import('/src/rendering/machine.ts');
    const { camera } = await import('/src/rendering/viewport.ts');
    const { rig, clips } = await import('/src/rendering/assets.ts');
    const { Pilot } = await import('/src/rendering/characterAnimations.ts');
    const { placements, split } = camera(390, 844);
    const art = new Map();
    async function decode(id, file) {
      const image = new Image();
      image.src = '/assets/deeper/' + file;
      await image.decode();
      art.set(id, image);
    }
    await Promise.all(rig.layers.map((p) => decode(p.id, 'rig/' + p.file)));
    const rocks = placements.filter(
      (p) => p.asset.startsWith('support-') || (p.z >= split && p.z < split + 3),
    );
    await Promise.all(rocks.map((p) => decode(p.asset, 'environments/crust/' + p.asset + '.png')));
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 512;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = false;
    c.setTransform(2, 0, 0, 2, -2 * origin.x, -2 * origin.y);
    machine(c, art, new Pilot(), 0, false, 0);
    const pixels = () => c.getImageData(0, 0, 384, 512).data;
    const digest = await crypto.subtle.digest('SHA-256', pixels());
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    );
    function mask(parts) {
      c.clearRect(origin.x, origin.y, 192, 256);
      for (const p of parts) {
        const img = art.get(p.asset);
        c.drawImage(img, p.x, p.y, img.width / (p.scale ?? 1), img.height / (p.scale ?? 1));
      }
      const rgba = pixels();
      return (x, y) => rgba[(y * 384 + x) * 4 + 3];
    }
    const grips = rig.layers.find((p) => p.id === 'rig.controls');
    const control = mask([
      { asset: grips.id, scale: 2, x: origin.x + grips.x / 2, y: origin.y + grips.y / 2 },
    ]);
    for (const clip of clips.values()) {
      if (!clip.id.startsWith('pilot.')) continue;
      for (const pose of clip.attachments) {
        for (const [x, y] of [pose.leftHand, pose.rightHand]) {
          if (!control(128 + 2 * x, 70 + 2 * y)) throw Error('Unregistered grip ' + clip.id);
        }
      }
    }
    const support = [];
    for (const side of ['left', 'right']) {
      const rock = mask(rocks.filter((p) => p.asset === 'support-' + side));
      const track = rig.layers.find((p) => p.id === 'rig.track.' + side);
      const tread = mask([
        { asset: track.id, scale: 2, x: origin.x + track.x / 2, y: origin.y + track.y / 2 },
      ]);
      let backed = 0;
      for (let x = track.x; x < track.x + track.w; x++) {
        // Bottom 20 source rows include the rounded sole shoulders.
        let y = 392;
        while (y >= 373 && !tread(x, y)) y--;
        if (y >= 373 && rock(x, y + 1) === 255) backed++;
      }
      support.push(backed);
    }
    const cover = mask(rocks.filter((p) => p.z >= split));
    let buried = 0;
    while (cover(192, 503 - buried) === 255) buried++;
    return { hash, support, buried };
  });
  assert.equal(proof.hash, '90eff08289a52a4a0943946dc4660feb9fc33d0a81546a7281384b53cef5f63b');
  assert.deepEqual(proof.support, [99, 98]);
  assert.equal(proof.buried, 13);
  console.log('Approved machine reconstruction, 197 tread columns and 13 buried tip rows passed');
}
