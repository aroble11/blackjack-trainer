/**
 * chart.js — a full basic-strategy chart GENERATED from the advisor for the
 * rules in play (spec §6: never a chart recalled from memory). Every cell is
 * bestAction() on a representative two-card hand, so the chart is exactly what
 * the in-game hint would say, and it changes when the rules change.
 *
 * Cell codes (the conventional chart notation):
 *   H  hit           S  stand          P  split
 *   Dh double, else hit                Ds double, else stand
 *   Rh surrender, else hit             Rs surrender, else stand
 *   Rp surrender, else split
 */

import { parseCards, parseCard } from '../engine/cards.js';
import { bestAction } from './advisor.js';

export const UPCARDS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'];
const UP_CODE = { 10: 'T' };
const FALLBACK = { hit: 'h', stand: 's', split: 'p' };

/** A two-card, non-pair hand for each hard total 5–17 (8 and under always hit). */
const HARD = {
  5: ['2', '3'], 6: ['2', '4'], 7: ['2', '5'], 8: ['3', '5'], 9: ['3', '6'], 10: ['4', '6'],
  11: ['5', '6'], 12: ['3', '9'], 13: ['4', '9'], 14: ['5', '9'], 15: ['6', '9'], 16: ['7', '9'], 17: ['8', '9'],
};
export const HARD_ROWS = Object.keys(HARD).map(Number);
export const SOFT_ROWS = [2, 3, 4, 5, 6, 7, 8, 9]; // A,2 … A,9 → soft 13 … soft 20
export const PAIR_ROWS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'];

const toCard = (rank, suit) => `${UP_CODE[rank] ?? rank}${suit}`;
const hand = (a, b) => parseCards([toCard(a, 'S'), toCard(b, 'H')]);

/** The chart code for one hand vs one upcard. */
export function cellCode(cards, upRank, rules) {
  const up = parseCard(toCard(upRank, 'D'));
  const { action, evs } = bestAction(cards, up, rules);
  // The chart letter of the best play among these (skipping any the rules forbid).
  const fallback = (...plays) => FALLBACK[plays.filter((a) => evs[a] !== undefined).reduce((a, b) => (evs[b] > evs[a] ? b : a))];
  switch (action) {
    case 'hit':
      return 'H';
    case 'stand':
      return 'S';
    case 'split':
      return 'P';
    case 'double':
      return 'D' + fallback('hit', 'stand');
    case 'surrender':
      return 'R' + fallback('hit', 'stand', 'split');
    /* v8 ignore next 2 */
    default:
      return '?';
  }
}

/**
 * The whole chart: { hard: {total: codes[]}, soft: {x: codes[]}, pairs: {rank: codes[]} },
 * each codes[] in UPCARDS order. Cached per rule set (the relevant rule fields).
 *
 * Always the multi-deck model: the exact finite-deck model the in-game hint uses
 * for 1–2 decks would freeze a phone for a full chart, so those games get the
 * 3-deck chart and the chart screen says the live hint may differ on a few close
 * hands.
 */
const cache = new Map();
export function strategyChart(rules) {
  const numberOfDecks = Math.max(3, rules.shoe.numberOfDecks); // soft hands depend on it
  const key = JSON.stringify([rules.dealer, rules.player, rules.payouts, numberOfDecks]);
  if (cache.has(key)) return cache.get(key);
  const chartRules = { ...rules, shoe: { ...rules.shoe, numberOfDecks } };
  const row = (cards) => UPCARDS.map((up) => cellCode(cards, up, chartRules));
  const chart = { hard: {}, soft: {}, pairs: {} };
  for (const t of HARD_ROWS) chart.hard[t] = row(hand(...HARD[t]));
  for (const x of SOFT_ROWS) chart.soft[x] = row(hand('A', String(x)));
  for (const p of PAIR_ROWS) chart.pairs[p] = row(hand(p, p));
  cache.set(key, chart);
  return chart;
}
