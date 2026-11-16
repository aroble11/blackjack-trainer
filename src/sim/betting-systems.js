/**
 * betting-systems.js — pluggable bet-sizing strategies for the simulator.
 *
 * A system is created fresh per session and tracks its own progression. Each
 * exposes:
 *   bet()        -> the wager (in cents) for the next hand
 *   settle(net, cash) -> update the progression from a round's net result
 *                   (cents): net < 0 lost, net > 0 won, net === 0 pushed.
 *                   `cash` is the bankroll after the round (Kevin's ladder
 *                   sizes itself from it; the others ignore it).
 *
 * Bets come out already capped at the table maximum (the spec's Martingale
 * ceiling). The simulator clamps further to the bankroll and detects ruin, so
 * systems here stay pure progression logic.
 */

import { toCents } from '../engine/money.js';
import { KEVIN_STRATEGY } from '../../config/user-strategies.config.js';

/**
 * Martingale: bet the table minimum, double the wager after every losing round,
 * reset to the minimum after a win, and hold the bet on a push. Once a double
 * would exceed the table maximum the bet sticks at the maximum — the progression
 * "breaks" and can no longer fully recover prior losses.
 */
export function martingale({ baseBetCents, tableMaxCents }) {
  let current = baseBetCents;
  return {
    name: 'martingale',
    bet: () => current,
    settle: (net) => {
      if (net < 0) current = Math.min(current * 2, tableMaxCents);
      else if (net > 0) current = baseBetCents;
      // push (net === 0): keep the current bet
    },
  };
}

/** Flat: the same wager every hand, regardless of results — the control. */
export function flat({ baseBetCents }) {
  return {
    name: 'flat',
    bet: () => baseBetCents,
    settle: () => {},
  };
}

// ── Kevin's ladder (KEVIN-STRATEGY-HANDOFF.md §3) ────────────────────────────

export const KEVIN_RATIOS = KEVIN_STRATEGY.cashToBetRatios;

/**
 * Kevin's starting bet for a new ladder. It is tied to the cash the player
 * STARTED with (start cash ÷ ratio, rounded down to a multiple of the table
 * minimum) and doubles each time cash on hand reaches 2×, 4×, 8×… the starting
 * cash, dropping back as cash falls. Never below the table minimum, never
 * above the table maximum.
 */
export function kevinStartingBet({ cashCents, startCashCents, baseBetCents, tableMaxCents, ratio = KEVIN_RATIOS[0] }) {
  const base = Math.max(baseBetCents, Math.floor(startCashCents / ratio / baseBetCents) * baseBetCents);
  let level = 1;
  while (startCashCents > 0 && cashCents >= startCashCents * level * 2) level *= 2;
  return Math.min(base * level, tableMaxCents);
}

/**
 * The ladder for the cash on hand: S, the "safety bet" S + $5, then 2S, 4S,
 * 8S… (the safety bet is left out when it would equal or pass 2S, so it never
 * appears twice). Steps are added while their running total still fits the
 * cash; the first step is always there (the engine clamps it to the bankroll).
 * Every step is capped at the table maximum.
 */
export function kevinLadderSteps(params) {
  const { cashCents, tableMaxCents } = params;
  const start = kevinStartingBet(params);
  const safety = start + toCents(KEVIN_STRATEGY.safetyStep);
  const steps = [start];
  let total = start;
  const add = (step) => {
    const capped = Math.min(step, tableMaxCents);
    if (total + capped > cashCents) return false;
    steps.push(capped);
    total += capped;
    return true;
  };
  let open = safety < start * 2 ? add(safety) : true;
  for (let step = start * 2; open && steps.length < 64; step *= 2) open = add(step);
  return steps;
}

/**
 * Kevin's ladder: one step along after each losing round, the same bet again
 * after a push, and back to the starting bet after any win. Losing the last
 * step — like a win — begins a new ladder sized to the cash then on hand
 * (shorter after losses; a higher starting bet once cash has doubled). The
 * count never changes the bet. `settle` needs the bankroll after the round.
 */
export function kevinLadder({ baseBetCents, tableMaxCents, bankrollCents, ratio = KEVIN_RATIOS[0] }) {
  const startCashCents = bankrollCents;
  let steps;
  let i;
  const begin = (cashCents) => {
    steps = kevinLadderSteps({ cashCents, startCashCents, baseBetCents, tableMaxCents, ratio });
    i = 0;
  };
  begin(startCashCents);
  return {
    name: 'kevin',
    bet: () => steps[i],
    ladder: () => [...steps],
    settle: (net, cashCents) => {
      if (net > 0) begin(cashCents);
      else if (net < 0) {
        if (i + 1 < steps.length) i += 1;
        else begin(cashCents);
      }
      // push (net === 0): bet the same amount again
    },
  };
}

export const BETTING_SYSTEMS = {
  martingale: { label: 'Martingale', create: martingale },
  flat: { label: 'Flat', create: flat },
  kevin: { label: "Kevin's ladder", create: kevinLadder },
};

/**
 * Build a system instance from the table rules (base = table min, cap = table
 * max, bankroll = the starting bankroll). `options` carries system-specific
 * extras (Kevin's cash-to-bet `ratio`).
 */
export function createSystem(name, rules, options = {}) {
  const entry = BETTING_SYSTEMS[name];
  if (!entry) throw new Error(`Unknown betting system: ${name}`);
  return entry.create({
    baseBetCents: toCents(rules.table.minBet),
    tableMaxCents: toCents(rules.table.maxBet),
    bankrollCents: toCents(rules.table.startingBankroll),
    ...options,
  });
}
