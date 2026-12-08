// Beat and tempo tracking. Feed it the low-frequency level every frame: it spots beats (sudden rises in the bass),
// estimates the tempo from the gaps between them, and keeps a phase that stays locked to the beat while the music is steady.

const MIN_GAP = 0.27; // seconds: no two beats closer than this (about 220 BPM)
const MIN_LEVEL = 0.1; // quieter than this is not a beat
const BEATS_PER_BAR = 4;
// Tempo is folded into this range of beat lengths (seconds), so a double or half time pulse still gives the same BPM.
const PERIOD_MIN = 0.33;
const PERIOD_MAX = 0.75;
const HISTORY = 12;

export class TempoTracker {
  /** Seconds between beats at the estimated tempo. */
  period = 0.5;
  /** 0-1: how steady the beats are. Below about 0.5 treat the tempo as unknown. */
  confidence = 0;
  /** 1 on a downbeat (the first beat of a bar), 0.7 on other beats, then falling quickly to 0. */
  pulse = 0;
  /** Position inside the current beat, 0-1, locked to the detected beats while the music is steady. */
  phase = 0;
  /** Beats counted since start; the first beat of a bar has `beat % 4 === 0`. */
  beat = 0;

  #previous = 0;
  #fluxMean = 0;
  #lastBeat = -10;
  #intervals = [];

  get bpm() {
    return 60 / this.period;
  }

  /**
   * @param {number} level bass level 0-1
   * @param {number} dt seconds since the previous call
   * @param {number} time seconds
   * @returns {boolean} true when a beat was detected in this call
   */
  update(level, dt, time) {
    if (dt <= 0) return false;
    // Rise rate per second; only rises count, so a note's decay never looks like a beat.
    const flux = Math.max(0, level - this.#previous) / dt;
    this.#previous = level;
    this.#fluxMean += (flux - this.#fluxMean) * (1 - Math.exp(-dt / 1.2));

    this.pulse *= Math.exp(-dt / 0.2);
    this.phase = (this.phase + dt / this.period) % 1;
    if (time - this.#lastBeat > 3) this.confidence *= Math.exp(-dt / 1.5); // silence or no rhythm: the tempo is forgotten

    const beat = level > MIN_LEVEL && flux > Math.max(1.2, this.#fluxMean * 2.4) && time - this.#lastBeat > MIN_GAP;
    if (!beat) return false;

    this.#register(time);
    this.#lastBeat = time;
    this.beat++;
    this.pulse = this.beat % BEATS_PER_BAR === 0 ? 1 : 0.7;
    return true;
  }

  #register(time) {
    const gap = time - this.#lastBeat;
    if (gap < 2) {
      let folded = gap;
      while (folded > PERIOD_MAX) folded /= 2;
      while (folded < PERIOD_MIN) folded *= 2;
      this.#intervals.push(folded);
      if (this.#intervals.length > HISTORY) this.#intervals.shift();
    }
    if (this.#intervals.length >= 4) {
      const sorted = [...this.#intervals].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const agreeing = sorted.filter(g => Math.abs(g - median) < median * 0.12).length;
      this.period += (median - this.period) * 0.3;
      this.confidence = agreeing / sorted.length;
      // Pull the phase onto the beat: all the way when unsure, gently when the tempo is steady.
      const error = this.phase > 0.5 ? this.phase - 1 : this.phase;
      this.phase -= error * (this.confidence > 0.6 ? 0.4 : 1);
      if (this.phase < 0) this.phase += 1;
    } else {
      this.phase = 0;
    }
  }
}
