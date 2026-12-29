import { hasCommitHistory } from './services/commitLedger';
import {
  parseAndValidateSaveV2,
  SAVE_STORAGE_KEY,
  LEGACY_SAVE_STORAGE_KEY_V1,
} from './services/persistence';
import { fetchWorldFromServer } from './services/sync';

export function hasSaveSignal(storage: Pick<Storage, 'getItem'>) {
  return [SAVE_STORAGE_KEY, LEGACY_SAVE_STORAGE_KEY_V1, 'deeper:active_tab', 'deeper:commit'].some(
    (key) => storage.getItem(key) !== null,
  );
}

// Even invalid bytes belong to the existing recovery pipeline.
export async function returning() {
  const existing = hasSaveSignal(localStorage);
  // Check the ledger even for an existing save. A blocked open must not
  // move us into unbounded ownership acquisition. Unknown status rejects.
  const committed = await hasCommitHistory();
  if (signedOut() && !localStorage.getItem('deeper:active_tab')) return false;
  return existing || committed || hasSaveSignal(localStorage);
}

export function signedOutMarker() {
  const bytes = localStorage.getItem(SAVE_STORAGE_KEY);
  if (!bytes) return;
  const saved = parseAndValidateSaveV2(bytes);
  if (saved.status === 'ok' && saved.signedOut && saved.revision) {
    return { revision: saved.revision, pending: !!saved.signOutPending };
  }
}

export function signedOut() {
  return !!signedOutMarker();
}

type World = Awaited<ReturnType<typeof fetchWorldFromServer>>;
let pending: Promise<World> | undefined;
let initial: World | undefined;
let expires = 0;

export function launchDepth() {
  return initial;
}
export function worldRequest(launch = false) {
  if (pending) return pending;
  if (initial && performance.now() < expires) return Promise.resolve(initial);
  if (!launch) return fetchWorldFromServer();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  pending = fetchWorldFromServer((url, init) => fetch(url, { ...init, signal: controller.signal }))
    .then((world) => {
      if (launch) {
        initial = world;
        expires = performance.now() + 4500;
      }
      return world;
    })
    .finally(() => {
      clearTimeout(timer);
      pending = undefined;
    });
  return pending;
}
