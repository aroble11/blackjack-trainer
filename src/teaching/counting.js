/**
 * counting.js — card-counting math for the odds tracker (Phase 4).
 *
 * Pure functions over the cards the player has actually SEEN. The engine keeps
 * that list in `shoe.seenCards`, appending each card the moment it becomes
 * visible and clearing it on a reshuffle (see game.js / shoe.js). The dealer's
 * hole card is therefore counted only when it is turned over, never when dealt —
 * exactly what a real counter at the table can see.
 *
 * Two systems are implemented: Hi-Lo (2–6 → +1, 7–9 → 0, 10/J/Q/K/A → −1) and
 * Kevin's count (see kevinTag). The startup capability guard warns and this
 * module falls back to Hi-Lo if the config selects anything else.
 */

import { cardValue, isAce } from '../engine/cards.js';
import { cardsRemaining } from '../engine/shoe.js';

/** Hi-Lo tag for a single card. */
export function hiLoTag(card) {
  if (isAce(card)) return -1;
  const v = cardValue(card); // 2..10, with J/Q/K = 10
  if (v <= 6) return 1; // 2–6
  if (v <= 9) return 0; // 7–9
  return -1; // 10/J/Q/K
}

/**
 * Kevin's count tag (KEVIN-STRATEGY-HANDOFF.md): 9/10/J/Q/K → +1, 6–8 → 0,
 * A–5 → −1. The Ace is a LOW card here and the sign is the reverse of Hi-Lo:
 * high cards SEEN push the count up, so a negative count is good for the player.
 */
export function kevinTag(card) {
  if (isAce(card)) return -1;
  const v = cardValue(card);
  if (v <= 5) return -1; // 2–5
  if (v <= 8) return 0; // 6–8
  return 1; // 9/10/J/Q/K
}

const TAGGERS = { 'hi-lo': hiLoTag, kevin: kevinTag };

/** The selectable systems: readout label + the one-line tag reminder. */
export const COUNT_SYSTEMS = {
  'hi-lo': { label: 'Hi-Lo', tags: 'Hi-Lo: 2–6 count +1, 7–9 count 0, tens and aces −1.' },
  kevin: { label: "Kevin's count", tags: "Kevin's count: 9s, tens and faces count +1, 6–8 count 0, aces and 2–5 count −1." },
};

/** Whether a configured counting system is implemented (others fall back to Hi-Lo). */
export function isSupportedSystem(system) {
  return Object.hasOwn(TAGGERS, system);
}

/** Running count: the sum of tags over the seen cards. */
export function runningCount(cards, system = 'hi-lo') {
  const tag = isSupportedSystem(system) ? TAGGERS[system] : hiLoTag;
  let rc = 0;
  for (const c of cards) rc += tag(c);
  return rc;
}

/**
 * True count: the running count per deck still to come. `decksRemaining` is the
 * physical cards left in the shoe ÷ 52 (the hole card has already been dealt, so
 * it is not "remaining"). Guarded so a — practically impossible — empty shoe
 * reads 0 rather than ±Infinity.
 */
export function trueCount(running, decksRemaining) {
  if (decksRemaining <= 0) return 0;
  return running / decksRemaining;
}

/**
 * The full readout derived from a shoe: running count, decks remaining, and true
 * count. Only meaningful for a depleting shoe (shoe.continuousShuffle false).
 */
export function countFromShoe(shoe, system = 'hi-lo') {
  const seen = shoe.seenCards ?? [];
  const running = runningCount(seen, system);
  const decksRemaining = cardsRemaining(shoe) / 52;
  return { running, decksRemaining, trueCount: trueCount(running, decksRemaining) };
}
