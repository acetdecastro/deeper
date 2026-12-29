import { manifest, type SoundId } from './assets';

type Random = () => number;

// Mulberry32. Keep selection, probability and timbre draws on separate streams.
export function randomStream(seed: number): Random {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleBag<T>(items: readonly T[], random: Random) {
  const bag: T[] = [];
  let previous: T;
  return () => {
    if (!bag.length) {
      bag.push(...items);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      const last = bag.length - 1;
      if (bag[last] === previous) [bag[0], bag[last]] = [bag[last], bag[0]];
    }
    return previous = bag.pop()!;
  };
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function fatigue(seconds: number) {
  const phase = seconds % 14;
  const edge = clamp(Math.min(phase - 10, 14 - phase) / 0.45);
  const softening = (1 - Math.cos(Math.PI * edge)) / 2;
  // V02 specifies 800 ms and 1200 ms transitions to the two plateaus.
  const offsetDb = -1.5 * (clamp((seconds - 3) / 0.8) + clamp((seconds - 10) / 1.2));
  return { seconds, offsetDb, softening };
}

export function variation(id: SoundId, random: Random) {
  const between = ([low, high]: number[]) => low + random() * (high - low);
  return { pitch: between(manifest[id].pitch), offsetDb: between(manifest[id].variationDb) };
}

export interface Hit {
  id: SoundId;
  offsetDb: number;
  pitch: number;
  pan?: number;
  softening?: number;
}

export function createDrilling(seed: number) {
  const stream = () => randomStream(++seed);
  const impact = shuffleBag(['dig_impact_01', 'dig_impact_02', 'dig_impact_03', 'dig_impact_04'] as const, stream());
  const crunch = shuffleBag(['rock_crunch_01', 'rock_crunch_02', 'rock_crunch_03', 'rock_crunch_04'] as const, stream());
  const debris = shuffleBag(['debris_01', 'debris_02'] as const, stream());
  const addCrunch = stream(), addDebris = stream();
  const impactTone = stream(), crunchTone = stream(), debrisTone = stream();

  return (seconds: number): Hit[] => {
    const { softening, offsetDb } = fatigue(seconds);
    const id = impact();
    const tone = variation(id, impactTone);
    const hits: Hit[] = [{
      id, pitch: tone.pitch, softening,
      offsetDb: tone.offsetDb + offsetDb - 0.8 * softening,
    }];
    if (addCrunch() < 0.62) {
      const rock = crunch();
      hits.push({ id: rock, ...variation(rock, crunchTone) });
    }
    if (addDebris() < 0.16) {
      const chip = debris();
      hits.push({ id: chip, ...variation(chip, debrisTone), pan: (debrisTone() * 2 - 1) * 0.14 });
    }
    return hits;
  };
}
