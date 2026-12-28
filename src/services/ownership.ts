import type { useGameStore } from '../stores/gameStore';
import { watchLegacyOwnership } from './legacyOwnership';
import { createSaveVisibility } from './saveVisibility';
import { writeGameSave } from './persistence';

const lockName = 'deeper:game';
const wakeKey = 'deeper:handoff';
export const HANDOFF_SYNC_GRACE_MS = 5_000;
type Recovery = 'legacy' | 'legacySaved' | 'conflict';
export type TabStatus =
  | Recovery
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

  const visibility = createSaveVisibility();
  let recovery: Recovery | undefined;
  const legacy = watchLegacyOwnership(
    () => {
      if (release) pauseForLegacy(recovery ?? 'conflict');
    },
    () => {
      if (!release) return;
      if (!recovery) pauseForLegacy('conflict');
      else if (recovery === 'legacy') {
        recovery = 'legacySaved';
        report(recovery);
      }
    },
  );

  function pauseForLegacy(reason: Recovery) {
    recovery = reason;
    state().setSecondaryTab(true);
    legacy.pause();
    if (state().isSyncing) {
      // Unlike a queued updated tab, a legacy tab can already be writing.
      // Retire the outstanding request before it can replace that branch.
      void handoff();
      state().cancelSyncForHandoff();
    } else report(reason);
  }

  function relinquish() {
    recovery = undefined;
    release?.();
    release = undefined;
  }

  function activate() {
    if (!state().hydrateGame()) {
      report('unreadable');
      relinquish();
      return;
    }
    state().setSecondaryTab(false);
    onAcquired();
    // Another claimant may have signalled while the last owner was saving.
    void checkQueue();
  }

  function confirmRecovery() {
    if (!recovery || saving) return;
    try {
      if (!legacy.confirm()) {
        pauseForLegacy(recovery);
        return;
      }
    } catch {
      store.setState({ saveError: 'Cannot access local storage. Enable it before continuing.' });
      return;
    }
    // On a legacy reclaim the older tab may already have read stale data.
    // Only replace that branch after the user explicitly chooses this one.
    if (recovery === 'conflict') {
      if (!persist()) return;
      recovery = undefined;
      state().setSecondaryTab(false);
      state().reconcileOfflineProgress();
      void checkQueue();
      return;
    }
    recovery = undefined;
    activate();
  }

  function persist() {
    const result = writeGameSave(state());
    if (!result.ok) {
      store.setState({ saveError: `Could not save progress (${result.error}).` });
      report('failed');
      return false;
    }
    store.setState({ dirty: false, saveError: null });
    return true;
  }

  // Only the holder can run this final write. Pause all inputs and timers first.
  // A submission already sent may still commit or leave a durable retry ID.
  async function handoff() {
    if (!release || saving) return;
    saving = true;
    report('saving');
    state().setSecondaryTab(true);
    if (state().isSyncing) {
      await new Promise<void>((resolve) => {
        // The deadline only cancels external waits. The sync's finally block
        // must retire the operation before we can write or release the lock.
        const timer = setTimeout(() => state().cancelSyncForHandoff(), HANDOFF_SYNC_GRACE_MS);
        const unsubscribe = store.subscribe((current) => {
          if (!current.isSyncing) {
            clearTimeout(timer);
            unsubscribe();
            resolve();
          }
        });
      });
    }
    if (recovery) {
      saving = false;
      if (disposed) relinquish();
      else report(recovery);
      return;
    }
    // Keep the simulation cursor alongside the balance. Hydration reconciles
    // the remaining interval, including time spent waiting for sync.
    if (!persist()) {
      saving = false;
      return;
    }
    const finish = () => {
      saving = false;
      // An older client can still claim while the receipt is being published.
      if (disposed) visibility.cleanup();
      if (recovery && !disposed) {
        visibility.cleanup();
        report(recovery);
        return;
      }
      report('secondary');
      relinquish();
    };
    if (disposed) {
      finish();
      return;
    }
    void visibility.publish(finish).catch(() => {
      saving = false;
      store.setState({
        saveError: 'Cannot confirm the save in another tab. Check local storage.',
      });
      report('failed');
    });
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
    if (release && !recovery) void handoff();
  }
  window.addEventListener('pagehide', pageHide);
  window.addEventListener('storage', storage);
  window.addEventListener('focus', checkQueue);

  function claimLeadership() {
    if (disposed) return;
    if (release) {
      if (recovery) confirmRecovery();
      else if (state().isSecondaryTab) void handoff();
      return;
    }
    if (!navigator.locks) {
      report('unavailable');
      return;
    }
    if (request) return;
    const claim = new AbortController();
    let granted = false;
    request = claim;
    void navigator.locks
      .request(lockName, { signal: claim.signal }, async () => {
        if (disposed || request !== claim) return;
        granted = true;
        let found;
        try {
          await visibility.observe(claim.signal);
          if (disposed || request !== claim) return;
          found = legacy.present();
        } catch (error) {
          if (request !== claim) return;
          request = undefined;
          store.setState({
            saveError: `Cannot verify the latest save (${String(error)}). Check storage and retry.`,
          });
          report('unreadable');
          return;
        }
        request = undefined;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        if (found) pauseForLegacy('legacy');
        else activate();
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
        if (granted || claim !== request) return;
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
      visibility.cleanup();
      legacy.cleanup();
      channel?.close();
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', checkQueue);
      if (recovery && !saving) relinquish();
      else if (release) void handoff();
    },
  };
}

export type ActiveTabController = ReturnType<typeof createActiveTabController>;
