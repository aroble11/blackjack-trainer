/** Finite-deck, composition-dependent EVs for 1–2 decks (US peek).
 * Remove the upcard and this hand, never the hidden card or previous rounds:
 * this is basic strategy, not a count-based or clairvoyant advisor.
 * Stand/hit/double enumerate without replacement and condition every player
 * draw on the reserved hole card not completing blackjack. Split values use
 * the explicit hand-count approximation described in docs/strategy-model.md.
 *
 * Two things keep it fast enough to run on a tap. The dealer's possible hands
 * are listed once per upcard (dealerTree) and only re-weighted for the cards
 * left, and every hand against the same upcard shares one table of answers.
 */
import { cardValue } from '../engine/cards.js';
import { handValue } from '../engine/hand.js';
import { addCard } from './probabilities.js';
import { doubleAllowedForTotal } from './ev.js';

const values = [11, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const index = (card) => card.rank === 'A' ? 0 : cardValue(card) - 1;
const keyOf = (counts) => String.fromCharCode(...counts.map((n) => n + 35));
const answerCache = new Map();

/** The hole card a completed peek rules out: a ten under an Ace, an Ace under a ten. */
const forbiddenHole = (up) => up === 11 ? 9 : up === 10 ? 0 : -1;

/**
 * Every hand the dealer can finish with from an upcard, as a set of cards (the
 * order they came in is only counted, in `ways`). Sets sharing a prefix share
 * the multiplications, so they are stored as a tree flattened in visiting order:
 * node i adds one card of rank[i], the copies[i]-th of that rank after the
 * first, at depth[i]; skip[i] is the next node outside its branch. ways[i] is 0
 * for a set that is only a step towards longer ones, else outcome[i] says how
 * the hand ends: 0–4 for 17–21, 5 for a bust.
 */
function dealerTree(up, hitsSoft17, decks) {
  const finished = new Map();
  let level = new Map([['', { cards: [], total: up, soft: up === 11, ways: 1 }]]);
  for (let drawn = 0; level.size; drawn++) {
    const next = new Map();
    for (const { cards, total, soft, ways } of level.values()) {
      for (let r = 0; r < 10; r++) {
        if (drawn === 0 && r === forbiddenHole(up)) continue;
        if (cards.filter((c) => c === r).length >= decks * (r === 9 ? 16 : 4)) continue;
        const hand = addCard(total, soft, values[r]);
        const done = hand.total >= 17 && !(hand.total === 17 && hand.soft && hitsSoft17);
        const set = [...cards, r].sort((a, b) => a - b);
        const into = done ? finished : next;
        const entry = into.get(set.join());
        if (entry) entry.ways += ways;
        else into.set(set.join(), { cards: set, ...hand, ways });
      }
    }
    level = next;
  }
  const rank = [], copies = [], depth = [], ways = [], outcome = [], skip = [];
  const root = { children: new Map() };
  for (const { cards, total, ways: n } of finished.values()) {
    let node = root;
    for (const r of cards) {
      if (!node.children.has(r)) node.children.set(r, { children: new Map(), ways: 0, outcome: 0 });
      node = node.children.get(r);
    }
    node.ways = n;
    node.outcome = total > 21 ? 5 : total - 17;
  }
  (function flatten(node, d, parentRank, parentCopies) {
    for (const [r, child] of node.children) {
      const i = rank.length;
      const c = r === parentRank ? parentCopies + 1 : 0;
      rank.push(r); copies.push(c); depth.push(d); ways.push(child.ways); outcome.push(child.outcome); skip.push(0);
      flatten(child, d + 1, r, c);
      skip[i] = rank.length;
    }
  })(root, 1, -1, 0);
  return { size: rank.length, maxDepth: Math.max(...depth), rank: Uint8Array.from(rank), copies: Uint8Array.from(copies),
    depth: Uint8Array.from(depth), ways: Float64Array.from(ways), outcome: Uint8Array.from(outcome), skip: Uint32Array.from(skip) };
}

// One table per upcard and dealer rule: the tree, plus the dealer odds and
// stand/hit values already worked out, keyed by the cards left.
const tables = new Map();
const MAX_ENTRIES = 60000;

function tableFor(up, rules) {
  const decks = rules.shoe.numberOfDecks;
  const hitsSoft17 = !!rules.dealer.hitsSoft17;
  const key = [decks, hitsSoft17, rules.payouts.regularWin, up].join();
  let table = tables.get(key);
  if (!table) {
    // A different game (deck count or rule) makes the old tables dead weight.
    if (tables.size >= 20) tables.clear();
    table = { tree: dealerTree(up, hitsSoft17, decks), odds: new Map(), plays: new Map() };
    tables.set(key, table);
  }
  if (table.odds.size + table.plays.size > MAX_ENTRIES) { table.odds.clear(); table.plays.clear(); }
  return table;
}

export function finiteDeckEVs(cards, upcard, rules, context = {}) {
  const cacheKey = JSON.stringify([cards.map(index).sort(), index(upcard), rules.shoe.numberOfDecks,
    rules.dealer.hitsSoft17, rules.player, rules.payouts.regularWin, context.fromSplit, context.splitBudget]);
  if (answerCache.has(cacheKey)) return structuredClone(answerCache.get(cacheKey));
  const counts = values.map((_, i) => rules.shoe.numberOfDecks * (i === 9 ? 16 : 4));
  for (const card of [...cards, upcard]) counts[index(card)]--;
  if (counts.some((n) => n < 0)) throw new Error('Hand exceeds the configured finite deck composition.');
  const up = cardValue(upcard);
  const forbidden = forbiddenHole(up);
  const { tree, odds, plays } = tableFor(up, rules);
  const win = rules.payouts.regularWin;
  const sum = () => counts.reduce((a, b) => a + b, 0);

  /** The dealer's final-hand odds with the current cards left: [17, 18, 19, 20, 21, bust]. */
  function distribution() {
    const key = keyOf(counts);
    const known = odds.get(key);
    if (known) return known;
    const { size, maxDepth, rank, copies, depth, ways, outcome, skip } = tree;
    // ways × (cards left of each rank, counting down) ÷ (cards left, counting down)
    const product = new Float64Array(maxDepth + 1);
    const scale = new Float64Array(maxDepth + 1);
    const n = sum();
    product[0] = 1;
    scale[1] = 1 / (n - (counts[forbidden] ?? 0));
    for (let d = 2; d <= maxDepth; d++) scale[d] = scale[d - 1] / (n - d + 1);
    const dist = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < size;) {
      const left = counts[rank[i]] - copies[i];
      if (left <= 0) { i = skip[i]; continue; }
      const d = depth[i];
      const p = product[d] = product[d - 1] * left;
      if (ways[i]) dist[outcome[i]] += ways[i] * p * scale[d];
      i++;
    }
    odds.set(key, dist);
    return dist;
  }

  function stand(total) {
    if (total > 21) return -1;
    const d = distribution();
    return d.reduce((ev, p, i) => ev + p * (i === 5 || total > 17 + i ? win : total < 17 + i ? -1 : 0), 0);
  }

  // The unseen pool includes the reserved hole card. Conditional draws cannot
  // be counts/N after an Ace/ten peek: subtract each rank's hole probability.
  function drawValue(fn) {
    const n = sum();
    const allowed = n - (counts[forbidden] ?? 0);
    let ev = 0;
    for (let i = 0; i < 10; i++) {
      if (!counts[i]) continue;
      const hole = i === forbidden ? 0 : counts[i] / allowed;
      const p = (counts[i] - hole) / (n - 1);
      if (!p) continue;
      counts[i]--;
      ev += p * fn(values[i]);
      counts[i]++;
    }
    return ev;
  }

  /** The better of standing and hitting on, and each on its own. */
  function play(total, soft) {
    if (total > 21) return { stand: -1, hit: -1 };
    const key = `${total}:${+soft}:${keyOf(counts)}`;
    if (plays.has(key)) return plays.get(key);
    const result = { stand: stand(total), hit: total === 21 ? -1 : drawValue((v) => {
      const next = addCard(total, soft, v);
      const sub = play(next.total, next.soft);
      return Math.max(sub.stand, sub.hit);
    }) };
    plays.set(key, result);
    return result;
  }

  const doubled = (total, soft) => 2 * drawValue((v) => stand(addCard(total, soft, v).total));

  const { total, soft } = handValue(cards);
  const evs = { ...play(total, soft) };
  const dealerDist = Object.fromEntries(distribution().map((p, i) => [i === 5 ? 'bust' : 17 + i, p]));
  if (cards.length === 2 && doubleAllowedForTotal(total, soft, rules) &&
      (!context.fromSplit || rules.player.doubleAfterSplit)) evs.double = doubled(total, soft);

  const budget = context.splitBudget ?? rules.player.maxSplitHands - (context.fromSplit ? 2 : 1);
  if (cards.length === 2 && cardValue(cards[0]) === cardValue(cards[1]) && rules.player.splitAllowed && budget > 0) {
    const pair = cardValue(cards[0]);
    // Hand-count split approximation: track extra pair cards consumed by
    // re-splits, but not the complete draw histories of sibling hands.
    const splitMemo = new Map();
    function splitHands(pending, remaining) {
      if (!pending) return 0;
      const key = pending + ':' + remaining + ':' + keyOf(counts);
      if (splitMemo.has(key)) return splitMemo.get(key);
      const rest = splitHands(pending - 1, remaining);
      const value = drawValue((v) => {
        const next = addCard(pair, pair === 11, v);
        const sub = pair === 11 ? { stand: stand(next.total) } : play(next.total, next.soft);
        const keep = (pair === 11 ? sub.stand : Math.max(sub.stand, sub.hit,
          rules.player.doubleAfterSplit && doubleAllowedForTotal(next.total, next.soft, rules) ? doubled(next.total, next.soft) : -Infinity)) + rest;
        return v === pair && pair !== 11 && remaining > 0
          ? Math.max(keep, splitHands(pending + 1, remaining - 1)) : keep;
      });
      splitMemo.set(key, value);
      return value;
    }
    evs.split = splitHands(2, budget - 1);
  }
  if (cards.length === 2 && !context.fromSplit && rules.player.surrender !== 'none') evs.surrender = -0.5;
  const result = { evs, dealerDist, total, soft, model: 'finite', splitApproximation: evs.split !== undefined };
  if (answerCache.size >= 1500) answerCache.clear();
  answerCache.set(cacheKey, result);
  return structuredClone(result);
}
