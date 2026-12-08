import { PEAK_FALL_PER_SECOND, TREBLE_GAIN_MAX } from '../config.js';
import { TempoTracker } from './tempo.js';

/**
 * Turns raw FFT bins into per-bar heights and falling peak levels.
 * Bands are mirrored left/right around the centre, so the `bars` setting / 2 bands are computed.
 */
export class SpectrumProcessor {
  #bands = 0;
  #minBin = -1;
  #binCount = 0;
  #ranges = new Int32Array(0);
  #smoothed = new Float32Array(0);
  #time = 0;

  /** Normalised bar heights (0-1), smoothed. */
  norms = new Float32Array(0);
  /** Normalised peak cap levels (0-1), snapping up instantly and falling slowly. */
  peaks = new Float32Array(0);
  /** Beat and tempo of the bass, shared by all styles. */
  tempo = new TempoTracker();
  /** True for the one update in which a beat was detected. */
  beat = false;

  get bands() {
    return this.#bands;
  }

  /**
   * @param {Uint8Array|null} bins raw FFT data, or null while idle
   * @param {number} dt seconds since the previous call
   * @param {object} s current settings
   * @param {number} topBin number of bins to use, counted from the lowest (caps the displayed frequency range)
   */
  update(bins, dt, s, topBin) {
    const bands = bandCount(s);
    this.#configure(bands, s.minbin, topBin || bins?.length || this.#binCount);
    this.#time += dt;

    if (!bins) {
      this.norms.fill(0);
      this.peaks.fill(0);
      this.#smoothed.fill(0);
      this.beat = this.tempo.update(0, dt, this.#time);
      return;
    }

    // Frame-rate independent smoothing: same feel at 60 Hz and on 120 Hz ProMotion iPads.
    const keep = s.smooth ** (dt * 60);
    const fall = PEAK_FALL_PER_SECOND * dt;

    for (let i = 0; i < bands; i++) {
      const avg = this.#average(bins, i);
      // Bands are spaced logarithmically, so a linear rise across them is an even gain-per-octave tilt.
      const gain = 1 + s.treble * TREBLE_GAIN_MAX * ((i + 0.5) / bands);
      this.#smoothed[i] = this.#smoothed[i] * keep + avg * (1 - keep);
      this.norms[i] = normalise(this.#smoothed[i], s, gain);

      const raw = normalise(avg, s, gain);
      this.peaks[i] = raw > this.peaks[i] ? raw : Math.max(0, this.peaks[i] - fall);
    }
    this.beat = this.tempo.update(this.#bassLevel(), dt, this.#time);
  }

  // Kicks and bass lines: the louder of the two lowest groups of bands.
  #bassLevel() {
    const n = this.norms.length;
    let bass = 0;
    for (const [start, end] of [
      [0, 0.08],
      [0.08, 0.2]
    ]) {
      const from = Math.min(n - 1, Math.floor(start * n));
      const to = Math.max(from + 1, Math.floor(end * n));
      let sum = 0;
      let max = 0;
      for (let i = from; i < to; i++) {
        sum += this.norms[i];
        max = Math.max(max, this.norms[i]);
      }
      bass = Math.max(bass, (sum / (to - from)) * 0.6 + max * 0.4);
    }
    return bass;
  }

  /** Clears the smoothing/peak history (used when starting/stopping). */
  reset() {
    this.norms.fill(0);
    this.peaks.fill(0);
    this.#smoothed.fill(0);
  }

  #average(bins, band) {
    let sum = 0;
    const lo = this.#ranges[band * 2];
    const hi = this.#ranges[band * 2 + 1];
    for (let b = lo; b <= hi; b++) sum += bins[b];
    return sum / (hi - lo + 1);
  }

  // Maps bars onto FFT bins logarithmically, so bass/mids get more bars than treble.
  #configure(bands, minBin, binCount) {
    if (bands === this.#bands && minBin === this.#minBin && binCount === this.#binCount) return;
    this.#bands = bands;
    this.#minBin = minBin;
    this.#binCount = binCount;
    this.#ranges = new Int32Array(bands * 2);
    this.#smoothed = new Float32Array(bands);
    this.norms = new Float32Array(bands);
    this.peaks = new Float32Array(bands);

    const span = binCount - minBin;
    const curve = t => (binCount ** t - 1) / (binCount - 1);
    for (let i = 0; i < bands; i++) {
      const lo = minBin + Math.floor(span * curve(i / bands));
      const hi = minBin + Math.ceil(span * curve((i + 1) / bands));
      this.#ranges[i * 2] = Math.min(lo, binCount - 1);
      this.#ranges[i * 2 + 1] = Math.min(Math.max(hi, lo), binCount - 1);
    }
  }
}

// Both styles mirror left/right around the centre, so each side gets half of the bars.
export const bandCount = s => Math.floor(s.bars / 2);

// Subtract the noise floor, rescale the rest to 0-1 and apply sensitivity.
function normalise(value, { noise, sens }, gain) {
  const signal = Math.max(0, value - noise) / (255 - noise);
  return Math.min(signal * sens * gain, 1);
}
