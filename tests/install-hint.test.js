import { describe, it, expect, vi } from 'vitest';
import { isIOS, isStandalone, installHintKind, setupInstall } from '../src/install.js';
import { createGame, setBet, deal } from '../src/engine/game.js';
import { parseCards } from '../src/engine/cards.js';
import { render } from '../src/ui/render.js';
import { normalizeSettings } from '../src/persistence/settings.js';
import { withRules } from './helpers/rules.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const IPAD_OS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

/** A stand-in for `window` with just what install.js touches. */
function fakeWindow({ userAgent = ANDROID, maxTouchPoints = 5, standalone = false, displayMode = 'browser' } = {}) {
  const listeners = {};
  return {
    navigator: { userAgent, maxTouchPoints, standalone },
    matchMedia: (q) => ({ matches: q === `(display-mode: ${displayMode})` }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fire: (type, event) => listeners[type]?.(event),
  };
}

function promptEvent(outcome = 'accepted') {
  return {
    preventDefault: vi.fn(),
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  };
}

describe('install detection', () => {
  it('recognises iPhone and iPadOS (which reports a Mac with touch), not Android or a real Mac', () => {
    expect(isIOS({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: IPAD_OS, maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: IPAD_OS, maxTouchPoints: 0 })).toBe(false);
    expect(isIOS({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe(false);
  });

  it('treats an iOS home-screen app or a standalone display mode as installed', () => {
    expect(isStandalone(fakeWindow({ userAgent: IPHONE, standalone: true }))).toBe(true);
    expect(isStandalone(fakeWindow({ displayMode: 'standalone' }))).toBe(true);
    expect(isStandalone(fakeWindow())).toBe(false);
  });

  it('picks the Install button over the iOS steps, and nothing once installed', () => {
    expect(installHintKind({ canPrompt: true })).toBe('prompt');
    expect(installHintKind({ ios: true })).toBe('ios');
    expect(installHintKind({ ios: true, installed: true })).toBe(null);
    expect(installHintKind({})).toBe(null);
    expect(installHintKind(undefined)).toBe(null);
  });
});

describe('setupInstall', () => {
  it('holds the browser install prompt and shows it from our button', async () => {
    const win = fakeWindow();
    const state = {};
    const refresh = vi.fn();
    setupInstall(state, refresh, win);
    expect(installHintKind(state)).toBe(null); // Android tab, no prompt yet

    const event = promptEvent('accepted');
    win.fire('beforeinstallprompt', event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(installHintKind(state)).toBe('prompt');

    await state.prompt();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(state.installed).toBe(true);
    expect(installHintKind(state)).toBe(null);
    expect(refresh).toHaveBeenCalled();
  });

  it('a declined prompt hides the button until the browser offers a fresh one', async () => {
    const win = fakeWindow();
    const state = {};
    setupInstall(state, () => {}, win);
    win.fire('beforeinstallprompt', promptEvent('dismissed'));
    await state.prompt();
    expect(state.installed).toBe(false);
    expect(installHintKind(state)).toBe(null);
    win.fire('beforeinstallprompt', promptEvent());
    expect(installHintKind(state)).toBe('prompt');
  });

  it('appinstalled (e.g. installed from the browser menu) clears the hint', () => {
    const win = fakeWindow();
    const state = {};
    setupInstall(state, () => {}, win);
    win.fire('beforeinstallprompt', promptEvent());
    win.fire('appinstalled');
    expect(installHintKind(state)).toBe(null);
  });

  it('offers the iOS steps in Safari, but nothing when already on the home screen', () => {
    const tab = {};
    setupInstall(tab, () => {}, fakeWindow({ userAgent: IPHONE }));
    expect(installHintKind(tab)).toBe('ios');
    const app = {};
    setupInstall(app, () => {}, fakeWindow({ userAgent: IPHONE, standalone: true }));
    expect(installHintKind(app)).toBe(null);
  });
});

describe('install hint UI', () => {
  const rules = () => withRules({});
  const html = (g, options) => {
    const root = { innerHTML: '' };
    render(root, g, { pwa: {}, ...options });
    return root.innerHTML;
  };
  const betting = () => createGame(rules());

  it('shows the Install button while betting when the browser can install', () => {
    const out = html(betting(), { install: { canPrompt: true }, settings: {} });
    expect(out).toContain('data-action="installApp"');
    expect(out).toContain('data-action="dismissInstallHint"');
  });

  it('shows the Share → Add to Home Screen steps on iOS', () => {
    const out = html(betting(), { install: { ios: true }, settings: {} });
    expect(out).toContain('install-hint');
    expect(out).toContain('Add to Home Screen');
    expect(out).not.toContain('data-action="installApp"');
  });

  it('stays hidden once installed, once dismissed, or mid-hand', () => {
    expect(html(betting(), { install: { ios: true, installed: true }, settings: {} })).not.toContain('install-hint');
    expect(html(betting(), { install: { ios: true }, settings: { installHintDismissed: true } })).not.toContain('install-hint');
    const g = createGame(rules(), { cards: parseCards(['TS', '7H', '6D', '9C', ...Array(40).fill('9C')]) });
    setBet(g, 1000);
    deal(g);
    expect(html(g, { install: { canPrompt: true }, settings: {} })).not.toContain('install-hint');
  });

  it('Settings → App still offers it after the bar is dismissed', () => {
    const settings = { installHintDismissed: true };
    const out = html(betting(), { install: { canPrompt: true }, settings, ui: { settingsShown: true } });
    expect(out).toContain('Install app');
    expect(out).toContain('data-action="installApp"');
    const ios = html(betting(), { install: { ios: true }, settings, ui: { settingsShown: true } });
    expect(ios).toContain('install-steps');
  });

  it('the dismissal is a saved setting that defaults to off', () => {
    const r = rules();
    expect(normalizeSettings({}, r, []).installHintDismissed).toBe(false);
    expect(normalizeSettings({ installHintDismissed: true }, r, []).installHintDismissed).toBe(true);
  });
});
