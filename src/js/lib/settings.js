import { SETTINGS_VERSION, STORAGE_SETTINGS } from '../config.js';
import { readStorage, writeStorage } from './storage.js';

// Single source of truth for the user-adjustable settings: the panel UI is generated from this list.
// `options` makes a setting a choice (stored as a string); otherwise it is a number slider.
// `tuning` marks signal-processing values whose saved copies are reset when SETTINGS_VERSION changes.
export const SETTING_DEFS = [
  {
    key: 'style',
    label: 'Style',
    value: 'wave',
    options: [
      { value: 'wave', label: 'Wave' },
      { value: 'bars', label: 'Bars' },
      { value: 'orb', label: 'Orb' },
      { value: 'led', label: 'LED' },
      { value: 'van', label: 'Epic Van' },
      { value: 'goo', label: 'Goo' }
    ]
  },
  {
    key: 'colors',
    label: 'Colours',
    value: 'glow',
    options: [
      { value: 'glow', label: 'Glow' },
      { value: 'pastel', label: 'Pastel' }
    ]
  },
  { key: 'bars', label: 'Resolution', min: 16, max: 256, step: 8, value: 96, format: v => String(v) },
  { key: 'maxbar', label: 'Height', min: 0.1, max: 1, step: 0.05, value: 0.6, format: v => v.toFixed(2) },
  { key: 'noise', label: 'Noise floor', tuning: true, min: 0, max: 120, step: 1, value: 50, format: v => String(v) },
  { key: 'sens', label: 'Sensitivity', tuning: true, min: 0.1, max: 6, step: 0.1, value: 1.2, format: v => `${v.toFixed(1)}×` },
  { key: 'treble', label: 'Treble boost', tuning: true, min: 0, max: 1, step: 0.05, value: 0.35, format: v => `${Math.round(v * 100)}%` },
  { key: 'smooth', label: 'Smoothing', tuning: true, min: 0, max: 0.95, step: 0.05, value: 0.8, format: v => v.toFixed(2) },
  { key: 'minbin', label: 'Low cut', tuning: true, min: 1, max: 60, step: 1, value: 3, format: v => String(v) }
];

const defaults = () => Object.fromEntries(SETTING_DEFS.map(def => [def.key, def.value]));

// Returns a valid value for the setting, or undefined when `value` does not fit.
function sanitise(def, value) {
  if (def.options) return def.options.some(o => o.value === value) ? value : undefined;
  return Number.isFinite(value) ? Math.min(def.max, Math.max(def.min, value)) : undefined;
}

/** Reactive settings store, persisted to localStorage. */
export function createSettings() {
  const stored = readStorage(STORAGE_SETTINGS, {});
  const values = defaults();
  const outdated = stored.version !== SETTINGS_VERSION;
  for (const def of SETTING_DEFS) {
    if (outdated && def.tuning) continue; // retuned defaults replace old saved tuning values
    values[def.key] = sanitise(def, stored[def.key]) ?? def.value;
  }

  const listeners = new Set();
  const notify = () => {
    writeStorage(STORAGE_SETTINGS, { ...values, version: SETTINGS_VERSION });
    for (const fn of listeners) fn(values);
  };

  return {
    values,
    set(key, value) {
      const def = SETTING_DEFS.find(d => d.key === key);
      const clean = def && sanitise(def, value);
      if (clean === undefined) return;
      values[key] = clean;
      notify();
    },
    reset() {
      Object.assign(values, defaults());
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
    }
  };
}
