/**
 * explain.js — turn a bestAction() result into a short, plain-language "why".
 *
 * Every reason cites the actual computed numbers (the EVs and the dealer's bust
 * chance), so the explanation is honest and educational rather than canned.
 */

const fmtEV = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);
const pct = (x) => Math.round(x * 100);
/** "an ace", "an 8", "a 10": an upcard with its article. */
const withArticle = (rank) => (rank === 'A' ? 'an ace' : rank === '8' ? 'an 8' : `a ${rank}`);

/**
 * Why standing is right. Only a weak upcard (2–6, which busts over a third of the
 * time) is a reason to let the dealer draw; against 7 to ace it is the hand itself.
 */
function whyStand({ evs, dealerDist, total }, up) {
  if (dealerDist.bust > 0.3) return `the dealer's ${up} busts about ${pct(dealerDist.bust)}% of the time, so let them draw`;
  if (evs.stand > 0) return `${total} already wins more often than it loses, and another card would hurt it on average`;
  return `${total} is the underdog here, but another card would make it worse on average`;
}

export function explainAction(rec, dealerUpcard) {
  const { action, evs, total } = rec;
  const up = dealerUpcard.rank === 'A' ? 'ace' : dealerUpcard.rank;
  const bestPlay = Math.max(evs.stand, evs.hit, evs.double ?? -Infinity, evs.split ?? -Infinity);
  const asOneHand = Math.max(evs.stand, evs.hit, evs.double ?? -Infinity);

  switch (action) {
    case 'stand':
      return `Standing (EV ${fmtEV(evs.stand)}) beats hitting (${fmtEV(evs.hit)}) — ${whyStand(rec, up)}.`;
    case 'hit':
      return `Hitting (EV ${fmtEV(evs.hit)}) beats standing (${fmtEV(evs.stand)}) — ${total} is too weak to stand against ${withArticle(dealerUpcard.rank)}.`;
    case 'double':
      return `Doubling (EV ${fmtEV(evs.double)}) beats ${evs.stand > evs.hit ? `standing (${fmtEV(evs.stand)})` : `just hitting (${fmtEV(evs.hit)})`} — a strong spot to put out more money for one card.`;
    case 'split':
      return `Splitting (EV ${fmtEV(evs.split)}) beats playing the ${total} as one hand (${fmtEV(asOneHand)}).`;
    case 'surrender':
      return `${total} vs the dealer's ${up} loses too often to fight — forfeiting half (−0.50) beats playing on (best is ${fmtEV(bestPlay)}).`;
    default:
      return '';
  }
}
