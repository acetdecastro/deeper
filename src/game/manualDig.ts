import { MANUAL_DIG_BURST, MANUAL_DIGS_PER_SECOND } from './config';

export function createDigLimiter() {
  let tokens = MANUAL_DIG_BURST;
  let last = 0;
  return (nowMs: number): boolean => {
    if (!Number.isFinite(nowMs)) return false;
    const elapsed = Math.max(0, nowMs - last);
    last = Math.max(last, nowMs);
    tokens = Math.min(MANUAL_DIG_BURST, tokens + elapsed * MANUAL_DIGS_PER_SECOND / 1000);
    if (tokens < 1 - 1e-9) return false;
    tokens = Math.max(0, tokens - 1);
    return true;
  };
}

// One physical control owns a hold. Ignore repeats and unrelated releases.
export function createDigHold(dig: () => void) {
  let owner: number | string | undefined;
  let timer: ReturnType<typeof setInterval>;
  return {
    start(input: number | string) {
      if (owner !== undefined) return false;
      owner = input;
      timer = setInterval(dig, Math.ceil(1000 / MANUAL_DIGS_PER_SECOND));
      dig();
      return true;
    },
    stop(input?: number | string) {
      if (owner === undefined || (input !== undefined && input !== owner)) return false;
      clearInterval(timer);
      owner = undefined;
      return true;
    },
    click() {
      if (owner === undefined) dig();
    },
  };
}
