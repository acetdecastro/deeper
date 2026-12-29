export const preferenceKey = 'deeper:audio:preferences:v1';

export interface AudioPreferences {
  masterMuted: boolean;
  masterVolume: number;
  sfxMuted: boolean;
  sfxVolume: number;
  musicMuted: boolean;
  musicVolume: number;
}

const defaults: AudioPreferences = {
  masterMuted: false, masterVolume: 1,
  sfxMuted: false, sfxVolume: 1,
  musicMuted: false, musicVolume: 1,
};

export function normalize(input: unknown, previous = defaults): AudioPreferences {
  const result = { ...previous };
  if (!input || typeof input !== 'object') return result;
  for (const key of ['masterMuted', 'sfxMuted', 'musicMuted'] as const) {
    const value = (input as Partial<AudioPreferences>)[key];
    if (typeof value === 'boolean') result[key] = value;
  }
  for (const key of ['masterVolume', 'sfxVolume', 'musicVolume'] as const) {
    const value = (input as Partial<AudioPreferences>)[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      result[key] = Math.max(0, Math.min(1, value));
    }
  }
  return result;
}

export function readPreferences(): AudioPreferences {
  try {
    return normalize(JSON.parse(localStorage.getItem(preferenceKey) ?? 'null'));
  } catch {
    return { ...defaults };
  }
}

export function savePreferences(preferences: AudioPreferences) {
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(preferences));
  } catch {
    // Private browsing and quota exhaustion leave the in-memory mix intact.
  }
}
