// Node 24, Info-ZIP unzip, FFmpeg + ffprobe. Run from the repository root.
// node scripts/audio/prepare-sfx.mjs path/to/masters.zip path/to/mixing-contract-v02.json [--check]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [zip, contract, option] = process.argv.slice(2);
assert(zip && contract && (!option || option === '--check'),
  'Expected the 04A.1 masters ZIP and 04A.3.1 JSON mixing contract, optionally --check');
const output = 'public/assets/deeper/audio/sfx';
const registry = 'src/audio/manifest.json';
const sha256 = data => createHash('sha256').update(data).digest('hex');

// Pin both sources before extracting anything. Read WAV bytes directly from the
// verified archive, never from a directory that may contain edited versions.
assert.equal(sha256(readFileSync(zip)), 'c69a572b2085157f69d170fc77b2417adc565c4481240d8029e23ffc0367ca13', '04A.1 ZIP');
const mix = readFileSync(contract);
assert.equal(sha256(mix), '0c699a544520456d2e2e98f15f7d83a66868b29d2f72f3c04db054668fb322ff', '04A.3.1 V02');
const fatigue = JSON.parse(mix).sustained_hold_to_dig_fatigue_contract;
const extract = name => execFileSync('unzip', ['-p', resolve(zip), name]);
const metadata = extract('deeper-audio-manifest-v01.json');
assert.equal(sha256(metadata), '6c81c7c0e734be99a6eb1f5df928fea8135ca4bf4fe31e13cb475cad92780f83', '04A.1 manifest');
const { sounds } = JSON.parse(metadata);
assert.equal(sounds.length, 30);
assert.equal(new Set(sounds.map(s => s.id)).size, 30);

function probe(path, input) {
  const { streams } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,profile,sample_rate,channels,duration,bits_per_sample',
    '-of', 'json', path,
  ], { input }));
  assert.equal(streams.length, 1);
  const [stream] = streams;
  assert.equal(stream.channels, 1);
  assert.equal(stream.sample_rate, '48000');
  return stream;
}

function encode(sound, stage) {
  const { id, loop, duration_s: duration } = sound;
  const wav = extract(sound.relative_path);
  assert.equal(sha256(wav), sound.sha256, id);
  assert.equal(wav.length, sound.file_size_bytes);
  const source = probe('pipe:0', wav);
  assert.equal(source.codec_name, 'pcm_s24le');
  assert.equal(source.bits_per_sample, 24);
  const frames = Math.round(48_000 * duration);
  assert.equal(wav.length, 44 + frames * 3); // All 30 masters use a canonical PCM header.
  if (loop) assert.equal(duration, 4);

  // Give the AAC encoder cyclic context. After decoding, any four seconds
  // inside these 125 ms guards is an uninterrupted rotation of the source.
  const guard = loop ? 6_000 : 0;
  const loopFilter = loop ? ['-af',
    `aloop=loop=2:size=${frames},atrim=start_sample=${frames - guard}:end_sample=${2 * frames + guard},asetpts=PTS-STARTPTS`,
  ] : [];
  const file = `${id}.m4a`;
  const path = join(stage, file);
  execFileSync('ffmpeg', [
    '-nostdin', '-v', 'error', '-i', 'pipe:0', ...loopFilter, '-map_metadata', '-1',
    '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '96k', '-ar', '48000', '-ac', '1',
    '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:a', '+bitexact', path,
  ], { input: wav });
  const stream = probe(path);
  assert.equal(stream.codec_name, 'aac');
  assert.equal(stream.profile, 'LC');
  assert.equal(Math.round(Number(stream.duration) * 48_000), frames + 2 * guard);
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, '-f', 'null', '-']);
  const encoded = readFileSync(path);
  const variation = fatigue[id.replace(/_\d+$/, '')];
  return {
    id, file, category: sound.category, bus: sound.bus, duration,
    priority: sound.playback_priority,
    gainDb: id === 'passive_rig' ? -6.5 : sound.recommended_default_gain_db, // V01.1, before ducking
    pitch: variation?.pitch_variation_semitones ?? sound.recommended_pitch_variation_semitones,
    variationDb: variation?.gain_variation_db ?? sound.recommended_gain_variation_db,
    cooldownMs: sound.min_retrigger_interval_ms, maxVoices: sound.max_simultaneous_voices,
    fadeIn: sound.fade_in_s, fadeOut: sound.fade_out_s,
    loop, loopStart: sound.loop_start_s, loopEnd: sound.loop_end_s, guardSeconds: guard / 48_000,
    bytes: encoded.length, sha256: sha256(encoded), masterBytes: wav.length, masterSha256: sound.sha256,
  };
}

const stage = mkdtempSync('scripts/audio/.encode-');
try {
  const entries = sounds.map(s => encode(s, stage));
  const total = entries.reduce((sum, e) => sum + e.bytes, 0);
  assert(total < 500_000, 'Core SFX payload exceeds budget');
  const manifest = Object.fromEntries(entries.map(e => [e.id, e]));
  const json = JSON.stringify(manifest, null, 2) + '\n';
  if (option === '--check') {
    assert.equal(readFileSync(registry, 'utf8'), json, 'Rebuilt manifest differs');
    for (const { file, sha256: hash } of entries) assert.equal(sha256(readFileSync(join(output, file))), hash, file);
  } else {
    mkdirSync(output, { recursive: true });
    mkdirSync('src/audio', { recursive: true });
    for (const { file } of entries) renameSync(join(stage, file), join(output, file));
    writeFileSync(registry, json);
  }
  console.log(`Verified ${entries.length} WAV masters and ${total} bytes of mono 48 kHz AAC-LC`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
