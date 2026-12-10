// Fixed tuning constants. User-adjustable values live in lib/settings.js.

// FFT size: higher = more frequency resolution (must be a power of 2).
// 4096 gives 2048 bins. Lower (e.g. 2048) is snappier but less detailed.
export const FFT_SIZE = 4096;

// How fast the peak caps fall, in normalised units (0-1) per second.
export const PEAK_FALL_PER_SECOND = 0.42;

// Highest frequency shown, in Hz. Music through a mic carries almost nothing above this (lossy encoding, speakers and
// mics roll off), so bars beyond it would always sit dead. Everything is spread over the range below instead.
export const MAX_FREQUENCY = 16000;

// Real sound loses energy towards the treble, so "Treble boost" multiplies the part of the signal that is above the
// noise floor by a gain rising evenly from 1 (lowest band) to 1 + boost * this value (highest band). A gain, not an
// offset, so silence and noise below the floor stay at zero and the highs can still fall back down.
export const TREBLE_GAIN_MAX = 2;

// Peak caps below this normalised level are hidden to avoid clutter in silence.
export const PEAK_MIN_NORM = 0.04;

// Height of the peak caps in CSS pixels.
export const PEAK_CAP_HEIGHT = 3;

// The controls fade away after this long without interaction while listening.
export const UI_IDLE_MS = 4000;

// The name painted on the side of the van style (in honour of a friend with a camper van).
export const VAN_NAME = 'VAN LIFE';

// localStorage keys
export const STORAGE_SETTINGS = 'settings';

// Bump when the defaults of the "tuning" settings (the ones marked `tuning` in lib/settings.js) are retuned: saved
// browsers then pick up the new values once, while taste choices (style, colours, resolution, height) are kept.
export const SETTINGS_VERSION = 2;
export const STORAGE_DEVICE = 'device';
