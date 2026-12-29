// A committed revision survives its writer. Reserve a new writer number on
// every grant so even an interrupted write cannot reuse a later save's ID.
export interface Revision {
  writer: number;
  sequence: number;
}

interface RecordState {
  writer: number;
  minimum: Revision | null;
}

import { ledgerName as name } from './generation';
const key = 'latest';

export function isRevision(value: unknown): value is Revision {
  const r = value as Revision | null;
  return (
    !!r &&
    Number.isSafeInteger(r.writer) &&
    r.writer > 0 &&
    Number.isSafeInteger(r.sequence) &&
    r.sequence > 0
  );
}

function update(db: IDBDatabase, commit?: Revision): Promise<RecordState> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const store = tx.objectStore(name);
    const read = store.get(key);
    let next: RecordState;
    read.onsuccess = () => {
      const record: RecordState =
        read.result === undefined ? { writer: 0, minimum: null } : read.result;
      if (
        !record ||
        !Number.isSafeInteger(record.writer) ||
        record.writer < 0 ||
        (record.minimum !== null &&
          (!isRevision(record.minimum) || record.minimum.writer > record.writer))
      ) {
        tx.abort();
        return;
      }
      if (commit) {
        if (
          !isRevision(commit) ||
          record.writer !== commit.writer ||
          (record.minimum?.writer === commit.writer && record.minimum.sequence >= commit.sequence)
        ) {
          tx.abort();
          return;
        }
        next = { writer: record.writer, minimum: commit };
      } else {
        if (record.writer === Number.MAX_SAFE_INTEGER) {
          tx.abort();
          return;
        }
        next = { writer: record.writer + 1, minimum: record.minimum };
      }
      store.put(next, key);
    };
    // A successful put alone doesn't mean that the transaction committed.
    tx.oncomplete = () => resolve(next);
    tx.onabort = () => reject(tx.error ?? new Error('Save revision transaction aborted'));
  });
}

async function connect(blocked?: () => void) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    if (blocked) request.onblocked = blocked;
    request.onupgradeneeded = () => request.result.createObjectStore(name);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  db.onversionchange = () => db.close();
  return db;
}

// Advisory only. Do not allocate a writer or advance a revision on launch.
export function hasCommitHistory() {
  return new Promise<boolean>((resolve, reject) => {
    let retired = false;
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    const fail = () => {
      if (retired) return;
      retired = true;
      clearTimeout(timer);
      reject(new Error('Unable to inspect saved progress'));
      // close() alone waits for active transactions, including a stalled read.
      try {
        tx?.abort();
      } catch {
        // The browser may already have aborted or completed it.
      }
      db?.close();
    };
    const timer = setTimeout(fail, 5000);
    connect(fail)
      .then((connection) => {
        // An open request cannot be cancelled. Never read from a late grant.
        if (retired) return connection.close();
        db = connection;
        tx = db.transaction(name);
        const read = tx.objectStore(name).get(key);
        tx.onabort = fail;
        tx.oncomplete = () => {
          if (retired) return;
          retired = true;
          clearTimeout(timer);
          resolve(read.result !== undefined);
          connection.close();
        };
      })
      .catch(fail);
  });
}

// Park the exact V2 bytes outside the active slot before publishing an empty
// signed-out save. The existing store and version also work with older clients
// which only address "latest". Never read a parked copy over an active save.
function miner(db: IDBDatabase, uid: string, bytes?: string) {
  return new Promise<string | undefined>((resolve, reject) => {
    const tx = db.transaction(name, bytes === undefined ? 'readonly' : 'readwrite');
    const store = tx.objectStore(name);
    const slot = 'miner:' + uid;
    if (bytes !== undefined) store.put(bytes, slot);
    const read = store.get(slot);
    tx.oncomplete = () => {
      if (bytes !== undefined && read.result !== bytes)
        reject(new Error('Save verification failed'));
      else resolve(read.result);
    };
    tx.onabort = () => reject(new Error('Cannot access this miner’s save'));
  });
}

export async function openCommitLedger() {
  const db = await connect();
  try {
    const { writer, minimum } = await update(db);
    return {
      writer,
      minimum,
      miner: (uid: string, bytes?: string) => miner(db, uid, bytes),
      advance: (revision: Revision) => update(db, revision),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
