import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { restoredBankroll } from '../src/persistence/persist.js';

/** Just enough IndexedDB to drop the connection or fill up the storage. */
function fakeIndexedDB() {
  const fake = { data: new Map(), opened: [], full: false };
  const later = (fn) => queueMicrotask(fn);
  fake.open = () => {
    const db = {
      closed: false,
      close() { db.closed = true; },
      transaction() {
        if (db.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
        const t = { error: null };
        let write = () => {};
        t.objectStore = () => ({
          get: (key) => ({ result: fake.data.get(key) }),
          put: (value, key) => { write = () => fake.data.set(key, value); return {}; },
        });
        later(() => {
          if (fake.full) { t.error = new DOMException('Full', 'QuotaExceededError'); t.onabort?.(); return; }
          write();
          t.oncomplete?.();
        });
        return t;
      },
    };
    fake.opened.push(db);
    const req = { result: db };
    later(() => req.onsuccess?.());
    return req;
  };
  return fake;
}

describe('saving to IndexedDB', () => {
  let idb, store;
  beforeEach(async () => {
    vi.resetModules();
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
    store = await import('../src/persistence/store.js');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reconnects and saves when the browser has dropped the connection', async () => {
    expect(await store.idbSet('state', 1)).toBe(true);
    idb.opened[0].closed = true;
    expect(await Promise.all([store.idbSet('state', 2), store.idbSet('state', 3)])).toEqual([true, true]);
    expect(await store.idbGet('state')).toBe(3);
    expect(idb.opened).toHaveLength(2); // one new connection, shared
  });

  it('finishes and reports failure when the storage is full, then recovers', async () => {
    idb.full = true;
    expect(await store.idbSet('state', 1)).toBe(false);
    idb.full = false;
    expect(await store.idbSet('state', 2)).toBe(true);
  });

  it('reports failure where IndexedDB is unavailable, and never throws', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await store.idbSet('state', 1)).toBe(false);
    expect(await store.idbGet('state')).toBeUndefined();
  });
});

describe('the bankroll after a restart', () => {
  it('carries on, unless a new starting amount was still waiting to apply', () => {
    expect(restoredBankroll({ bankrollCents: 12345, startingAmount: 500 }, 500)).toBe(12345);
    expect(restoredBankroll({ bankrollCents: 12345, startingAmount: 500 }, 1000)).toBeNull();
    expect(restoredBankroll({ bankrollCents: 12345 }, 1000)).toBe(12345); // saved by an older version
  });

  it('starts fresh when nothing valid was saved', () => {
    for (const saved of [null, undefined, {}, { bankrollCents: -5 }, { bankrollCents: 1.5 }, { bankrollCents: '500' }]) {
      expect(restoredBankroll(saved, 500)).toBeNull();
    }
    expect(restoredBankroll({ bankrollCents: 0, startingAmount: 500 }, 500)).toBe(0); // broke is a real bankroll
  });
});
