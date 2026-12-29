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
