/**
 * Auto-hiding controls. Touch: tap the visualiser to show/hide. Mouse: move to reveal, hides after a pause.
 * The controls stay put while `isHeld()` is true (settings panel open, nothing running).
 */
export function createIdleUi({ app, delay, isHeld }) {
  let timer = 0;

  const set = visible => {
    app.dataset.ui = visible ? 'visible' : 'hidden';
  };

  function wake() {
    set(true);
    clearTimeout(timer);
    if (!isHeld()) timer = setTimeout(() => set(false), delay);
  }

  function toggle() {
    if (app.dataset.ui === 'visible') {
      clearTimeout(timer);
      set(false);
    } else {
      wake();
    }
  }

  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') wake();
  });
  document.addEventListener('keydown', wake);
  app.addEventListener('focusin', wake);

  return { wake, toggle };
}
