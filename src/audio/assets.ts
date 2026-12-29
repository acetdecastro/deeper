import manifest from './manifest.json';

export { manifest };
export type SoundId = keyof typeof manifest;

// The guarded AAC loops contain the last 125 ms of the original cycle before
// it and the first 125 ms after it. Any rotation inside that span works, even
// if the decoder retains some priming or padding. Never play the guard itself.
export function prepareBuffer(id: SoundId, decoded: AudioBuffer): AudioBuffer {
  const asset = manifest[id];
  if (!asset.loop) return decoded;

  const { sampleRate } = decoded;
  const length = Math.round(sampleRate * asset.duration);
  const start = Math.floor((decoded.length - length) / 2);
  const overlap = Math.round(sampleRate * 0.02);
  // Reject malformed/truncated data instead of looping across a silent gap.
  const guard = asset.guardSeconds * sampleRate;
  if (decoded.numberOfChannels !== 1 || Math.abs(start - guard) > guard / 2) {
    throw new Error(`Unexpected decoded loop bounds for ${id}`);
  }

  const cycle = new AudioBuffer({ numberOfChannels: 1, length, sampleRate });
  const source = decoded.getChannelData(0);
  const samples = cycle.getChannelData(0);
  samples.set(source.subarray(start, start + length));

  // Match the last sample to its natural successor, then blend back into
  // the head over 20 ms. These are correlated copies, so gains sum to one.
  for (let i = 0; i < overlap; i++) {
    const tail = (1 + Math.cos(Math.PI * i / (overlap - 1))) / 2;
    samples[i] += tail * (source[start + length + i] - samples[i]);
  }
  return cycle;
}
