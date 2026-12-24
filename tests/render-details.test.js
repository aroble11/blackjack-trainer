import { describe, it, expect } from 'vitest';
import { render } from '../src/ui/render.js';
import { createGame, setBet, deal, stand, nextRound } from '../src/engine/game.js';
import { parseCards } from '../src/engine/cards.js';
import { bestAction } from '../src/teaching/advisor.js';
import { explainAction } from '../src/teaching/explain.js';
import { normalizeSettings } from '../src/persistence/settings.js';
import { listStrategies } from '../src/teaching/strategies.js';
import { emptyStats } from '../src/teaching/stats.js';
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

  it('only tells you to let the dealer draw when the dealer is likely to bust', () => {
    expect(why(['TS', '3H'], '6D').text).toMatch(/the dealer's 6 busts about 4\d% of the time, so let them draw/);
    expect(why(['TS', 'KH'], '9D').text).toContain('20 already wins more often than it loses');
    const behind = why(['TS', '7H'], 'AD');
    expect(behind.rec.action).toBe('stand');
    expect(behind.text).toContain('17 is the underdog here');
    expect(behind.text).not.toContain('let them draw');
  });

  it('uses the right article for the upcard', () => {
    expect(why(['6S', '7H'], 'AD').text).toContain('stand against an ace.');
    expect(why(['6S', '7H'], '8D').text).toContain('stand against an 8.');
    expect(why(['6S', '7H'], 'KD').text).toContain('stand against a K.');
  });
});

describe('dealing animation', () => {
  it("animates the dealer's cards on Rebet & deal, which never draws an empty table", () => {
    const game = createGame(withRules(RULES), { cards: parseCards(['TS', '6H', '7D', 'KC', '5S', '9S', '3C', '6S', 'KD', ...Array(60).fill('9C')]) });
    const root = { innerHTML: '' };
    const dealt = () => (root.innerHTML.match(/aria-label="Dealer hand">([\s\S]*?)<\/section>/)[1].match(/card-slot dealt/g) ?? []).length;
    setBet(game, 500); deal(game); render(root, game, {});
    expect(dealt()).toBe(2);
    render(root, game, {});
    expect(dealt()).toBe(0); // the same cards again: no replay
    stand(game); render(root, game, {});
    nextRound(game); deal(game); render(root, game, {});
    expect(dealt()).toBe(2);
  });
});

describe('simulator and Practice scrolling', () => {
  // Like the page: a rebuild makes a new scroll area, back at the top.
  function fakeRoot() {
    const root = { rebuilds: 0, parts: {} };
    Object.defineProperty(root, 'innerHTML', { set(html) {
      root.rebuilds += 1;
      root.parts = { '.sim-scroll': html.includes('sim-scroll') ? { scrollTop: 0 } : null };
      if (html.includes('<progress')) Object.assign(root.parts, { '.sim-view progress': {}, '.sim-status': {} });
    } });
    root.querySelector = (sel) => root.parts[sel] ?? null;
    return root;
  }
  const sim = { system: 'martingale', play: 'basic', ratio: 20, sessions: 2000, hands: 100, result: null, running: false };

  it('counts progress without rebuilding the screen, so Cancel stays put', () => {
    const root = fakeRoot();
    const game = createGame(withRules(RULES));
    const ui = { view: 'sim', sim: { ...sim } };
    render(root, game, { ui });
    root.parts['.sim-scroll'].scrollTop = 80;
    ui.sim.running = true;
    render(root, game, { ui });
    expect(root.parts['.sim-scroll'].scrollTop).toBe(80);
    const { rebuilds } = root;
    ui.sim.progress = 640;
    render(root, game, { ui });
    expect(root.rebuilds).toBe(rebuilds);
    expect(root.parts['.sim-view progress'].value).toBe(640);
    expect(root.parts['.sim-status'].textContent).toBe('Completed 640 of 2000 sessions…');
    ui.sim.running = false; // cancelled
    render(root, game, { ui });
    expect(root.rebuilds).toBe(rebuilds + 1);
  });

  it('starts a different screen at the top', () => {
    const root = fakeRoot();
    const game = createGame(withRules(RULES));
    render(root, game, { ui: { view: 'sim', sim: { ...sim } } });
    root.parts['.sim-scroll'].scrollTop = 80;
    render(root, game, { ui: { view: 'train', train: { tab: 'stats' } }, stats: emptyStats() });
    expect(root.parts['.sim-scroll'].scrollTop).toBe(0);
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

  it('in the note after taking insurance', () => {
    const hand = ['TS', 'AH', '6D', '9C'];
    const note = (ev, pTen, saved) => draw(hand, { saved, ui: { deviation: { kind: 'insurance', ev, pTen, stakeCents: 250 } } });
    expect(note(-0.25, 0.25)).toContain('From the cards seen, the hole card is a ten 25%');
    expect(note(0.2, 0.4)).toContain('slightly favourable');
    for (const [ev, pTen] of [[-0.25, 0.25], [0.2, 0.4]]) { // the same full-shoe figures either way
      const hidden = note(ev, pTen, { countQuiz: true });
      expect(hidden).toContain('Normally the hole card is a ten 31% of the time');
      expect(hidden).toContain('about 8¢ per $1 insured (≈ $0.19 here)');
      expect(hidden).not.toMatch(/cards seen|favourable/);
    }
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
