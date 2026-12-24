import { describe, it, expect } from 'vitest';
import RULES from '../config/blackjack-rules.config.js';
import { KEVIN_STRATEGY } from '../config/user-strategies.config.js';
import { parseCards, parseCard } from '../src/engine/cards.js';
import { kevinTag, runningCount, isSupportedSystem } from '../src/teaching/counting.js';
import { deckState, kevinAction, kevinNote } from '../src/teaching/kevin.js';
import { recommend, listStrategies } from '../src/teaching/strategies.js';
import { bestAction } from '../src/teaching/advisor.js';
import { validateRules } from '../src/engine/validateRules.js';
import { kevinStartingBet, kevinLadderSteps, kevinLadder, createSystem } from '../src/sim/betting-systems.js';
import { runSimulation } from '../src/sim/simulator.js';
import { normalizeSettings, applySettingsToRules } from '../src/persistence/settings.js';
import { withRules } from './helpers/rules.js';

const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

describe("Kevin's count", () => {
  it('tags 9–K as +1, 6–8 as 0, and A–5 as −1', () => {
    for (const r of ['9', '10', 'J', 'Q', 'K']) expect(kevinTag(parseCard(r + 'S'))).toBe(1);
    for (const r of ['6', '7', '8']) expect(kevinTag(parseCard(r + 'S'))).toBe(0);
    for (const r of ['A', '2', '3', '4', '5']) expect(kevinTag(parseCard(r + 'S'))).toBe(-1);
  });

  it('is balanced: a full deck sums to zero', () => {
    const deck = parseCards(RANKS.flatMap((r) => SUITS.map((s) => r + s)));
    expect(deck).toHaveLength(52);
    expect(runningCount(deck, 'kevin')).toBe(0);
  });

  it('is a supported system the capability guard accepts', () => {
    expect(isSupportedSystem('kevin')).toBe(true);
    expect(validateRules(withRules({ teaching: { countingSystem: 'kevin' } })).warnings).toEqual([]);
    expect(validateRules(withRules({ teaching: { countingSystem: 'ko' } })).warnings).toHaveLength(1);
  });

  it('calls the deck hot at −12 or less and cold at +12 or more', () => {
    expect(KEVIN_STRATEGY.countCutoff).toBe(12);
    expect(deckState(-12)).toBe('hot');
    expect(deckState(-11)).toBe('normal');
    expect(deckState(0)).toBe('normal');
    expect(deckState(11)).toBe('normal');
    expect(deckState(12)).toBe('cold');
  });

  it('is a persisted setting that falls back to the config system', () => {
    const rules = withRules();
    expect(normalizeSettings(null, rules, []).countingSystem).toBe('hi-lo');
    expect(normalizeSettings({ countingSystem: 'ko' }, rules, []).countingSystem).toBe('hi-lo');
    const s = normalizeSettings({ countingSystem: 'kevin' }, rules, []);
    expect(s.countingSystem).toBe('kevin');
    applySettingsToRules(s, rules);
    expect(rules.teaching.countingSystem).toBe('kevin');
  });
});

describe("Kevin's play rules", () => {
  const play = (hand, up, running = 0, basic = 'hit') => kevinAction(parseCards(hand), parseCard(up), basic, running).action;

  it('stands on hard 17+ and hits 11 or less, whatever the count', () => {
    for (const n of [-20, 0, 20]) {
      expect(play(['10S', '7H'], 'AD', n)).toBe('stand');
      expect(play(['10S', 'KH'], '6D', n)).toBe('stand');
      expect(play(['6S', '5H'], '10D', n)).toBe('hit');
      expect(play(['2S', '3H'], '2D', n)).toBe('hit');
    }
  });

  it('stands on 12–16 against a dealer 2–6', () => {
    for (const up of ['2D', '3D', '4D', '5D', '6D']) {
      expect(play(['10S', '2H'], up)).toBe('stand');
      expect(play(['10S', '6H'], up)).toBe('stand');
    }
  });

  it('hits 12 against a dealer 2 or 3 only when the deck is cold', () => {
    expect(play(['10S', '2H'], '2D', 12)).toBe('hit');
    expect(play(['10S', '2H'], '3D', 15)).toBe('hit');
    expect(play(['10S', '2H'], '3D', 11)).toBe('stand');
    expect(play(['10S', '2H'], '4D', 20)).toBe('stand'); // only vs 2 and 3
    expect(play(['10S', '3H'], '2D', 20)).toBe('stand'); // only a 12
  });

  it('hits 12–16 against a dealer 7 or higher, standing only when the deck is hot', () => {
    for (const up of ['7D', '8D', '9D', '10D', 'KD', 'AD']) {
      expect(play(['10S', '2H'], up)).toBe('hit');
      expect(play(['10S', '6H'], up, -11)).toBe('hit');
      expect(play(['10S', '6H'], up, -12)).toBe('stand');
      expect(play(['10S', '2H'], up, -20)).toBe('stand');
    }
  });

  it('defers soft hands, doubles, splits and surrender to basic strategy', () => {
    expect(kevinAction(parseCards(['AS', '6H']), parseCard('3D'), 'double', -20)).toEqual({ action: 'double', rule: 'basic' });
    expect(kevinAction(parseCards(['AS', '7H']), parseCard('9D'), 'hit', -20)).toEqual({ action: 'hit', rule: 'basic' });
    expect(kevinAction(parseCards(['6S', '5H']), parseCard('6D'), 'double')).toEqual({ action: 'double', rule: 'basic' });
    expect(kevinAction(parseCards(['8S', '8H']), parseCard('10D'), 'split')).toEqual({ action: 'split', rule: 'basic' });
    expect(kevinAction(parseCards(['10S', '6H']), parseCard('10D'), 'surrender')).toEqual({ action: 'surrender', rule: 'basic' });
  });

  it('explains count-driven plays with the count', () => {
    expect(kevinNote('standHot', -13)).toContain('−13');
    expect(kevinNote('hit12Cold', 14)).toContain('+14');
  });

  it('leaves the count out of the note when it is hidden (count quiz)', () => {
    for (const rule of ['standHot', 'hit12Cold', 'hitVsHigh']) {
      const note = kevinNote(rule, null);
      expect(note).toMatch(/count is [+−]12 or (more|less)/); // his threshold, not the count
      expect(note).not.toMatch(/null|NaN|count is [+−]?\d+[;.]/);
    }
  });
});

describe("recommend('kevin')", () => {
  it('is listed as its own strategy, after the computed basic strategy', () => {
    const list = listStrategies();
    expect(list[0].id).toBe('basic');
    expect(list.find((s) => s.id === 'kevin')?.label).toBe("Kevin's strategy");
  });

  it("returns Kevin's play, labelled as his, with the count in the note", () => {
    const cards = parseCards(['10S', '4H']);
    const up = parseCard('9D');
    expect(bestAction(cards, up, RULES).action).toBe('hit');
    const normal = recommend('kevin', cards, up, RULES, { kevinCount: 0 });
    expect(normal.action).toBe('hit');
    const hot = recommend('kevin', cards, up, RULES, { kevinCount: -14 });
    expect(hot.action).toBe('stand'); // differs from basic — and says whose play it is
    expect(hot.label).toBe("Kevin's strategy");
    expect(hot.isUserDefined).toBe(true);
    expect(hot.fallback).toBe(false);
    expect(hot.note).toContain('−14');
  });

  it('treats a missing count as 0 (normal deck)', () => {
    expect(recommend('kevin', parseCards(['10S', '4H']), parseCard('9D'), RULES).action).toBe('hit');
  });

  it('flags uncovered hands as a fallback to the computed basic strategy', () => {
    const cards = parseCards(['AS', '6H']);
    const up = parseCard('5D');
    const rec = recommend('kevin', cards, up, RULES, { kevinCount: -20 });
    expect(rec.action).toBe(bestAction(cards, up, RULES).action);
    expect(rec.fallback).toBe(true);
    expect(rec.evs).toBeDefined();
  });

  it('never changes what the basic strategy itself recommends', () => {
    const cards = parseCards(['10S', '4H']);
    const up = parseCard('9D');
    expect(recommend('basic', cards, up, RULES, { kevinCount: -20 }).action).toBe('hit');
  });
});

describe("Kevin's ladder", () => {
  const D = (n) => n * 100;
  const dollars = (steps) => steps.map((c) => c / 100);
  const at = (cash, startCash = 100, ratio = 20, max = 500) =>
    ({ cashCents: D(cash), startCashCents: D(startCash), baseBetCents: D(5), tableMaxCents: D(max), ratio });

  it("matches Kevin's three worked ladders", () => {
    expect(dollars(kevinLadderSteps(at(100)))).toEqual([5, 10, 20, 40]);
    expect(dollars(kevinLadderSteps(at(200)))).toEqual([10, 15, 20, 40, 80]);
    expect(dollars(kevinLadderSteps(at(400)))).toEqual([20, 25, 40, 80, 160]);
  });

  it('builds a shorter ladder from the cash left', () => {
    expect(dollars(kevinLadderSteps(at(25)))).toEqual([5, 10]);
    expect(dollars(kevinLadderSteps(at(7)))).toEqual([5]); // always at least the starting bet
  });

  it('ties the starting bet to the starting cash at each ratio', () => {
    expect(kevinStartingBet(at(100, 100, 20))).toBe(D(5));
    expect(kevinStartingBet(at(100, 100, 10))).toBe(D(10));
    expect(kevinStartingBet(at(50, 50, 5))).toBe(D(10));
    expect(kevinStartingBet(at(200, 100, 10))).toBe(D(20));
    expect(kevinStartingBet(at(400, 100, 10))).toBe(D(40));
    expect(kevinStartingBet(at(200, 50, 5))).toBe(D(40));
    expect(kevinStartingBet(at(800, 100, 20))).toBe(D(40)); // keeps doubling past 4×
  });

  it('drops back as cash falls, never below the table minimum or above the maximum', () => {
    expect(kevinStartingBet(at(199, 100, 20))).toBe(D(5));
    expect(kevinStartingBet(at(10, 100, 20))).toBe(D(5));
    expect(kevinStartingBet(at(50, 50, 20))).toBe(D(5)); // $2.50 rounds up to the minimum
    expect(kevinStartingBet(at(6400, 100, 5, 500))).toBe(D(500));
    expect(Math.max(...kevinLadderSteps(at(5000, 100, 5, 100)))).toBe(D(100));
  });

  const fresh = (cash = 100) => kevinLadder({ baseBetCents: D(5), tableMaxCents: D(500), bankrollCents: D(cash) });

  it('moves one step per loss, repeats on a push, and resets on a win', () => {
    const k = fresh();
    expect(k.bet()).toBe(D(5));
    k.settle(-D(5), D(95));
    expect(k.bet()).toBe(D(10));
    k.settle(0, D(95)); // push: same bet again
    expect(k.bet()).toBe(D(10));
    k.settle(-D(10), D(85));
    expect(k.bet()).toBe(D(20));
    k.settle(D(20), D(105)); // win: back to the starting bet
    expect(k.bet()).toBe(D(5));
  });

  it('starts a new, shorter ladder after losing the last step', () => {
    const k = fresh();
    let cash = D(100);
    for (const step of [5, 10, 20, 40]) {
      expect(k.bet()).toBe(D(step));
      cash -= D(step);
      k.settle(-D(step), cash);
    }
    expect(cash).toBe(D(25));
    expect(dollars(k.ladder())).toEqual([5, 10]);
    expect(k.bet()).toBe(D(5));
  });

  it('re-sizes the starting bet only when a new ladder begins', () => {
    const k = fresh();
    k.settle(-D(5), D(95)); // on step 2 of the $5 ladder
    k.settle(0, D(250)); // cash is past double, but a push keeps the ladder
    expect(k.bet()).toBe(D(10));
    k.settle(D(10), D(260)); // a win starts a new ladder at the doubled level
    expect(dollars(k.ladder())).toEqual([10, 15, 20, 40, 80]);
  });

  it('is created from the table rules with the starting bankroll', () => {
    const rules = withRules({ table: { startingBankroll: 100, minBet: 5, maxBet: 500 } });
    expect(createSystem('kevin', rules).bet()).toBe(D(5));
    expect(createSystem('kevin', rules, { ratio: 10 }).bet()).toBe(D(10));
  });
});

describe("simulating Kevin's strategy", () => {
  const rules = withRules({ table: { startingBankroll: 100, minBet: 5, maxBet: 500 } });

  it('runs his ladder and his play rules through the real engine, reproducibly', () => {
    const opts = { system: 'kevin', play: 'kevin', kevinRatio: 20, sessions: 200, handsPerSession: 60, seed: 11 };
    const a = runSimulation(rules, opts);
    const b = runSimulation(rules, opts);
    expect(a.nets).toEqual(b.nets);
    expect(a.count).toBe(200);
    expect(a.play).toBe('kevin');
    expect(a.pctUp + a.pctDown + a.pctFlat).toBeCloseTo(1, 10);
    expect(a.worstCents).toBeGreaterThanOrEqual(-10000); // can never lose more than the bankroll
  });

  it('plays differently from basic strategy on the same cards', () => {
    const base = { system: 'flat', sessions: 300, handsPerSession: 60, seed: 4 };
    const basic = runSimulation(rules, { ...base, play: 'basic' });
    const kevin = runSimulation(rules, { ...base, play: 'kevin' });
    expect(kevin.nets).not.toEqual(basic.nets);
  });

  it('rejects an unknown play policy', () => {
    expect(() => runSimulation(rules, { system: 'flat', sessions: 1, handsPerSession: 1, play: 'psychic' })).toThrow();
  });
});
