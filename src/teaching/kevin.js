/**
 * kevin.js — Kevin's playing rules (see KEVIN-STRATEGY-HANDOFF.md).
 *
 * This is a user's own strategy, NOT an optimal one, and it never replaces the
 * computed advisor: it only decides hard totals of 12–16 and otherwise either
 * agrees with the obvious play (stand on 17+, hit 11 or less) or defers to the
 * computed basic strategy (soft hands, doubles, splits, surrender).
 *
 * The plays depend on Kevin's own running count (counting.js `kevinTag`), which
 * has the opposite sign to Hi-Lo: high cards SEEN push it up, so a very
 * negative count means the high cards are still in the shoe ("hot").
 *
 * Pure functions; the tunable numbers come from the config.
 */

import { handValue } from '../engine/hand.js';
import { cardValue, isAce } from '../engine/cards.js';
import { KEVIN_STRATEGY } from '../../config/user-strategies.config.js';

export const KEVIN_ID = 'kevin';
export const KEVIN_LABEL = "Kevin's strategy";

/** 'hot' (good for the player), 'cold' (bad) or 'normal', from the raw running count. */
export function deckState(running, cutoff = KEVIN_STRATEGY.countCutoff) {
  if (running <= -cutoff) return 'hot';
  if (running >= cutoff) return 'cold';
  return 'normal';
}

const DEFERS_TO_BASIC = new Set(['double', 'split', 'surrender']);

/**
 * Kevin's play for a hand.
 * @param basicAction  the computed basic-strategy action for the same hand
 *                     (already gated on what is legal)
 * @param running      Kevin's running count (0 when unknown, e.g. in a drill)
 * @returns {{ action: string, rule: string }} `rule` names which of Kevin's
 *   rules decided it; 'basic' means his notes don't cover the hand and the
 *   computed basic strategy is used.
 */
export function kevinAction(cards, upcard, basicAction, running = 0, cutoff = KEVIN_STRATEGY.countCutoff) {
  const { total, soft } = handValue(cards);
  if (soft || DEFERS_TO_BASIC.has(basicAction)) return { action: basicAction, rule: 'basic' };
  if (total >= 17) return { action: 'stand', rule: 'stand17' };
  if (total <= 11) return { action: 'hit', rule: 'hitLow' };

  // Hard 12–16.
  const state = deckState(running, cutoff);
  const up = isAce(upcard) ? 11 : cardValue(upcard);
  if (up >= 7) {
    return state === 'hot' ? { action: 'stand', rule: 'standHot' } : { action: 'hit', rule: 'hitVsHigh' };
  }
  if (total === 12 && up <= 3 && state === 'cold') return { action: 'hit', rule: 'hit12Cold' };
  return { action: 'stand', rule: 'standVsLow' };
}

const fmtCount = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);

/** The one-line "why" shown under a Kevin hint. Pass null to leave the count out (the count quiz is on). */
export function kevinNote(rule, running = 0, cutoff = KEVIN_STRATEGY.countCutoff) {
  const hidden = running === null;
  const count = `Kevin's count is ${fmtCount(running)}`;
  switch (rule) {
    case 'stand17':
      return 'Kevin always stands on a hard 17 or more.';
    case 'hitLow':
      return 'Kevin always hits 11 or less — one card cannot bust it.';
    case 'standVsLow':
      return 'Kevin stands on 12 or more against a dealer 2–6.';
    case 'hit12Cold':
      return `${hidden ? `Kevin's count is +${cutoff} or more (cold, lots of low cards left)` : `${count} (cold: +${cutoff} or more, lots of low cards left)`}, so Kevin hits 12 against a dealer 2 or 3.`;
    case 'standHot':
      return `${hidden ? `Kevin's count is −${cutoff} or less (hot, lots of high cards left)` : `${count} (hot: −${cutoff} or less, lots of high cards left)`}, so Kevin stands on 12–16 against a dealer 7 or higher.`;
    case 'hitVsHigh':
      return `Kevin hits 12–16 against a dealer 7 or higher until 17. ${hidden ? 'He would stand only when his count is' : `${count}; he would stand only at`} −${cutoff} or less.`;
    default:
      return '';
  }
}
