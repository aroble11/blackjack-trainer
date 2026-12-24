/**
 * store.js — a tiny promise-based IndexedDB key/value store (no dependencies).
 *
 * One database, one object store ('kv'). Every call degrades gracefully if
 * IndexedDB is unavailable (private mode, old browser), so the game still runs —
 * just without persistence: a read gives undefined, and a write gives false so
 * the app can say that nothing was saved.
 *
 * Browsers can drop an open connection (iOS does it to apps left in the
 * background), so a failed call reconnects and tries once more.
 */
const DB_NAME = 'blackjack-trainer';
const STORE = 'kv';
let connection = null; // a promise for the open database

function openDB() {
  if (connection) return connection;
  const opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  connection = opening;
  return opening;
}

function run(mode, fn, retry = true) {
  const used = openDB();
  return used.then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(req && req.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error); // full storage aborts without an error event
      })
  ).catch((error) => {
    if (!retry || error?.name === 'QuotaExceededError') throw error;
    if (connection === used) {
      connection = null;
      used.then((db) => db.close()).catch(() => {});
    }
    return run(mode, fn, false);
  });
}

export function idbGet(key) {
  return run('readonly', (s) => s.get(key)).catch(() => undefined);
}

/** @returns {Promise<boolean>} whether the value was stored */
export function idbSet(key, value) {
  return run('readwrite', (s) => s.put(value, key)).then(() => true, () => false);
}
