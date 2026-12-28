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

const name = 'deeper:commits';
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

async function connect() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(name);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  db.onversionchange = () => db.close();
  return db;
}

// Advisory only. Do not allocate a writer or advance a revision on launch.
export async function hasCommitHistory() {
  const db = await connect();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(name);
      const read = tx.objectStore(name).get(key);
      tx.oncomplete = () => resolve(read.result !== undefined);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function openCommitLedger() {
  const db = await connect();
  try {
    const { writer, minimum } = await update(db);
    return {
      writer,
      minimum,
      advance: (revision: Revision) => update(db, revision),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
