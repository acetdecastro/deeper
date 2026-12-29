import { bindGeneration, floorKey, generation, roundKey } from './generation';
export const PLAYTEST_LIMIT = 2_900_000;
// A lease never owns a save. It authorizes play only while this document
// separately holds the existing Web Lock and the same Firebase identity.
export type AdmissionStatus =
  | 'changed'
  | 'checking'
  | 'ready'
  | 'full'
  | 'busy'
  | 'offline'
  | 'auth'
  | 'deleted'
  | 'unavailable'
  | 'expired';
export interface PlaytestConfig {
  maxPlayers: number;
  feedbackUrl: string | null;
}

export const playtestEnabled =
  typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="deeper-playtest"][content="enabled"]');

export async function readPlaytestConfig(): Promise<PlaytestConfig> {
  const response = await fetch('/api/playtest', {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Admission unavailable');
  const config = await response.json();
  if (
    config?.enabled !== true ||
    !Number.isInteger(config.maxPlayers) ||
    config.maxPlayers < 1 ||
    config.maxPlayers > 100
  )
    throw new Error('Invalid playtest configuration');
  await bindGeneration(config.worldGeneration);
  return {
    maxPlayers: config.maxPlayers,
    feedbackUrl: typeof config.feedbackUrl === 'string' ? config.feedbackUrl : null,
  };
}

const previousKey = 'deeper:playtest:01:session';
const heartbeat = 30_000;
const lease = 90_000;
const timeout = 10_000;

interface Owner {
  uid: string;
  current: () => boolean;
  token: () => Promise<string>;
  save: () => void;
}

function send(
  action: 'acquire' | 'renew' | 'release',
  token: string,
  sessionId: string,
  previousSessionId?: string,
  signal?: AbortSignal,
) {
  return fetch('/api/playtest', {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal,
    keepalive: action === 'release',
    headers: {
      'X-Deeper-Generation': String(generation),
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action, sessionId, previousSessionId }),
  });
}

export class Admission {
  private listeners = new Set<() => void>();
  private status: AdmissionStatus;
  private attemptNumber = 0;
  private owner?: {
    id: string;
    uid: string;
    valid: () => boolean;
    retry: () => void;
    stop: () => void;
    lose: (reason: AdmissionStatus) => void;
  };

  constructor(readonly enabled: boolean) {
    this.status = enabled ? 'checking' : 'ready';
  }

  snapshot = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify(status: AdmissionStatus) {
    this.status = status;
    this.listeners.forEach((listener) => listener());
  }
  retry = () => (this.status === 'changed' ? location.reload() : this.owner?.retry());

  // Check on input too. A suspended page may resume before its timers fire.
  canPlay(uid?: string | null) {
    return (
      !this.enabled || (this.status === 'ready' && this.owner?.uid === uid && !!this.owner?.valid())
    );
  }

  // Only gameplay mutations carry this header. A lost lease is never evidence
  // of settlement or rejection. Keep the durable submission for reconciliation.
  async write(fetchImpl: typeof fetch, url: string, init: RequestInit) {
    if (!this.enabled) return fetchImpl(url, init);
    const owner = this.owner;
    if (!owner || !this.canPlay(owner.uid)) throw new Error('Admission required');
    const attempt = this.attemptNumber;
    const headers = new Headers(init.headers);
    headers.set('X-Deeper-Generation', String(generation));
    headers.set('X-Deeper-Session', owner.id);
    const response = await fetchImpl(url, { ...init, headers, redirect: 'error' });
    if (owner === this.owner && attempt === this.attemptNumber && this.status === 'ready') {
      if (
        response.status === 409 &&
        (
          await response
            .clone()
            .json()
            .catch(() => null)
        )?.code === 'WORLD_GENERATION_MISMATCH'
      ) {
        if (owner === this.owner && attempt === this.attemptNumber) owner.lose('changed');
        throw new Error('Expedition changed');
      }
      if (response.status === 403) owner.lose('expired');
      if (response.status === 503) owner.lose('unavailable');
    }
    return response;
  }

  open(miner: Owner) {
    if (!this.enabled) return;
    this.owner?.stop();
    const id = crypto.randomUUID();
    let previous: string | undefined;
    try {
      // Only a hint for a conditional replacement. SQL also requires the same UID.
      const hint = localStorage.getItem(roundKey(previousKey));
      if (hint && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(hint)) previous = hint;
    } catch {
      /* Expiry still works when browser storage is blocked. */
    }
    let token: string | undefined;
    let disposed = false;
    let request: AbortController | undefined;
    let next: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let until = 0;
    let wallUntil = 0;
    const current = () => !disposed && miner.current();
    const valid = () => current() && performance.now() < until && Date.now() < wallUntil;
    const cancel = () => {
      clearTimeout(next);
      clearTimeout(expiry);
      request?.abort();
      request = undefined;
      until = wallUntil = 0;
    };
    const lose = (reason: AdmissionStatus) => {
      if (disposed) return;
      cancel();
      if (this.status === 'ready' && current()) miner.save();
      this.notify(reason);
    };
    const attempt = async (action: 'acquire' | 'renew') => {
      if (!current() || request) return;
      if (action === 'acquire') {
        // A delayed failure from a previous grant cannot eject a rejoined owner.
        this.attemptNumber++;
        this.notify('checking');
      }
      const controller = (request = new AbortController());
      const active = () => request === controller && current();
      let stage: AdmissionStatus = 'auth';
      const timer = setTimeout(() => {
        if (active()) lose(navigator.onLine ? stage : 'offline');
      }, timeout);
      try {
        const fresh = await miner.token();
        if (!active()) return;
        token = fresh;
        stage = 'unavailable';
        // Count network time against the lease, never beyond server expiry.
        const start = performance.now();
        const wall = Date.now();
        const response = await send(
          action,
          fresh,
          id,
          action === 'acquire' ? previous : undefined,
          controller.signal,
        );
        const data = await response.json();
        if (!active()) return;
        // A definite denial owns no slot. Avoid a release RPC on every
        // reload of a full mine. Keep best-effort cleanup for lost responses.
        if (response.status === 429 && data?.code === 'MINE_FULL') {
          token = undefined;
          return lose('full');
        }
        if (response.status === 409 && data?.code === 'SESSION_ACTIVE') {
          token = undefined;
          return lose('busy');
        }
        if (response.status === 409 && data?.code === 'WORLD_GENERATION_MISMATCH')
          return lose('changed');
        if (response.status === 409 && data?.code === 'LEASE_LOST') return lose('expired');
        if (response.status === 401) {
          const retired = data?.code === 'ACCOUNT_DELETED' || data?.code === 'AUTH_BEFORE_CUTOVER';
          return lose(action === 'acquire' && retired ? 'deleted' : 'auth');
        }
        if (!response.ok || data?.ok !== true || data.leaseMs !== lease) return lose('unavailable');
        until = start + lease;
        wallUntil = wall + lease;
        if (!valid()) return lose(navigator.onLine ? 'expired' : 'offline');
        if (action === 'acquire') {
          try {
            localStorage.setItem(roundKey(previousKey), id);
          } catch {
            /* Optional refresh hint. */
          }
        }
        clearTimeout(expiry);
        expiry = setTimeout(
          () => lose(navigator.onLine ? 'expired' : 'offline'),
          until - performance.now(),
        );
        next = setTimeout(() => {
          if (!document.hidden) void attempt('renew');
        }, heartbeat);
        this.notify('ready');
      } catch {
        if (active()) lose(navigator.onLine ? stage : 'offline');
      } finally {
        clearTimeout(timer);
        if (request === controller) request = undefined;
      }
    };
    const retry = () => {
      if (!valid()) void attempt('acquire');
    };
    const resume = () => {
      if (document.hidden || !current()) return;
      if (this.status === 'ready') {
        if (!valid()) return lose(navigator.onLine ? 'expired' : 'offline');
        if (performance.now() >= until - lease + heartbeat) {
          clearTimeout(next);
          void attempt('renew');
        }
      } else if (this.status === 'offline' && navigator.onLine) retry();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === floorKey && Number(event.newValue) > generation) lose('changed');
    };
    window.addEventListener('storage', changed);
    const stop = () => {
      window.removeEventListener('storage', changed);
      if (disposed) return;
      disposed = true;
      cancel();
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
      this.owner = undefined;
      this.notify('checking');
      // A late release can only remove this exact lease. Do not wait on
      // Firebase or block a handoff, sign-out, navigation or local save.
      if (token) void send('release', token, id).catch(() => {});
    };
    this.owner = { id, uid: miner.uid, valid, stop, retry, lose };
    window.addEventListener('pagehide', stop);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    retry();
    return stop;
  }
}

export const admission = new Admission(playtestEnabled);
