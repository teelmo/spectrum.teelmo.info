// Renders public/icons/*.png from an SVG using ImageMagick (`brew install imagemagick`).
// Run with: npm run icons
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Mirrored spectrum bars on the app background colour. Bar heights are fractions of the icon height.
const heights = [0.12, 0.2, 0.34, 0.5, 0.68, 0.86, 0.6, 0.42, 0.28, 0.16];
const bar = 28;
const gap = 12;

function svg() {
  const total = heights.length * bar + (heights.length - 1) * gap;
  const x0 = (512 - total) / 2;
  const rects = heights
    .map((fraction, i) => {
      const h = fraction * 360;
      const x = x0 + i * (bar + gap);
      return `<rect x="${x}" y="${256 - h / 2}" width="${bar}" height="${h}" rx="${bar / 2}" fill="url(#g)"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="0"><stop offset="0" stop-color="#00d6ff"/><stop offset="0.35" stop-color="#3278ff"/><stop offset="0.7" stop-color="#9655f5"/><stop offset="1" stop-color="#f546eb"/></linearGradient></defs>
  <rect width="512" height="512" fill="#0b0d14"/>${rects}</svg>`;
}

const source = join(tmpdir(), 'spectrum-icon.svg');
writeFileSync(source, svg());
mkdirSync('public/icons', { recursive: true });

for (const [file, size] of [
  ['icon-512.png', 512],
  ['icon-192.png', 192],
  ['apple-touch-icon.png', 180]
]) {
  execFileSync('magick', ['-background', 'none', '-density', '384', source, '-resize', `${size}x${size}`, `public/icons/${file}`]);
}
console.log('Icons written to public/icons');
