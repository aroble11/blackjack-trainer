/**
 * persist.js — what survives across sessions: the bankroll and settings.
 * A thin, app-specific layer over the IndexedDB key/value store.
 */
import { idbGet, idbSet } from './store.js';

const KEY = 'state';

/** @returns {Promise<{bankrollCents:number, settings:object}|null>} */
export async function loadPersisted() {
  return (await idbGet(KEY)) ?? null;
}

/** @returns {Promise<boolean>} whether the state was really stored */
export function savePersisted(state) {
  return idbSet(KEY, state);
}

/**
 * The saved bankroll to carry on with, or null to begin a new one: nothing valid
 * was saved, or the starting amount in Settings was changed and the app closed
 * before the new bankroll could begin. `startingAmount` in the saved state is
 * the one its bankroll began from (older saves don't have it).
 */
export function restoredBankroll(persisted, startingAmount) {
  const cents = persisted?.bankrollCents;
  if (!Number.isSafeInteger(cents) || cents < 0) return null;
  return (persisted.startingAmount ?? startingAmount) === startingAmount ? cents : null;
}
