import { z } from 'zod';

const envelope = z.object({
  code: z.string(),
  message: z.string(),
  details: z.string().nullish(),
  hint: z.string().nullish(),
});

function postgrestError(body: string) {
  try {
    const result = envelope.safeParse(JSON.parse(body));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

type SettlementError =
  | { code: '23505' }
  | { code: 'P0005'; generation: number | null }
  | { code: 'P0004'; seconds: number }
  | { code: 'P0006' }
  | { code: 'P0007' }
  | { code: 'PT409' }
  | { code: 'PT403' };

// Match only the exceptions explicitly raised by our RPCs. An ordinary unique
// violation is not evidence that this submission ID has already been used.
export function decodeSettlementError(body: string): SettlementError | null {
  const error = postgrestError(body);
  if (!error) return null;
  const { code, message } = error;
  switch (code) {
    case 'PT409':
      return message === 'WORLD_GENERATION_MISMATCH' ? { code } : null;
    case 'PT403':
      return message === 'LEASE_REQUIRED' ? { code } : null;
    case '23505':
      return message === 'Conflict' ? { code } : null;
    case 'P0005': {
      if (message === 'REFRESH_REQUIRED') return { code, generation: null }; // legacy fence
      const match = /^REFRESH_REQUIRED:([1-9]\d{0,9})$/.exec(message);
      return match && Number(match[1]) <= 2147483647
        ? { code, generation: Number(match[1]) }
        : null;
    }
    case 'P0004': {
      // SQL uses transaction time, which can predate a competing reroll.
      const match = /^REROLL_COOLDOWN:([1-9]\d{0,9})$/.exec(message);
      return match && Number(match[1]) <= 2147483647 ? { code, seconds: Number(match[1]) } : null;
    }
    case 'P0006':
      return message === 'Closed' ? { code } : null;
    case 'P0007':
      return message === 'Paused' ? { code } : null;
    default:
      return null;
  }
}

// Keep legacy dig exceptions distinct from the versioned settlement contract.
export function decodeLegacyDigError(body: string) {
  const error = postgrestError(body);
  if (error?.code === 'P0001' && error.message === 'EXCAVATION_COMPLETE') return error.code;
  if (error?.code === 'P0003' && error.message === 'LEGACY_PATH_DISABLED') return error.code;
  if (error?.code === '23505' && error.message === 'Conflicting duplicate submission_id')
    return error.code;
  return null;
}
