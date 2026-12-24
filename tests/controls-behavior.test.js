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
  const click = (action, value) => listeners.click({ target: { closest: () => ({ dataset: { action, value } }) } });
  const select = (action, value) => listeners.change({ target: { closest: () => ({ dataset: { action }, value }) } });
  return { game, options, click, select, ui: options.ui };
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
