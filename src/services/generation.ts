// Bind a document exactly once, before storage inspection. Generation one
// retains the shipped keys. Old documents cannot overwrite new saves.
export let generation = 1;
export let SAVE_STORAGE_KEY = 'deeper:save:v2';
export let LEGACY_SAVE_STORAGE_KEY_V1 = 'deeper:save:v1';
export let CORRUPTED_SAVE_BACKUP_KEY = 'deeper:save:v2:corrupted_backup';
export let ledgerName = 'deeper:commits';
export let commitKey = 'deeper:commit';
export let tutorialKey = 'deeper:ui:tutorial:v1';
export const floorKey = 'deeper:highest-round';
let bound = false;

export function roundKey(key: string, value = generation) {
  return value === 1 ? key : key + ':round:' + value;
}

// A committed IDB floor survives interruption before the local mirror.
// No save is copied or deleted. Both stores must agree before mounting.
async function advance(value: number) {
  const open = indexedDB.open('deeper:rounds', 1);
  let expired = false;
  const deadline = AbortSignal.timeout(5000);
  await new Promise<void>((resolve, reject) => {
    const fail = () => {
      expired = true;
      reject(new Error('Round history unavailable'));
    };
    deadline.onabort = fail;
    open.onupgradeneeded = () => open.result.createObjectStore('round');
    open.onerror = open.onblocked = fail;
    open.onsuccess = () => {
      const db = open.result;
      if (expired || !db.objectStoreNames.contains('round')) {
        db.close();
        return fail();
      }
      const tx = db.transaction('round', 'readwrite');
      const store = tx.objectStore('round');
      const read = store.get('highest');
      read.onsuccess = () => {
        const prior = read.result === undefined ? 1 : read.result;
        if (expired || !Number.isInteger(prior) || prior < 1 || value < prior) return tx.abort();
        store.put(value, 'highest');
      };
      tx.oncomplete = () => {
        deadline.onabort = null;
        resolve();
      };
      tx.onabort = () => reject(new Error('Unverified round'));
      db.close();
    };
  });
}

export async function bindGeneration(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647)
    throw new Error('Invalid world generation');
  await navigator.locks.request(floorKey, { signal: AbortSignal.timeout(10000) }, async () => {
    const prior = localStorage.getItem(floorKey) ?? '1';
    if (!/^[1-9]\d*$/.test(prior) || Number(prior) > value || (bound && value !== generation))
      throw new Error('Stale world');
    await advance(value);
    localStorage.setItem(floorKey, String(value));
    generation = value;
    bound = true;
    SAVE_STORAGE_KEY = roundKey('deeper:save:v2');
    LEGACY_SAVE_STORAGE_KEY_V1 = roundKey('deeper:save:v1');
    CORRUPTED_SAVE_BACKUP_KEY = roundKey('deeper:save:v2:corrupted_backup');
    ledgerName = roundKey('deeper:commits');
    commitKey = roundKey('deeper:commit');
    tutorialKey = roundKey('deeper:ui:tutorial:v1');
  });
}
