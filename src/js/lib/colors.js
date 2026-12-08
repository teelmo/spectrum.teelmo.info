// Shared colour helpers. Every style builds its colours as "glow" (vivid, as designed) and, for the pastel look,
// softens them by mixing towards white, so all styles stay consistent.

const PASTEL_AMOUNT = 0.5;

/** How far colours are mixed towards white for the current settings (0 = vivid glow). */
export const softAmount = s => (s.colors === 'pastel' ? PASTEL_AMOUNT : 0);

/** Mixes an [r, g, b] colour towards white. */
export const soften = (rgb, amount) => (amount === 0 ? rgb : rgb.map(c => Math.round(c + (255 - c) * amount)));

/** h in degrees, s and l in 0-1 -> [r, g, b] in 0-255. */
export function hslToRgb(h, s, l) {
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
