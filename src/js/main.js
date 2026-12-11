import '../styles/styles.css';
import { AudioEngine } from './audio/engine.js';
import { MAX_FREQUENCY, UI_IDLE_MS } from './config.js';
import { SpectrumProcessor } from './dsp/spectrum.js';
import { isIOS, isStandalone } from './lib/platform.js';
import { createSettings, SETTING_DEFS } from './lib/settings.js';
import { Renderer } from './render/renderer.js';
import { createDeviceSelect } from './ui/device-select.js';
import { createFullscreen } from './ui/fullscreen.js';
import { createIdleUi } from './ui/idle-ui.js';
import { createSettingsPanel } from './ui/settings-panel.js';
import { createWakeLock } from './ui/wake-lock.js';

const $ = id => document.getElementById(id);

const app = $('app');
const stage = $('stage');
const startButton = $('start');
const toggleButton = $('toggle');
const toggleLabel = $('toggle-label');
const message = $('message');

const settings = createSettings();
const engine = new AudioEngine();
const processor = new SpectrumProcessor();
const renderer = new Renderer(stage);
const wakeLock = createWakeLock();

// ─── Rendering ──────────────────────────────────────────────────────────────

let frameId = 0;
let lastTime = 0;

function render(now = performance.now()) {
  const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  processor.update(engine.read(), dt, settings.values, engine.binsBelow(MAX_FREQUENCY));
  renderer.draw(processor.norms, processor.peaks, settings.values, now / 1000, processor.tempo, processor.beat);
}

// Animate while listening, and also while idle for styles that move on their own (the orb keeps turning).
// Styles that are alive even in silence (the face, the sleeping van, the wobbling blob) keep animating while idle.
const IDLE_ANIMATED = new Set(['orb', 'van', 'goo']);
const wantsFrames = () => engine.running || IDLE_ANIMATED.has(settings.values.style);

function animate() {
  if (!frameId && wantsFrames()) frameId = requestAnimationFrame(loop);
}

function halt() {
  cancelAnimationFrame(frameId);
  frameId = 0;
}

function loop(now) {
  frameId = 0;
  render(now);
  animate();
}

// Otherwise (idle, static style) redraw only when something changes, no animation loop.
// The style is mirrored onto the page so the CSS can adapt (the orb's face needs the intro out of the way).
// The style can be preselected with the URL hash (https://spectrum.teelmo.info#van); the hash follows the chosen style.
const styles = SETTING_DEFS.find(def => def.key === 'style').options.map(option => option.value);
const applyHash = () => {
  const style = location.hash.slice(1).toLowerCase();
  if (styles.includes(style)) settings.set('style', style);
};
const syncHash = () => history.replaceState(null, '', `#${settings.values.style}`);
applyHash();
app.dataset.style = settings.values.style;
syncHash();
addEventListener('hashchange', applyHash);
settings.subscribe(() => {
  app.dataset.style = settings.values.style;
  syncHash();
  if (!engine.running) render();
  animate();
});
renderer.onResize = () => render();

// ─── State ──────────────────────────────────────────────────────────────────

const setState = state => {
  app.dataset.state = state;
  toggleLabel.textContent = state === 'running' ? 'Stop' : 'Start';
  toggleButton.setAttribute('aria-pressed', String(state === 'running'));
};

function describeError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was blocked. Allow it for this site in the browser settings, then try again.';
    case 'NotFoundError':
      return 'No microphone was found.';
    case 'NotReadableError':
      return 'The microphone is in use by another app.';
    default:
      return error?.message || 'Could not start the microphone.';
  }
}

async function start() {
  if (app.dataset.state !== 'idle') return;
  setState('starting');
  message.textContent = '';
  try {
    await engine.start(devices.deviceId);
    await devices.refresh(); // input names only become available after permission was granted
    processor.reset();
    lastTime = performance.now();
    setState('running');
    wakeLock.enable();
    animate();
    idle.wake();
  } catch (error) {
    setState('idle');
    message.textContent = describeError(error);
  }
}

function stop(reason = '') {
  halt();
  engine.stop();
  wakeLock.disable();
  processor.reset();
  setState('idle');
  message.textContent = reason;
  render();
  animate();
  idle.wake();
}

engine.onEnded = () => stop('The microphone was disconnected.');

// ─── UI ─────────────────────────────────────────────────────────────────────

const panel = createSettingsPanel({
  settings,
  panel: $('panel'),
  container: $('settings'),
  toggleButton: $('settings-toggle'),
  resetButton: $('reset'),
  onChange: () => idle.wake()
});

const idle = createIdleUi({ app, delay: UI_IDLE_MS, isHeld: () => panel.isOpen || app.dataset.state !== 'running' });

const devices = createDeviceSelect({
  select: $('input-device'),
  onChange: () => {
    // Switch the live input: the old stream must be released before the new one opens.
    if (app.dataset.state === 'running') {
      halt();
      engine.stop();
      setState('idle');
      start();
    }
  }
});

const fullscreenButton = $('fullscreen');
const fullscreen = createFullscreen(app, active => {
  fullscreenButton.setAttribute('aria-pressed', String(active));
  $('fullscreen-label').textContent = active ? 'Exit full screen' : 'Full screen';
  app.dataset.fullscreen = active;
});
fullscreenButton.hidden = !fullscreen.supported;
fullscreenButton.addEventListener('click', () => fullscreen.toggle());

$('install-hint').hidden = !(isIOS && !isStandalone);

startButton.addEventListener('click', start);
toggleButton.addEventListener('click', () => (app.dataset.state === 'running' ? stop() : start()));

// Touch/pen: tap the visualiser to dismiss the settings panel, or to show/hide the controls.
stage.addEventListener('pointerup', event => {
  if (event.pointerType === 'mouse') return;
  if (panel.isOpen) panel.close();
  else idle.toggle();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && panel.isOpen) panel.close();
  if (event.key === 'f' && !event.metaKey && !event.ctrlKey && !event.altKey && event.target.tagName !== 'SELECT') fullscreen.toggle();
});

// iOS suspends audio when the page is hidden or interrupted; bring it back on return.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') engine.resume();
});

setState('idle');
render();
animate();
