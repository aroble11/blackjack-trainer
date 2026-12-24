/**
 * advisor.js — the basic-strategy recommendation: compute the EV of every legal
 * action for (player hand, dealer upcard, rules) and pick the highest.
 *
 * The result is COMPUTED from the configured rules, not recalled from a chart —
 * so it adapts to H17/S17, DAS, surrender, double restrictions, etc. It is
 * validated against canonical charts in tests, and the app/README flags that you
 * should still cross-check against an authoritative chart before relying on it.
 */

import { handValue, isPair } from '../engine/hand.js';
import { cardValue } from '../engine/cards.js';
import { dealerOutcomeDistribution } from './dealer-odds.js';
import { standEV, hitOptimalEV, doubleEV, splitEV, doubleAllowedForTotal } from './ev.js';
import { finiteDeckEVs } from './finite-deck.js';
import { DRAW, drawWithout } from './probabilities.js';

/**
 * Two-card soft hands (A,2 … A,9) hold the closest doubling decisions, and the
 * infinite-deck model gets A,2 vs 5 and A,4 vs 4 wrong for real shoes. Each soft
 * total is only ever one pair of cards, so these are priced with the visible
 * cards taken out of the configured shoe without the answer depending on which
 * cards made the total (which is why hard hands keep the infinite-deck model).
 * A double closer than this to the next-best play goes to the exact solver.
 */
const EXACT_MARGIN = 0.001;

/**
 * @param {Array} playerCards - the active hand's cards.
 * @param {object} dealerUpcard - the dealer's upcard.
 * @param {object} rules - the RULES config.
 * @param {{fromSplit?:boolean, splitBudget?:number, legal?:object}} [context]
 * @returns {{action:string, evs:object, dealerDist:object, total:number, soft:boolean}}
 *   action ∈ 'stand' | 'hit' | 'double' | 'split' | 'surrender'.
 */
export function bestAction(playerCards, dealerUpcard, rules, context = {}) {
  if (rules.shoe.numberOfDecks <= 2) {
    const result = finiteDeckEVs(playerCards, dealerUpcard, rules, context);
    for (const a in result.evs) if (context.legal?.[a] === false) delete result.evs[a];
    result.action = Object.keys(result.evs).reduce((best, a) => result.evs[a] > result.evs[best] ? a : best, 'stand');
    return result;
  }
  const fromSplit = !!context.fromSplit;
  const { total, soft } = handValue(playerCards);
  const twoCards = playerCards.length === 2;
  const softStart = twoCards && soft && !isPair(playerCards);
  const draw = softStart
    ? drawWithout(rules.shoe.numberOfDecks, [...playerCards, dealerUpcard].map(cardValue))
    : DRAW;
  let dealerDist = dealerOutcomeDistribution(cardValue(dealerUpcard), rules, draw);
  const memo = new Map();
  const p = rules.player;

  const evs = {
    stand: standEV(total, dealerDist),
    hit: hitOptimalEV(total, soft, dealerDist, memo, draw),
  };

  if (twoCards && p.doubleAllowed && doubleAllowedForTotal(total, soft, rules) && (!fromSplit || p.doubleAfterSplit)) {
    evs.double = doubleEV(total, soft, dealerDist, draw);
    if (softStart && Math.abs(evs.double - Math.max(evs.stand, evs.hit)) < EXACT_MARGIN) {
      const exact = finiteDeckEVs(playerCards, dealerUpcard, rules, { fromSplit });
      for (const a of ['stand', 'hit', 'double']) evs[a] = exact.evs[a];
      dealerDist = exact.dealerDist;
    }
  }
  const splitBudget = context.splitBudget ?? p.maxSplitHands - (fromSplit ? 2 : 1);
  if (twoCards && splitBudget > 0 && p.splitAllowed && isPair(playerCards) &&
      !(fromSplit && playerCards[0].rank === 'A' && !p.resplitAces)) {
    evs.split = splitEV(cardValue(playerCards[0]), dealerDist, rules, memo, splitBudget);
  }
  if (twoCards && !fromSplit && (p.surrender === 'late' || p.surrender === 'early')) {
    evs.surrender = -0.5;
  }

  let action = 'stand';
  for (const a in evs) if (context.legal?.[a] === false) delete evs[a];
  for (const a in evs) if (evs[a] > (evs[action] ?? -Infinity)) action = a;
  return { action, evs, dealerDist, total, soft, model: softStart ? 'shoe' : 'infinite' };
}
