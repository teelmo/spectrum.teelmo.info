// Thin localStorage wrapper. Storage can be unavailable (private mode, blocked), so never throw.

const PREFIX = 'spectrum.';

export function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Ignore: settings just won't persist.
  }
}
