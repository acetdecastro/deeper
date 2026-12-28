// Run with node --import tsx scripts/import-characters.ts /path/to/runtime.zip
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { registerClip, type Clip } from '../src/rendering/animation';

const zip = resolve(process.argv[2]);
const digest = createHash('sha256').update(readFileSync(zip)).digest('hex');
if (digest !== '348837b427557a95b12c0060d4f8c38b46b1d97bac28a3583748cd854c5b02cf') {
  throw Error('Expected the Batch 01C v01 runtime ZIP');
}
const read = (file: string) => execFileSync('unzip', ['-p', zip, file]);
const manifest = JSON.parse(
  read('07 - Runtime Metadata/deeper-character-animations-v01.json').toString(),
);
const files = new Map<string, Buffer>();
for (const clip of manifest.clips as Clip[]) {
  registerClip(clip);
  const png = read(clip.file);
  if (
    png.readUInt32BE(16) !== clip.frameWidth * clip.frameCount ||
    png.readUInt32BE(20) !== clip.frameHeight
  )
    throw Error('Unexpected strip size for ' + clip.id);
  const family = clip.id.split('.')[0];
  clip.file = (family === 'miner' ? 'miners' : family) + '/' + clip.file.split('/').pop();
  registerClip(clip);
  files.set('public/assets/deeper/characters/' + clip.file, png);
}
if (files.size !== 14) throw Error('Incomplete character export');
for (const [file, png] of files) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
}
manifest.pathBase = 'public/assets/deeper/characters';
writeFileSync('src/rendering/clips.json', JSON.stringify(manifest, null, 2) + '\n');
