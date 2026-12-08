import { isStandalone } from '../lib/platform.js';

/**
 * Full screen via the Fullscreen API (standard + WebKit prefix, which iPadOS Safari still needs on some versions).
 * Not offered when the page is already launched from the home screen, or the browser has no support (iPhone).
 */
export function createFullscreen(element, onChange) {
  const request = element.requestFullscreen ?? element.webkitRequestFullscreen;
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  const supported = Boolean(request && exit) && !isStandalone;

  const active = () => Boolean(document.fullscreenElement ?? document.webkitFullscreenElement);
  const notify = () => onChange(active());
  document.addEventListener('fullscreenchange', notify);
  document.addEventListener('webkitfullscreenchange', notify);

  return {
    supported,
    get active() {
      return active();
    },
    async toggle() {
      if (!supported) return;
      try {
        if (active()) await exit.call(document);
        else await request.call(element, { navigationUI: 'hide' });
      } catch {
        // The browser refused (not triggered by a user gesture); nothing to recover.
      }
    }
  };
}
