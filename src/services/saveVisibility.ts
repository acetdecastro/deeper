import { createInitialPlayerState } from '../game/engine/simulation';
import type { PlayerProgressState } from '../game/types';
import { openCommitLedger, type Revision } from './commitLedger';
import {
  isForeignSave,
  parseAndValidateSaveV2,
  loadGameSave,
  SAVE_STORAGE_KEY,
  writeGameSave,
  type LoadSaveResult,
} from './persistence';

import { commitKey as key } from './generation';
type Ledger = Awaited<ReturnType<typeof openCommitLedger>>;

// A wakeup or a timer can prompt another read, never authorize a stale one.
function waitForSave(signal: AbortSignal, visible: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    function finish(error?: unknown) {
      clearTimeout(timeout);
      clearInterval(poll);
      window.removeEventListener('storage', changed);
      signal.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    }
    const cancel = () => finish();
    function check() {
      try {
        if (visible()) finish();
      } catch (e) {
        finish(e);
      }
    }
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === SAVE_STORAGE_KEY) check();
    }
    const poll = setInterval(check, 50);
    const timeout = setTimeout(
      () => finish(new Error('The latest save has not reached this tab. Retry.')),
      5000,
    );
    signal.addEventListener('abort', cancel);
    window.addEventListener('storage', changed);
  });
}

export function createSaveVisibility(onCommitFailure: () => void) {
  let ledger: Ledger | undefined;
  let sequence = 0;
  let latest: Promise<boolean> | undefined;

  function current(saved: LoadSaveResult, minimum: Revision | null, confirmedLegacy = false) {
    if (!minimum) return true;
    if (saved.status !== 'ok') return false;
    const r = saved.revision;
    if (!r) return confirmedLegacy && !saved.migratedFromV1;
    return (
      r.writer > minimum.writer || (r.writer === minimum.writer && r.sequence >= minimum.sequence)
    );
  }

  async function observe(signal: AbortSignal, legacyPresent: () => boolean) {
    // Older clients may still advertise a live receipt. Never infer freshness
    // from an empty inventory, even if the previous owner has already closed.
    const { held } = await navigator.locks.query();
    if (signal.aborted) return;
    const oldReceipt = Math.max(
      0,
      ...(held ?? [])
        .filter((lock) => lock.name?.startsWith(key + ':'))
        .map((lock) => Number(lock.name!.slice(key.length + 1)))
        .filter(Number.isSafeInteger),
    );
    const grant = await openCommitLedger();
    try {
      const visible = () => {
        if (oldReceipt && !(Number(localStorage.getItem(key)) >= oldReceipt)) return false;
        if (!grant.minimum || legacyPresent()) return true;
        const saved = loadGameSave();
        if (saved.status === 'storage_error') throw new Error(saved.reason);
        return current(saved, grant.minimum);
      };
      if (!signal.aborted && !visible()) await waitForSave(signal, visible);
      if (signal.aborted) return;
      ledger = grant;
      sequence = Math.max(oldReceipt, grant.minimum?.sequence ?? 0);
    } finally {
      if (ledger !== grant) grant.close();
    }
  }

  // Check the exact bytes used by hydration, including after a legacy prompt.
  function load(storage?: Storage | null, confirmedLegacy = false): LoadSaveResult {
    const saved = loadGameSave(storage);
    if (
      ledger &&
      saved.status !== 'storage_error' &&
      !current(saved, ledger.minimum, confirmedLegacy)
    ) {
      return { status: 'storage_error', reason: 'The latest save is not visible yet' };
    }
    return saved;
  }

  function write(
    state: PlayerProgressState,
    storage?: Storage | null,
    signedOut?: 'complete' | 'pending',
  ) {
    if (!ledger) return writeGameSave(state, storage);
    const revision = { writer: ledger.writer, sequence: ++sequence };
    const result = writeGameSave(state, storage, revision, signedOut);
    if (result.ok) {
      const pending = ledger.advance(revision).then(
        () => true,
        () => false,
      );
      latest = pending;
      void pending.then((ok) => {
        if (!ok && latest === pending) onCommitFailure();
      });
    }
    return result;
  }

  async function publish() {
    if (!latest || !(await latest)) throw new Error('Cannot confirm the save revision');
    localStorage.setItem(key, String(sequence));
  }

  function verifyWrite() {
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!ledger || !raw || isForeignSave(raw)) throw new Error('Cannot verify local save');
    return raw;
  }

  async function publishMarker(phase: 'pending' | 'complete') {
    if (!ledger || !write(createInitialPlayerState(Date.now()), undefined, phase).ok)
      throw new Error('Cannot write sign-out checkpoint');
    await publish();
    verifyWrite();
  }

  async function park(uid: string) {
    const raw = verifyWrite();
    const saved = parseAndValidateSaveV2(raw);
    if (
      saved.status !== 'ok' ||
      saved.state.playerUid !== uid ||
      (saved.state.unresolvedSubmission && saved.state.unresolvedSubmission.playerUid !== uid)
    ) {
      throw new Error('Cannot verify submission ownership');
    }
    await ledger!.miner(uid, raw);
    verifyWrite();
  }

  async function restore(uid: string, pending?: Revision): Promise<LoadSaveResult> {
    if (!ledger) throw new Error('No ownership grant');
    const { minimum } = ledger;
    const raw = await ledger.miner(uid);
    if (raw === undefined) {
      if (pending) throw new Error('Missing sign-out checkpoint');
      return { status: 'missing' };
    }
    const saved = parseAndValidateSaveV2(raw);
    if (
      saved.status !== 'ok' ||
      saved.state.playerUid !== uid ||
      (saved.state.unresolvedSubmission && saved.state.unresolvedSubmission.playerUid !== uid)
    ) {
      throw new Error('Cannot verify parked save');
    }
    // The outgoing owner parks its final revision and immediately writes
    // the pending marker under the same writer. An older snapshot for the
    // same UID is not evidence of ownership of this interrupted switch.
    // At a crash the ledger may still be committing the marker, in which
    // case it must point to that exact parked save.
    if (
      pending &&
      (saved.revision?.writer !== pending.writer ||
        saved.revision.sequence + 1 !== pending.sequence ||
        minimum?.writer !== pending.writer ||
        (minimum.sequence !== pending.sequence && minimum.sequence !== saved.revision.sequence))
    )
      throw new Error('Unrelated sign-out checkpoint');
    return saved;
  }

  function close() {
    ledger?.close();
    ledger = undefined;
    latest = undefined;
  }

  return { observe, load, write, publish, publishMarker, park, restore, verifyWrite, close };
}
