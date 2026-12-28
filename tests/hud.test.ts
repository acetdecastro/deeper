import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import checksums from './hud-checksums.json';

const root = 'public/assets/deeper/ui/';

it('ships exactly the approved HUD, logo, Jersey fonts, licenses and V02.1 sprites', () => {
  const names = readdirSync(root).sort();
  expect(names).toEqual(Object.keys(checksums).sort());
  expect(names.filter(name => name.endsWith('-v01.png'))).toHaveLength(26);
  expect(names.filter(name => name.endsWith('-v02.png'))).toHaveLength(53);
  for (const [name, hash] of Object.entries(checksums)) {
    const file = readFileSync(root + name);
    expect(createHash('sha256').update(file).digest('hex'), name).toBe(hash);
    const size = name.match(/-(16|24|32|48)(?:-selected|-on-yellow)?-v02\.png$/);
    if (size) {
      expect(file.readUInt32BE(16), name).toBe(Number(size[1]));
      expect(file.readUInt32BE(20), name).toBe(Number(size[1]));
    }
  }
});
