import { registerSW } from 'virtual:pwa-register';

/** Reload this long (ms) after asking for an update, even if the new version never reports in. */
const UPDATE_TIMEOUT = 5000;

/** Updates wait for an explicit click between hands; no mid-round reload. */
export function setupPwa(state, refresh) {
  let worker; // the service worker registration
  const update = registerSW({
    immediate: true,
    // First install only: flash a brief "ready for offline" toast, then hide it.
    onOfflineReady() {
      state.ready = true;
      state.readyToast = true;
      refresh();
      setTimeout(() => { state.readyToast = false; refresh(); }, 4000);
    },
    onNeedRefresh() { state.updateAvailable = true; refresh(); },
    onRegisterError() { state.error = true; refresh(); },
    onRegisteredSW(_url, registration) {
      worker = registration;
      if (registration?.active) { state.ready = true; refresh(); }
      const check = () => registration?.update().catch(() => {});
      // For the Settings button: what the check found (see UPDATE_STATUS in render.js).
      state.check = async () => {
        if (!registration) return 'unavailable';
        try { await registration.update(); } catch { return 'failed'; }
        return registration.installing || registration.waiting ? 'found' : 'current';
      };
      window.addEventListener('online', check);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    },
  });
  // The plugin reloads only if the page was already running under a service worker
  // when it opened, which is never true on a first visit. The table stays locked
  // until the reload (progress is saved by then), so make sure one always comes.
  state.update = async () => {
    const reload = () => window.location.reload();
    const next = worker?.waiting;
    next?.addEventListener('statechange', () => { if (next.state === 'activated') reload(); });
    await update(true);
    setTimeout(reload, next ? UPDATE_TIMEOUT : 0);
  };
}
