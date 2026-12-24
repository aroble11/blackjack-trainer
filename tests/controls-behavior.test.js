import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/ui/render.js', () => ({ render: vi.fn() }));
vi.mock('../src/assets/sound.js', () => ({
  sound: { deal: vi.fn(), chip: vi.fn(), shuffle: vi.fn(), win: vi.fn(), lose: vi.fn(), push: vi.fn() },
  unlockAudio: vi.fn(), setMuted: vi.fn(),
}));
let swOptions;
vi.mock('virtual:pwa-register', () => ({ registerSW: (options) => { swOptions = options; return vi.fn(); } }));
import { mount } from '../src/ui/controls.js';
import { sound } from '../src/assets/sound.js';
import { setupPwa } from '../src/pwa.js';
import { createGame, Phase } from '../src/engine/game.js';
import { parseCards } from '../src/engine/cards.js';
import { countFromShoe } from '../src/teaching/counting.js';
import { normalizeSettings, QUIZ_EVERY } from '../src/persistence/settings.js';
import { withRules } from './helpers/rules.js';

function table(cards, { saved = {}, rules = withRules(), ...options } = {}) {
  const listeners = {};
  const root = { addEventListener: (name, fn) => { listeners[name] = fn; }, querySelector: () => null };
  const game = createGame(rules, { cards: parseCards([...cards, ...Array(60).fill('9C')]) });
  Object.assign(options, { settings: normalizeSettings(saved, rules, []) });
  mount(root, game, options);
  const tap = (action, value) => listeners.click({ target: { closest: () => ({ dataset: { action, value } }) } });
  const click = (action, value) => { vi.advanceTimersByTime(500); tap(action, value); }; // at a human pace
  const select = (action, value) => listeners.change({ target: { closest: () => ({ dataset: { action }, value }) } });
  return { game, options, tap, click, select, ui: options.ui };
}

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the result sound follows the money', () => {
  const only = (name) => ['win', 'lose', 'push'].forEach((s) => expect(sound[s]).toHaveBeenCalledTimes(s === name ? 1 : 0));

  it('plays the push sound when split hands cancel out', () => {
    // 8,8 vs 18: split into 8,A = 19 (wins) and 8,9 = 17 (loses).
    const { game, click } = table(['8S', 'TH', '8D', '8C', 'AS', '9S']);
    click('chip', '500'); click('deal'); click('split'); click('stand'); click('stand');
    vi.runAllTimers();
    expect(game.playerHands.map((h) => h.outcome)).toEqual(['win', 'lose']);
    only('push');
  });

  it('plays the push sound when insurance covers the loss', () => {
    const { game, click } = table(['TS', 'AH', '9D', 'KC'], { rules: withRules({ player: { insuranceAllowed: true } }) });
    click('chip', '1000'); click('deal'); click('takeInsurance');
    vi.runAllTimers();
    expect(game.playerHands[0].outcome).toBe('lose');
    only('push');
  });

  it('still plays the losing sound for a plain loss', () => {
    const { click } = table(['TS', '6H', '7D', 'KC', '5S']);
    click('chip', '500'); click('deal'); click('stand');
    vi.runAllTimers();
    only('lose');
  });
});

describe('a double-tap never plays a hand that just came up', () => {
  const cardsOf = (game, i = 0) => game.playerHands[i].cards.length;

  it('after Deal: the second tap is ignored, a later one counts', () => {
    const { game, tap, click } = table(['5S', '6H', '4D', 'KC']);
    click('chip', '500'); click('deal');
    vi.advanceTimersByTime(300);
    tap('hit');
    tap('double');
    expect(cardsOf(game)).toBe(2);
    expect(game.playerHands[0].stakeCents).toBe(500);
    tap('hint'); // only decisions wait
    expect(sound.chip).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(150);
    tap('hit');
    expect(cardsOf(game)).toBe(3);
  });

  it('after Rebet & deal, and leaves the stats alone', () => {
    const { game, options, tap, click } = table(['TS', '6H', '7D', 'KC', '5S', '9S', '3C', '6S', 'KD']);
    click('chip', '500'); click('deal'); click('stand');
    vi.runAllTimers();
    click('rebet');
    tap('double');
    expect(game.phase).toBe(Phase.PlayerTurn);
    expect(cardsOf(game)).toBe(2);
    expect(options.stats.decisions).toBe(1); // the first round's stand
  });

  it('after Deal onto the insurance prompt, and after answering it', () => {
    const { game, tap, click } = table(['TS', 'AH', '6D', '9C'], { rules: withRules({ player: { insuranceAllowed: true } }) });
    click('chip', '500'); click('deal');
    tap('declineInsurance');
    expect(game.phase).toBe(Phase.Insurance);
    click('declineInsurance');
    tap('hit');
    expect(game.phase).toBe(Phase.PlayerTurn);
    expect(cardsOf(game)).toBe(2);
  });

  it('when play moves on to the next split hand', () => {
    const { game, tap, click } = table(['8S', '6H', '8D', 'TC', '3S', '2S']);
    click('chip', '500'); click('deal'); click('split'); click('stand');
    tap('stand');
    expect(game.activeHandIndex).toBe(1);
    expect(game.phase).toBe(Phase.PlayerTurn);
    click('stand');
    expect(game.phase).toBe(Phase.RoundOver);
  });

  it('but quick hits on the same hand all count', () => {
    const { game, tap, click } = table(['2S', '6H', '3D', 'KC', '2D', '4S']);
    click('chip', '500'); click('deal'); click('hit'); tap('hit');
    expect(cardsOf(game)).toBe(4);
  });
});

describe('between hands', () => {
  const ROUND = ['TS', '6H', '7D', 'KC', '5S'];
  const playRound = (t) => { t.click('chip', '500'); t.click('deal'); t.click('stand'); vi.runAllTimers(); };

  it('announces the new shoe when Rebet applies a deck change', () => {
    const t = table(ROUND);
    playRound(t);
    t.click('setDecks', '2');
    t.click('rebet');
    expect(t.ui.reshuffling).toBe(true);
    expect(sound.shuffle).toHaveBeenCalledOnce();
    expect(t.game.phase).toBe(Phase.Betting); // not dealt until the pause is over
    vi.advanceTimersByTime(2000);
    expect(t.ui.reshuffling).toBe(false);
    expect(t.game.shoe.numberOfDecks).toBe(2);
    expect(t.game.playerHands).toHaveLength(1);
  });

  it('grades an open count quiz against the system now selected', () => {
    const rules = withRules({ teaching: { showCardCounting: true, countingSystem: 'hi-lo' } });
    const t = table(ROUND, { saved: { countQuiz: true }, rules });
    playRound(t);
    t.ui.quizHands = QUIZ_EVERY;
    t.click('rebet');
    const hiLo = countFromShoe(t.game.shoe, 'hi-lo').running;
    const kevin = countFromShoe(t.game.shoe, 'kevin').running;
    expect(kevin).not.toBe(hiLo);
    expect(t.ui.quiz).toMatchObject({ system: 'hi-lo', answer: hiLo });
    t.select('selectCountSystem', 'kevin');
    expect(t.ui.quiz).toMatchObject({ system: 'kevin', answer: kevin });
    t.click('quizCheck');
    t.select('selectCountSystem', 'hi-lo');
    expect(t.ui.quiz).toMatchObject({ system: 'kevin', answer: kevin }); // already graded
  });
});

describe('Check for updates', () => {
  it.each([
    ['current', { check: async () => 'current' }],
    ['found', { check: async () => 'found' }],
    ['failed', { check: async () => { throw new Error('offline'); } }],
    ['unavailable', {}],
  ])('ends on "%s"', async (status, pwa) => {
    const { options, click } = table([], { pwa });
    click('checkUpdate');
    expect(options.pwa.checkStatus).toBe('checking');
    await vi.runAllTimersAsync();
    expect(options.pwa.checkStatus).toBe(status);
    click('openSettings'); // reopening Settings starts clean
    expect(options.pwa.checkStatus).toBeNull();
  });

  it('asks the service worker what it found', async () => {
    vi.stubGlobal('window', { addEventListener: vi.fn() });
    vi.stubGlobal('document', { addEventListener: vi.fn() });
    const state = {};
    setupPwa(state, vi.fn());
    const registration = { update: vi.fn(async () => {}) };
    swOptions.onRegisteredSW('sw.js', registration);
    expect(await state.check()).toBe('current');
    registration.installing = {};
    expect(await state.check()).toBe('found');
    registration.update.mockRejectedValueOnce(new Error('offline'));
    expect(await state.check()).toBe('failed');
  });
});

describe('Update app always ends in a reload', () => {
  function pwa(waiting) {
    const reload = vi.fn();
    vi.stubGlobal('window', { addEventListener: vi.fn(), location: { reload } });
    vi.stubGlobal('document', { addEventListener: vi.fn() });
    const state = {};
    setupPwa(state, vi.fn());
    swOptions.onRegisteredSW('sw.js', { waiting, update: vi.fn(async () => {}) });
    return { state, reload };
  }

  it('as soon as the new version takes over, even on a first visit', async () => {
    let changed;
    const waiting = { state: 'installed', addEventListener: (_name, fn) => { changed = fn; } };
    const { state, reload } = pwa(waiting);
    await state.update();
    waiting.state = 'activating'; changed();
    expect(reload).not.toHaveBeenCalled();
    waiting.state = 'activated'; changed();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('after a few seconds if the new version never reports in', async () => {
    const { state, reload } = pwa({ state: 'installed', addEventListener: vi.fn() });
    await state.update();
    vi.advanceTimersByTime(4000);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('right away if the new version has already taken over', async () => {
    const { state, reload } = pwa(null);
    await state.update();
    vi.advanceTimersByTime(0);
    expect(reload).toHaveBeenCalledOnce();
  });
});
