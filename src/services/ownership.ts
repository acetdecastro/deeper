import { createInitialPlayerState } from '../game/engine/simulation';
import type { Revision } from './commitLedger';
import type { LoadSaveResult } from './persistence';
import type { useGameStore } from '../stores/gameStore';
import { watchLegacyOwnership } from './legacyOwnership';

const lockName = 'deeper:game';
const wakeKey = 'deeper:handoff';
export const HANDOFF_SYNC_GRACE_MS = 5_000;
type Recovery = 'legacy' | 'legacySaved' | 'conflict';
export type TabStatus =
  | Recovery
  | 'authWaiting'
  | 'changed'
  | 'secondary'
  | 'unreadable'
  | 'waiting'
  | 'saving'
  | 'failed'
  | 'unavailable';

// Captured at the deliberate action, before inspection, popup or lock waits.
// Only a fresh provider result can resume a completed sign-out as a miner.
export type RestoreIntent = {
  revision: Revision;
  uid: string | null;
  action: 'guest' | 'popup' | 'resume' | 'resumeGuest';
} | { action: 'freshGuest' };

type Identity = { uid: string; isAnonymous: boolean } | null;

function authorized(saved: LoadSaveResult, intent: RestoreIntent, user: Identity) {
  if (
    intent.action === 'freshGuest' || saved.status !== 'ok' ||
    !saved.signedOut ||
    !saved.revision ||
    saved.revision.writer !== intent.revision.writer ||
    saved.revision.sequence !== intent.revision.sequence ||
    intent.uid !== (user?.uid ?? null)
  )
    return false;
  if (intent.action === 'guest') return !user;
  if (!user?.uid) return false;
  if (intent.action === 'popup') return !user.isAnonymous;
  if (!saved.signOutPending) return false;
  return intent.action === 'resumeGuest' ? user.isAnonymous : !user.isAnonymous;
}

export function createActiveTabController(
  store: typeof useGameStore,
  report: (status: TabStatus) => void,
  onAcquired: () => void,
  session?: {
    current: () => Identity;
    intent?: RestoreIntent;
    missing?: (uid: string) => void;
  },
) {
  const state = store.getState;
  state().setSecondaryTab(true);
  let channel: BroadcastChannel | undefined;
  let request: AbortController | undefined;
  let release: (() => void) | undefined;
  let disposed = false;
  let saving = false;
  let signedOut = false;
  let changed = false;
  let acquired = false;
  let entry = session?.intent;
  let restoring: Promise<unknown> | undefined;
  let linking = false;

  const visibility = state().saveVisibility;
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
    visibility.close();
    release?.();
    release = undefined;
  }

  function retire() {
    changed = true;
    cancel();
    state().retireIdentity();
    report('changed');
    relinquish();
  }

  // The grant and the exact V2 payload must both belong to this session.
  // In particular, a queued takeover is never permission to start a new miner.
  async function activate(confirmedLegacy = false) {
    const saved = visibility.load(undefined, confirmedLegacy);
    const intent = entry;
    if (intent?.action === 'freshGuest' && !acquired && session?.current()) return retire();
    if (saved.status !== 'ok' || !saved.signedOut) {
      // Another tab may have consumed the checkpoint while this tab waited.
      if (!acquired && session?.intent?.action === 'resumeGuest') return retire();
      return hydrate(saved, confirmedLegacy, false);
    }

    const current = () => session?.current() ?? null;
    if (acquired || !intent || intent.action === 'freshGuest' || !authorized(saved, intent, current())) return retire();
    const { uid } = intent;
    const pending = intent.action === 'resumeGuest' || intent.action === 'resume';
    const grant = release;
    try {
      // Never queue behind an identity transition while holding the game
      // lock. Keep both grants through the archive read and active write.
      restoring = navigator.locks.request('deeper:identity', { ifAvailable: true }, async (lock) => {
        const live = () => grant === release && !changed && !disposed;
        const valid = () => !legacy.present() && authorized(visibility.load(), intent, current());
        if (!live()) return;
        if (!lock || !valid()) return retire();
        const archive: LoadSaveResult = uid
          ? await visibility.restore(uid, pending ? intent.revision : undefined)
          : { status: 'missing' };
        if (!live()) return;
        if (!valid()) return retire();
        hydrate(archive, confirmedLegacy, true);
      });
      await restoring;
    } catch {
      if (grant === release && !changed && !disposed) {
        if (pending) {
          store.setState({
            saveError:
              'Use the original browser session and allow site storage, then retry. Don’t clear your site data.',
          });
        }
        report('unreadable');
        relinquish();
      }
    } finally {
      restoring = undefined;
    }
  }

  function hydrate(saved: LoadSaveResult, confirmedLegacy: boolean, resuming: boolean) {
    const user = session?.current();
    if (session && saved.status === 'ok') {
      const owner = saved.state.playerUid || saved.state.unresolvedSubmission?.playerUid;
      // A UID-less legacy/offline guest belongs to guest play. It is never
      // implicit consent to import that economy into an existing Google miner.
      const pending = saved.state.unresolvedSubmission;
      if (owner && owner !== user?.uid) session.missing?.(owner);
      if (
        (owner && owner !== user?.uid) ||
        (pending?.playerUid && pending.playerUid !== owner) ||
        (!owner && user && !user.isAnonymous)
      )
        return retire();
      if (owner && pending && !pending.playerUid) pending.playerUid = owner;
    }
    if (user && saved.status === 'missing') {
      saved = {
        status: 'ok',
        migratedFromV1: false,
        state: {
          ...createInitialPlayerState(Date.now()),
          playerUid: user.uid,
        },
      };
    }
    if (!state().hydrateGame(Date.now(), undefined, confirmedLegacy, saved)) {
      report('unreadable');
      relinquish();
      return;
    }
    if (resuming && state().saveError) {
      // No input or submission until the active slot replaced the signed-out
      // marker. The archive and its simulation cursor remain authoritative.
      report('unreadable');
      relinquish();
      return;
    }
    // Keep the legacy marker until a revision-bearing save exists. If the
    // migration failed, another grant must still offer explicit recovery.
    if (confirmedLegacy && state().saveError && !state().corruptedSaveDetected) {
      report('failed');
      return;
    }
    if (confirmedLegacy && !confirmLegacy(true)) return;
    recovery = undefined;
    state().setSecondaryTab(false);
    acquired = true;
    onAcquired();
    // Another claimant may have signalled while the last owner was saving.
    void checkQueue();
  }

  function confirmLegacy(clear: boolean) {
    try {
      if (legacy.confirm(clear)) return true;
      if (recovery) pauseForLegacy(recovery);
    } catch {
      store.setState({ saveError: 'Cannot access local storage. Enable it before continuing.' });
    }
    return false;
  }

  function confirmRecovery() {
    if (!recovery || saving || !confirmLegacy(false)) return;
    // On a legacy reclaim the older tab may already have read stale data.
    // Only replace that branch after the user explicitly chooses this one.
    if (recovery === 'conflict') {
      if (!persist() || !confirmLegacy(true)) return;
      recovery = undefined;
      if (changed) {
        void handoff();
        return;
      }
      state().setSecondaryTab(false);
      state().reconcileOfflineProgress();
      void checkQueue();
      return;
    }
    if (changed) return retire();
    void activate(true);
  }

  function persist() {
    if (state().identityRetired) return false;
    const result = visibility.write(state());
    if (!result.ok) {
      store.setState({ saveError: `Could not save progress (${result.error}).` });
      report('failed');
      return false;
    }
    store.setState({ dirty: false, saveError: null });
    return true;
  }

  async function drainSync() {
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

  function canChange() {
    return (
      !!release &&
      !disposed &&
      !saving &&
      !recovery &&
      !changed &&
      !linking &&
      !state().isSecondaryTab &&
      !legacy.present()
    );
  }

  async function link<T>(popup: () => Promise<T>) {
    if (!canChange()) throw new Error('Cannot link in this tab');
    linking = true;
    try {
      return await popup();
    } finally {
      linking = false;
      void checkQueue();
    }
  }

  // Once Firebase has signed out, even a failed final publication must
  // never re-publish the miner. Retry only the empty completion revision.
  async function finishSignOut() {
    try {
      await visibility.publishMarker('complete');
      retire();
      return true;
    } catch {
      store.setState({ saveError: 'Cannot confirm sign-out. Check local storage and retry.' });
      report('failed');
      return false;
    }
  }

  // A failed checkpoint retains the owner and its in-memory state.
  // Hold the game lock from the checkpoint through the signed-out revision.
  async function disconnect(uid: string, leave: () => Promise<void>) {
    if (!canChange() || state().playerUid !== uid) return false;
    saving = true;
    state().setSecondaryTab(true);
    report('saving');
    try {
      if (state().isSyncing) await drainSync();
      if (recovery || !persist()) throw new Error();
      await visibility.publish();
      await visibility.park(uid);
      if (recovery || legacy.present() || session?.current()?.uid !== uid) throw new Error();
      await visibility.publishMarker('pending');
      if (recovery || legacy.present() || session?.current()?.uid !== uid) throw new Error();
      await leave();
      signedOut = true;
      state().retireIdentity();
      return await finishSignOut();
    } catch {
      if (recovery) report(recovery);
      else if (changed) {
        saving = false;
        await handoff();
      } else {
        // The prior checkpoint remains recoverable even if a blank revision
        // landed before a publish or Firebase failure. Restore it under lock.
        if (!disposed && persist()) {
          state().setSecondaryTab(false);
          state().reconcileOfflineProgress();
          void checkQueue();
        }
      }
      return false;
    } finally {
      saving = false;
      if (disposed && release) relinquish();
    }
  }

  // Cross-tab Firebase propagation is never an ownership grant.
  function sessionChanged() {
    changed = true;
    if (!release || restoring) retire();
    else if (!recovery && !saving) void handoff();
  }

  // Only the holder can run this final write. Pause all inputs and timers first.
  // A submission already sent may still commit or leave a durable retry ID.
  async function handoff() {
    if (!release || saving) return;
    if (restoring) return relinquish();
    if (signedOut) {
      saving = true;
      await finishSignOut();
      saving = false;
      if (disposed) relinquish();
      return;
    }
    saving = true;
    report('saving');
    state().setSecondaryTab(true);
    if (state().isSyncing) await drainSync();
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
    try {
      // Even cleanup must finish the commit before returning the Web Lock.
      await visibility.publish();
    } catch {
      saving = false;
      store.setState({
        saveError: 'Cannot confirm the save in another tab. Check local storage.',
      });
      report('failed');
      return;
    }
    saving = false;
    if (recovery && !disposed) {
      report(recovery);
      return;
    }
    if (changed) return retire();
    report('secondary');
    relinquish();
  }

  // Notifications are hints only. Check the live browser queue and the same
  // grant again after awaiting, even for a delayed message from a previous turn.
  async function checkQueue() {
    const grant = release;
    if (!grant || linking || state().isSecondaryTab) return;
    const { pending } = await navigator.locks.query();
    if (
      grant === release &&
      !linking &&
      !state().isSecondaryTab &&
      pending?.some((l) => l.name === lockName)
    ) {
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
    if (disposed || (changed && !release)) return;
    if (release) {
      if (signedOut) void handoff();
      else if (recovery) confirmRecovery();
      else if (state().isSecondaryTab) void handoff();
      return;
    }
    if (!navigator.locks) {
      report('unavailable');
      return;
    }
    if (request) return;
    // App waits for authStateReady before the first claim. Bind once, before
    // queueing. A later identity change or retry cannot select a new archive.
    if (entry?.action === 'resumeGuest' && entry.uid === null) {
      const user = session?.current();
      entry = user ? { ...entry, uid: user.uid } : { ...entry, action: 'guest' };
    }
    const claim = new AbortController();
    let granted = false;
    request = claim;
    void navigator.locks
      .request(lockName, { signal: claim.signal }, async () => {
        if (disposed || request !== claim) return;
        granted = true;
        let found;
        try {
          await visibility.observe(claim.signal, legacy.present);
          if (disposed || request !== claim) return;
          found = legacy.present();
        } catch (error) {
          if (request !== claim) return;
          visibility.close();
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
    restoration: () => restoring,
    canChange,
    // An open confirmation must not survive a handoff and reacquisition.
    captureGrant() {
      const grant = release;
      return () => grant === release && canChange();
    },
    link,
    disconnect,
    sessionChanged,
    cleanup() {
      disposed = true;
      cancel();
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
