/**
 * install.js — the in-app "install this app" hint.
 *
 * Two platforms, two mechanisms:
 *  - Android / desktop Chromium fire `beforeinstallprompt`. We hold on to it and
 *    show our own Install button, which opens the browser's install dialog.
 *  - iOS has no install API at all, so we show the manual steps
 *    (Share → Add to Home Screen) instead.
 * Nothing is shown when the app is already running installed (standalone), or
 * on a browser that offers neither (e.g. Firefox on Android).
 *
 * State lives on a plain object (options.install) that render.js reads:
 *   { installed, ios, canPrompt, prompt() }
 */

/** True on iPhone / iPod / iPad, including iPadOS, which reports itself as a Mac. */
export function isIOS({ userAgent = '', maxTouchPoints = 0 } = {}) {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** True when the page is running as an installed app rather than in a browser tab. */
export function isStandalone(win = globalThis) {
  try {
    if (win.navigator?.standalone === true) return true; // iOS home-screen app
    return ['standalone', 'fullscreen', 'minimal-ui'].some(
      (mode) => win.matchMedia?.(`(display-mode: ${mode})`).matches,
    );
  } catch {
    return false;
  }
}

/**
 * Which install hint to offer, if any: 'prompt' (our Install button),
 * 'ios' (the Share → Add to Home Screen steps) or null.
 */
export function installHintKind(install) {
  if (!install || install.installed) return null;
  if (install.canPrompt) return 'prompt';
  if (install.ios) return 'ios';
  return null;
}

/** Fill `state` from the browser and keep it current; `refresh` re-renders. */
export function setupInstall(state, refresh, win = globalThis) {
  const nav = win.navigator ?? {};
  state.installed = isStandalone(win);
  state.ios = isIOS({ userAgent: nav.userAgent, maxTouchPoints: nav.maxTouchPoints });
  state.canPrompt = false;
  let deferred = null;

  state.prompt = async () => {
    if (!deferred) return;
    const event = deferred;
    deferred = null; // a prompt event can only be used once
    state.canPrompt = false;
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice?.outcome === 'accepted') state.installed = true;
    } catch {
      /* dismissed or unsupported: the browser may fire a fresh event later */
    }
    refresh();
  };

  win.addEventListener?.('beforeinstallprompt', (event) => {
    event.preventDefault(); // hide Chrome's own mini-infobar; we show our button instead
    deferred = event;
    state.canPrompt = !state.installed;
    refresh();
  });
  win.addEventListener?.('appinstalled', () => {
    deferred = null;
    state.canPrompt = false;
    state.installed = true;
    refresh();
  });
}
