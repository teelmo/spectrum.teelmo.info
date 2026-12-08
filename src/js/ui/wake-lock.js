/**
 * Keeps the screen awake while listening, so the iPad does not dim and lock in front of the audience.
 * The browser releases the lock whenever the page is hidden, so it is re-acquired on return.
 */
export function createWakeLock() {
  let sentinel = null;
  let wanted = false;

  async function acquire() {
    if (!wanted || sentinel || !('wakeLock' in navigator)) return;
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
      });
    } catch {
      // Denied (e.g. low power mode): the screen may sleep, which is acceptable.
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') acquire();
  });

  return {
    enable() {
      wanted = true;
      acquire();
    },
    disable() {
      wanted = false;
      sentinel?.release();
      sentinel = null;
    }
  };
}
