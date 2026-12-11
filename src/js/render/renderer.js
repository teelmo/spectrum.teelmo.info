import { PEAK_CAP_HEIGHT, PEAK_MIN_NORM } from '../config.js';
import { softAmount, soften } from '../lib/colors.js';
import { Goo } from './goo.js';
import { LedPanel } from './led.js';
import { Orb } from './orb.js';
import { Van } from './van.js';

const MAX_PIXEL_RATIO = 2;

// The wave is drawn as overlapping curved strands: ripple length (px), phase offset, drift (rad/s), share of the lobe height, stroke alpha/width.
const WAVE_STRANDS = [
  { length: 15, phase: 0, drift: 3, scale: 1, line: 0.95, width: 1.6, fill: 0.12 },
  { length: 21, phase: 1.7, drift: -2.4, scale: 0.78, line: 0.6, width: 1.2, fill: 0 },
  { length: 29, phase: 3.1, drift: 1.8, scale: 0.55, line: 0.45, width: 1.2, fill: 0 }
];
const WAVE_SAMPLE_PX = 2;
// Raising band levels to this power suppresses quiet bands, so energy forms separate lobes instead of one blocky outline.
const WAVE_EXPAND = 1.7;

/** Draws the spectrum onto a canvas, crisp on retina/iPad displays. Styles: "wave", "bars", "orb", "led", "van" and "goo". */
export class Renderer {
  #canvas;
  #ctx;
  #palette;
  #basePalette;
  #softness = 0;
  #background;
  #gradients = new Map();
  #orb = new Orb();
  #led = new LedPanel();
  #van = new Van();
  #goo = new Goo();
  #width = 0;
  #height = 0;
  #envelope = new Float32Array(512);
  #scratch = new Float32Array(512);
  #xs = new Float32Array(0);
  #distance = new Float32Array(0);
  #amp = new Float32Array(0);
  #ghost = new Float32Array(0);

  /** Called after the canvas was resized so the owner can redraw. */
  onResize = () => {};

  constructor(canvas) {
    this.#canvas = canvas;
    // alpha: false lets the browser skip compositing the canvas against the page.
    this.#ctx = canvas.getContext('2d', { alpha: false });
    ({ palette: this.#palette, background: this.#background } = readTheme());
    this.#basePalette = this.#palette;
    new ResizeObserver(() => {
      this.#resize();
      this.onResize();
    }).observe(canvas);
    this.#resize();
  }

  #resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    this.#width = this.#canvas.clientWidth;
    this.#height = this.#canvas.clientHeight;
    this.#canvas.width = Math.round(this.#width * ratio);
    this.#canvas.height = Math.round(this.#height * ratio);
    // Draw in CSS pixels; the transform scales to device pixels.
    this.#ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#gradients.clear();
  }

  /**
   * @param {Float32Array} norms bar/wave heights 0-1
   * @param {Float32Array} peaks peak levels 0-1
   * @param {object} s current settings
   * @param {number} time seconds, drives the drifting ripples
   * @param {import('../dsp/tempo.js').TempoTracker} tempo shared beat and tempo tracker
   * @param {boolean} beat true when a beat was detected in this frame
   */
  draw(norms, peaks, s, time, tempo, beat) {
    const ctx = this.#ctx;
    const amount = softAmount(s);
    if (amount !== this.#softness) {
      // Colour mode changed: soften (or restore) the palette and drop the gradients built from it.
      this.#softness = amount;
      this.#palette = this.#basePalette.map(color => soften(color, amount));
      this.#gradients.clear();
    }
    ctx.globalCompositeOperation = 'source-over';
    // The orb clears (and fades) the canvas itself, to make trails.
    if (s.style !== 'orb') {
      ctx.fillStyle = this.#background;
      ctx.fillRect(0, 0, this.#width, this.#height);
    }

    if (s.style === 'bars') this.#drawBars(norms, peaks, s, tempo.pulse);
    else if (s.style === 'led') this.#led.draw(this.#ctx, this.#width, this.#height, this.#background, norms, peaks, s, tempo.pulse);
    else if (s.style === 'goo') this.#goo.draw(this.#ctx, this.#width, this.#height, norms, s, time, tempo, beat);
    else if (s.style === 'van') this.#van.draw(this.#ctx, this.#width, this.#height, norms, s, time, tempo, beat);
    else if (s.style === 'orb') this.#orb.draw(this.#ctx, this.#width, this.#height, this.#background, norms, s, time, tempo, beat);
    else this.#drawWave(norms, peaks, s, time);
  }

  // ─── Wave ─────────────────────────────────────────────────────────────────

  // Mirrored like the bars: bass in the middle (cyan), treble at both edges (magenta), and above/below a centre line.
  // The lobe heights are the real spectrum; the ripples inside them are decoration that drifts with time.
  #drawWave(norms, peaks, s, time) {
    const ctx = this.#ctx;
    const w = this.#width;
    const baseline = this.#height / 2;
    const maxHalf = (this.#height * s.maxbar) / 2;
    const count = Math.ceil(w / WAVE_SAMPLE_PX) + 1;
    if (this.#xs.length !== count) {
      this.#xs = new Float32Array(count);
      this.#distance = new Float32Array(count);
      this.#amp = new Float32Array(count);
      this.#ghost = new Float32Array(count);
      for (let k = 0; k < count; k++) {
        this.#xs[k] = k * WAVE_SAMPLE_PX;
        this.#distance[k] = Math.abs(this.#xs[k] - w / 2);
      }
    }
    const xs = this.#xs;
    const distance = this.#distance;
    const amp = this.#amp;
    const ghost = this.#ghost;
    this.#sample(norms, amp, maxHalf);
    this.#sample(peaks, ghost, maxHalf);

    // Rectified ripples give arches pointing away from the centre line, like the loops of a drawn waveform. Measured from the centre, so they drift outward on both sides.
    const arch = (strand, k) => amp[k] * strand.scale * Math.abs(Math.sin((Math.PI * distance[k]) / strand.length + strand.phase + time * strand.drift)) ** 0.85;
    const trace = (strand, sign) => {
      ctx.moveTo(0, baseline);
      for (let k = 0; k < count; k++) ctx.lineTo(xs[k], baseline + sign * arch(strand, k));
    };

    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';

    // Falling peaks as a faint, smooth ghost outline.
    ctx.strokeStyle = this.#gradient(0.28);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const sign of [-1, 1]) {
      ctx.moveTo(0, baseline);
      for (let k = 0; k < count; k++) ctx.lineTo(xs[k], baseline + sign * ghost[k]);
    }
    ctx.stroke();

    for (const [index, strand] of WAVE_STRANDS.entries()) {
      if (strand.fill > 0) {
        ctx.beginPath();
        trace(strand, -1);
        for (let k = count - 1; k >= 0; k--) ctx.lineTo(xs[k], baseline + arch(strand, k));
        ctx.closePath();
        ctx.fillStyle = this.#gradient(strand.fill);
        ctx.fill();
      }

      ctx.beginPath();
      trace(strand, -1);
      trace(strand, 1);
      if (index === 0) {
        // Soft halo: a wide faint stroke under the crisp one (much cheaper than shadowBlur on iPad).
        ctx.strokeStyle = this.#gradient(0.12);
        ctx.lineWidth = 8;
        ctx.stroke();
      }
      ctx.strokeStyle = this.#gradient(strand.line);
      ctx.lineWidth = strand.width;
      ctx.stroke();
    }

    // The thin bright centre line the lobes grow from.
    ctx.strokeStyle = this.#gradient(0.85);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, baseline);
    ctx.lineTo(w, baseline);
    ctx.stroke();
  }

  // Turns band levels into a smooth, tapered curve of pixel heights sampled every few pixels.
  #sample(levels, out, maxHalf) {
    const n = levels.length;
    const env = this.#envelope;
    for (let i = 0; i < n; i++) env[i] = levels[i] ** WAVE_EXPAND;
    this.#blur(env, n);
    this.#blur(env, n);

    const half = this.#width / 2;
    const step = half / n; // px per band, measured outward from the centre
    const edge = half * 0.16;
    const distance = this.#distance;
    for (let k = 0; k < out.length; k++) {
      const d = distance[k];
      const u = Math.min(n - 1, Math.max(0, d / step - 0.5));
      const i = Math.min(Math.floor(u), n - 2);
      const f = u - i;
      // Cosine ease between band centres: rounded lobes instead of a polygon.
      const e = env[i] + (env[i + 1] - env[i]) * (0.5 - 0.5 * Math.cos(Math.PI * f));
      // Both outer ends taper to the centre line.
      const t = Math.min(1, Math.max(0, (half - d) / edge));
      out[k] = e * maxHalf * t * t * (3 - 2 * t);
    }
  }

  // 3-tap blur in place.
  #blur(values, n) {
    const out = this.#scratch;
    for (let i = 0; i < n; i++) out[i] = (values[Math.max(0, i - 1)] + values[i] * 2 + values[Math.min(n - 1, i + 1)]) / 4;
    values.set(out.subarray(0, n));
  }

  // ─── Bars ─────────────────────────────────────────────────────────────────

  // Bass in the middle (cyan), treble at both edges (magenta). Each bar fades from a bright tip to its root.
  // `pulse` is 1 on a beat and falls to 0: every beat makes the bars swell and flash.
  #drawBars(norms, peaks, s, pulse) {
    const ctx = this.#ctx;
    const w = this.#width;
    const bands = norms.length;
    const gap = s.bars > 80 ? 2 : 3;
    const barW = Math.max(1, (w - gap * (s.bars - 1)) / s.bars);
    const radius = Math.min(3, barW / 2);
    const maxHalf = (this.#height * s.maxbar) / 2;
    const baseline = this.#height / 2;
    const centre = w / 2;
    const xRight = i => centre + i * (barW + gap) + gap / 2;
    const xLeft = i => centre - (i + 1) * (barW + gap) + gap / 2;
    const swell = 1 + 0.25 * pulse;

    for (let i = 0; i < bands; i++) {
      const norm = Math.min(1, norms[i] * swell);
      const half = Math.max(2, norm * maxHalf);
      const top = baseline - half;
      const color = this.#colorAt((i + 0.5) / bands);

      const gradient = ctx.createLinearGradient(0, top, 0, baseline + half);
      const tip = rgba(color, Math.min(1, 0.55 + norm * 0.45 + 0.3 * pulse));
      const root = rgba(color, 0.12);
      gradient.addColorStop(0, tip);
      gradient.addColorStop(0.5, root);
      gradient.addColorStop(1, tip);
      ctx.fillStyle = gradient;

      // One path, one fill: both sides, upper and lower halves.
      ctx.beginPath();
      for (const x of [xRight(i), xLeft(i)]) {
        ctx.roundRect(x, top, barW, half, radius);
        ctx.roundRect(x, baseline, barW, half, radius);
      }
      ctx.fill();
    }

    // Peak caps, batched into a single path and coloured by position with one mirrored gradient.
    ctx.fillStyle = this.#gradient(0.95);
    ctx.beginPath();
    for (let i = 0; i < bands; i++) {
      if (peaks[i] <= PEAK_MIN_NORM) continue;
      const peak = peaks[i] * maxHalf;
      for (const x of [xRight(i), xLeft(i)]) {
        ctx.roundRect(x, baseline - peak - PEAK_CAP_HEIGHT, barW, PEAK_CAP_HEIGHT, radius);
        ctx.roundRect(x, baseline + peak, barW, PEAK_CAP_HEIGHT, radius);
      }
    }
    ctx.fill();
  }

  // ─── Colour helpers ───────────────────────────────────────────────────────

  /** Palette colour for t in 0-1 (0 = first stop, 1 = last), linearly blended. */
  #colorAt(t) {
    const position = Math.min(1, Math.max(0, t)) * (this.#palette.length - 1);
    const i = Math.min(Math.floor(position), this.#palette.length - 2);
    const f = position - i;
    return this.#palette[i].map((c, k) => c + (this.#palette[i + 1][k] - c) * f);
  }

  /** Horizontal gradient across the canvas, cached until the next resize: bass colour in the centre, treble colour at both edges. */
  #gradient(alpha) {
    let gradient = this.#gradients.get(alpha);
    if (!gradient) {
      gradient = this.#ctx.createLinearGradient(0, 0, this.#width, 0);
      const stops = 8;
      for (let k = 0; k <= stops; k++) {
        const p = k / stops;
        gradient.addColorStop(p, rgba(this.#colorAt(Math.abs(p * 2 - 1)), alpha));
      }
      this.#gradients.set(alpha, gradient);
    }
    return gradient;
  }
}

// Colours come from the CSS design tokens so there is one place to restyle the app.
function readTheme() {
  const style = getComputedStyle(document.documentElement);
  const triple = name =>
    style
      .getPropertyValue(name)
      .trim()
      .split(/[\s,]+/)
      .map(Number);
  return {
    background: style.getPropertyValue('--color-bg').trim(),
    palette: [1, 2, 3, 4].map(n => triple(`--color-spectrum-${n}-rgb`))
  };
}

const rgba = ([r, g, b], alpha) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
