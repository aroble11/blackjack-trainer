import { it, expect, vi } from 'vitest';
import { bestAction } from '../src/teaching/advisor.js';
import { finiteDeckEVs } from '../src/teaching/finite-deck.js';
import { parseCards, parseCard } from '../src/engine/cards.js';
import { withRules } from './helpers/rules.js';

// Independent numerical anchors, not output captured from this implementation.
// https://wizardofodds.com/games/blackjack/appendix/9/1ds17r4/
// https://wizardofodds.com/games/blackjack/appendix/9/2ds17r4/
const anchors = [
  [1, ['10S', '6H'], '5D', [-.141194, -.444223, -.888446]],
  [2, ['10S', '6H'], '5D', [-.154693, -.447218, -.894436]],
  [1, ['AS', '2H'], 'AD', [-.661732, -.067808, -.593281]],
  [2, ['AS', '2H'], 'AD', [-.664614, -.062819, -.609422]],
  [1, ['6S', '5H'], 'AD', [-.634013, .172946, .240259]],
  [2, ['6S', '5H'], 'AD', [-.651264, .157240, .172433]],
  [1, ['8S', '3H'], '5D', [-.132654, .349536, .699071]],
  [2, ['8S', '3H'], '5D', [-.150594, .327851, .655703]],
];
it.each(anchors)('matches published %i-deck EVs for %j vs %s', (decks, cards, up, expected) => {
  const result = bestAction(parseCards(cards), parseCard(up), withRules({ shoe: { numberOfDecks: decks } }));
  ['stand', 'hit', 'double'].forEach((a, i) => expect(result.evs[a]).toBeCloseTo(expected[i], 5));
  expect(Object.values(result.dealerDist).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  expect(result.model).toBe('finite');
}, 30000);

it('gives the same answer whichever hands and rules were solved before it', async () => {
  const solve = (fn, cards, up, soft17) =>
    fn(parseCards(cards), parseCard(up), withRules({ shoe: { numberOfDecks: 1 }, dealer: { hitsSoft17: soft17 } })).evs;
  const warm = finiteDeckEVs;
  for (const [cards, up] of [[['8S', '8H'], '6D'], [['AS', '6H'], '6D'], [['2S', '3H', '4D'], '6C']]) {
    solve(warm, cards, up, true); solve(warm, cards, up, false);
  }
  for (const soft17 of [true, false]) {
    vi.resetModules();
    const { finiteDeckEVs: cold } = await import('../src/teaching/finite-deck.js');
    const fresh = solve(cold, ['4S', '5H'], '6D', soft17);
    const shared = solve(warm, ['4S', '5H'], '6D', soft17);
    for (const a of ['stand', 'hit', 'double']) expect(shared[a]).toBeCloseTo(fresh[a], 12);
  }
});

// The multi-deck advisor uses a fast model; the exact solver is the reference for
// the soft doubles close enough for that model to get wrong.
const closest = [['2H', '5D'], ['3H', '4D'], ['4H', '4D'], ['6H', '2D'], ['7H', '2D']];
const cases = [6, 8].flatMap((decks) => [false, true].flatMap((h17) => closest.map(([low, up]) => [decks, h17 ? 'H17' : 'S17', low, up])));
it.each(cases)('agrees with the exact solver: %i decks %s, ace + %s vs %s', (decks, soft17, low, up) => {
  const rules = withRules({ shoe: { numberOfDecks: decks }, dealer: { hitsSoft17: soft17 === 'H17' } });
  const cards = parseCards(['AS', low]);
  const { evs } = finiteDeckEVs(cards, parseCard(up), rules);
  const exact = Object.keys(evs).reduce((best, a) => (evs[a] > evs[best] ? a : best), 'stand');
  expect(bestAction(cards, parseCard(up), rules).action).toBe(exact);
}, 30000);

it('preserves cached EVs when a current bankroll forbids doubling', () => {
  const rules = withRules({ shoe: { numberOfDecks: 1 } });
  const cards = parseCards(['6S', '5H']), up = parseCard('5D');
  expect(bestAction(cards, up, rules, { legal: { double: false } }).evs.double).toBeUndefined();
  expect(bestAction(cards, up, rules).action).toBe('double');
});

// https://wizardofodds.com/games/blackjack/appendix/9/1dh17r4/
// https://wizardofodds.com/games/blackjack/appendix/9/2dh17r4/
it.each([[1, [-.589084, -.107929, -.552040]], [2, [-.594150, -.103429, -.571816]]])(
  'matches published H17 values after the Ace peek with %i decks', (decks, expected) => {
    const rec = bestAction(parseCards(['AS', '2H']), parseCard('AD'), withRules({
      shoe: { numberOfDecks: decks }, dealer: { hitsSoft17: true },
    }));
    ['stand', 'hit', 'double'].forEach((a, i) => expect(rec.evs[a]).toBeCloseTo(expected[i], 5));
  }
);
