import type { useGameStore } from '../stores/gameStore';
import { writeGameSave } from './persistence';

const lockName = 'deeper:game';
const wakeKey = 'deeper:handoff';
export type TabStatus =
  | 'secondary'
  | 'unreadable'
  | 'waiting'
  | 'saving'
  | 'failed'
  | 'unavailable';

export function createActiveTabController(
  store: typeof useGameStore,
  report: (status: TabStatus) => void,
  onAcquired: () => void,
) {
  const state = store.getState;
  state().setSecondaryTab(true);
  let channel: BroadcastChannel | undefined;
  let request: AbortController | undefined;
  let release: (() => void) | undefined;
  let disposed = false;
  let saving = false;

  // Only the holder can run this final write. Pause all inputs and timers first.
  // A submission already sent may still commit or leave a durable retry ID.
  async function handoff() {
    if (!release || saving) return;
    saving = true;
    report('saving');
    state().setSecondaryTab(true);
    if (state().isSyncing) {
      await new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe((current) => {
          if (!current.isSyncing) {
            unsubscribe();
            resolve();
          }
        });
      });
    }
    // Keep the simulation cursor alongside the balance. Hydration accounts for
    // exactly the remaining interval, including time spent waiting for sync.
    const result = writeGameSave(state());
    saving = false;
    if (!result.ok) {
      store.setState({ saveError: `Could not save progress (${result.error}).` });
      report('failed');
      return; // Retain the lock and the live balance for an explicit retry.
    }
    store.setState({ dirty: false, saveError: null });
    report('secondary');
    release();
    release = undefined;
  }

  // Notifications are hints only. Check the live browser queue and the same
  // grant again after awaiting, even for a delayed message from a previous turn.
  async function checkQueue() {
    const grant = release;
    if (!grant || state().isSecondaryTab) return;
    const { pending } = await navigator.locks.query();
    if (grant === release && !state().isSecondaryTab && pending?.some((l) => l.name === lockName)) {
      void handoff();
    }
  }
  try {
    channel = new BroadcastChannel(wakeKey);
    channel.onmessage = checkQueue;
  } catch {
    // Storage events work without BroadcastChannel.
  }
  function storage(event: StorageEvent) {
    if (event.key === wakeKey) void checkQueue();
  }
  // A cached document can outlive its visible page. Do not leave a claim
  // queued or a writable store suspended in the back/forward cache.
  function pageHide(event: PageTransitionEvent) {
    if (!event.persisted) return;
    if (request) {
      cancel();
      report('secondary');
    }
    if (release) void handoff();
  }
  window.addEventListener('pagehide', pageHide);
  window.addEventListener('storage', storage);
  window.addEventListener('focus', checkQueue);

  function claimLeadership() {
    if (disposed) return;
    if (release) {
      if (state().isSecondaryTab) void handoff();
      return;
    }
    if (!navigator.locks) {
      report('unavailable');
      return;
    }
    if (request) return;
    const claim = new AbortController();
    request = claim;
    void navigator.locks
      .request(lockName, { signal: claim.signal }, async () => {
        if (disposed || request !== claim) return;
        request = undefined;
        if (!state().hydrateGame()) {
          report('unreadable');
          return;
        }
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        state().setSecondaryTab(false);
        onAcquired();
        // A third claimant may have signalled while the last owner was saving.
        void checkQueue();
        await held;
      })
      .catch(() => {
        if (request === claim) {
          request = undefined;
          report('unavailable');
        }
      });
    // Queue the request before waking the holder. A closed page automatically
    // loses its Web Lock. A frozen one must resume or close, never steal it.
    void navigator.locks
      .query()
      .then(() => {
        if (claim !== request) return;
        report('waiting');
        channel?.postMessage('request');
        try {
          localStorage.setItem(wakeKey, Math.random().toString(36));
        } catch {
          // BroadcastChannel still works when quota is exhausted.
        }
      })
      .catch(() => {
        if (claim === request) {
          cancel();
          report('unavailable');
        }
      });
  }

  function cancel() {
    request?.abort();
    request = undefined;
  }
  return {
    claimLeadership,
    cleanup() {
      disposed = true;
      cancel();
      channel?.close();
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', checkQueue);
      if (release) void handoff();
    },
  };
}

export type ActiveTabController = ReturnType<typeof createActiveTabController>;
