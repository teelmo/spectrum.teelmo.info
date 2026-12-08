// Fixed tuning constants. User-adjustable values live in lib/settings.js.

// FFT size: higher = more frequency resolution (must be a power of 2).
// 4096 gives 2048 bins. Lower (e.g. 2048) is snappier but less detailed.
export const FFT_SIZE = 4096;

// How fast the peak caps fall, in normalised units (0-1) per second.
export const PEAK_FALL_PER_SECOND = 0.42;

// Real sound loses energy towards the treble (roughly 3-6 dB per octave), so the highest band is lifted by up to this
// much (in the analyser's 0-255 dB-scaled units) at full "Treble boost", rising evenly from the lowest band.
export const TREBLE_BOOST_MAX = 110;

// Peak caps below this normalised level are hidden to avoid clutter in silence.
export const PEAK_MIN_NORM = 0.04;

// Height of the peak caps in CSS pixels.
export const PEAK_CAP_HEIGHT = 3;

// The controls fade away after this long without interaction while listening.
export const UI_IDLE_MS = 4000;

// localStorage keys
export const STORAGE_SETTINGS = 'settings';
export const STORAGE_DEVICE = 'device';
