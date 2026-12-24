import { describe, it, expect } from 'vitest';
import { render } from '../src/ui/render.js';
import { createGame, setBet, deal, stand } from '../src/engine/game.js';
import { parseCards } from '../src/engine/cards.js';
import { bestAction } from '../src/teaching/advisor.js';
import { explainAction } from '../src/teaching/explain.js';
import { normalizeSettings } from '../src/persistence/settings.js';
import { listStrategies } from '../src/teaching/strategies.js';
import { withRules } from './helpers/rules.js';

const RULES = {
  player: { insuranceAllowed: true },
  teaching: { showBasicStrategyHints: true, explainHints: true, showCardCounting: true, countingSystem: 'kevin' },
};
function draw(cards, { saved, ui, ...rest } = {}) {
  const rules = withRules(RULES);
  const game = createGame(rules, { cards: parseCards([...cards, ...Array(60).fill('9C')]) });
  setBet(game, 500);
  if (cards.length) deal(game);
  const root = { innerHTML: '' };
  render(root, game, { settings: normalizeSettings(saved, rules, listStrategies()), ui, ...rest });
  return root.innerHTML;
}

describe('explanations quote the right number', () => {
  const why = (cards, up) => {
    const upcard = parseCards([up])[0];
    const rec = bestAction(parseCards(cards), upcard, withRules());
    return { rec, text: explainAction(rec, upcard) };
  };
  const ev = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);

  it('names standing when that is the next-best play to doubling', () => {
    const { rec, text } = why(['AS', '7H'], '6D');
    expect(rec.action).toBe('double');
    expect(rec.evs.stand).toBeGreaterThan(rec.evs.hit);
    expect(text).toContain(`beats standing (${ev(rec.evs.stand)})`);
  });

  it('names hitting when that is the next-best play to doubling', () => {
    const { rec, text } = why(['6S', '5H'], '6D');
    expect(text).toContain(`beats just hitting (${ev(rec.evs.hit)})`);
  });
});

describe('the count quiz hides the count everywhere', () => {
  const ui = { hintShown: true };
  const KEVIN = { strategy: 'kevin' };

  it("in Kevin's hint", () => {
    const hand = ['TS', '9H', '6D', 'KC']; // his count of the cards seen: +2
    expect(draw(hand, { ui, saved: KEVIN })).toContain("Kevin's count is +2");
    const hidden = draw(hand, { ui, saved: { ...KEVIN, countQuiz: true } });
    expect(hidden).toContain('until 17. He would stand only when his count is −12 or less.');
    expect(hidden).not.toContain("Kevin's count is");
  });

  it('in the insurance hint', () => {
    const hand = ['TS', 'AH', '6D', '9C'];
    expect(draw(hand, { ui })).toContain('From the cards seen so far');
    expect(draw(hand, { ui, saved: { countQuiz: true } })).not.toContain('From the cards seen so far');
  });
});

describe('table notices and layout', () => {
  it('says so when progress cannot be saved', () => {
    expect(draw([], {})).not.toContain('Can’t save');
    expect(draw([], { saveFailed: true })).toContain('Can’t save on this device');
  });

  it('hangs the shoe graphic from the line under the count, not from the screen edge', () => {
    expect(draw([])).toMatch(/<div class="rules-line">.*<div class="deck-stack-wrap" aria-label/s);
  });
});

/** A page with real focus rules: a rebuilt button loses focus, like in a browser. */
function fakePage() {
  const body = {};
  const doc = { body, activeElement: body };
  let buttons = [];
  const usable = () => buttons.filter((b) => !b.disabled);
  return {
    ownerDocument: doc,
    set innerHTML(html) {
      const controls = html.indexOf('<footer class="controls"');
      buttons = [...html.matchAll(/<button[^>]*data-action="(\w+)"(?: data-value="([^"]*)")?[^>]*>/g)].map((m) => {
        const el = { dataset: { action: m[1], value: m[2] }, disabled: / disabled/.test(m[0]), inControls: m.index > controls };
        el.focus = () => { if (!el.disabled) doc.activeElement = el; };
        return el;
      });
      doc.activeElement = body;
    },
    contains: (el) => buttons.includes(el),
    querySelector: (sel) => (sel.startsWith('.controls button') ? usable().find((b) => b.inControls) ?? null : null),
    querySelectorAll: () => buttons,
    focus: (action) => buttons.find((b) => b.dataset.action === action).focus(),
  };
}

describe('keyboard focus', () => {
  const start = () => {
    const game = createGame(withRules(), { cards: parseCards(['TS', '6H', '7D', 'KC', '5S', ...Array(60).fill('9C')]) });
    setBet(game, 500);
    deal(game);
    const page = fakePage();
    render(page, game, {});
    return { game, page };
  };

  it("comes back after the dealer's turn, when every button was disabled", () => {
    const { game, page } = start();
    page.focus('stand');
    stand(game);
    for (const reveal of [1, 2, 3]) {
      render(page, game, { ui: { reveal } });
      expect(page.ownerDocument.activeElement).toBe(page.ownerDocument.body);
    }
    render(page, game, { ui: { reveal: null } });
    expect(page.ownerDocument.activeElement.dataset?.action).toBe('next');
  });

  it('is not taken when nothing had it', () => {
    const { game, page } = start();
    stand(game);
    render(page, game, { ui: { reveal: 1 } });
    render(page, game, { ui: { reveal: null } });
    expect(page.ownerDocument.activeElement).toBe(page.ownerDocument.body);
  });
});
