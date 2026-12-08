import { hslToRgb, softAmount, soften } from '../lib/colors.js';

// "LED" style: a desk-style LED display. Columns of stacked segments, coloured by height (green at the bottom,
// through blue, violet and red, to yellow at the top), with hot centres, peak-hold segments and a table reflection.

const ROWS = 16;
const MAX_PANEL_WIDTH = 1350;
const UNLIT = 'rgba(170, 176, 196, 0.15)';

export class LedPanel {
  #rowColors = buildRowColors(0);
  #softness = 0;
  #sprites = [];
  #spriteKey = '';
  #pulse = 0;

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w canvas width in CSS px
   * @param {number} h canvas height in CSS px
   * @param {string} background canvas background colour
   * @param {Float32Array} norms band levels 0-1, bass first
   * @param {Float32Array} peaks band peak levels 0-1
   * @param {object} s current settings
   * @param {number} pulse 1 on a beat, falling to 0: the columns swell, the glow flares and the bezel flashes
   */
  draw(ctx, w, h, background, norms, peaks, s, pulse) {
    this.#pulse = pulse;
    const columns = Math.min(32, Math.max(4, Math.round(s.bars / 12)));
    const levels = groupBands(norms, columns, false);
    for (let c = 0; c < columns; c++) levels[c] = Math.min(1, levels[c] * (1 + 0.2 * pulse));
    const holds = groupBands(peaks, columns, true);

    // Panel geometry: a dark bezel with the segment grid inset, centred a little above the middle to leave room for the reflection.
    const panelW = Math.min(w * 0.92, MAX_PANEL_WIDTH);
    const panelH = Math.min(h * s.maxbar * 0.8, panelW / 2.4);
    const x0 = (w - panelW) / 2;
    const y0 = h * 0.4 - panelH / 2;
    const pad = panelH * 0.05;
    const divider = Math.max(3, panelW * 0.006);
    const colW = (panelW - pad * 2 - divider * (columns - 1)) / columns;
    const gridTop = y0 + pad;
    const gridH = panelH - pad * 2;
    const gapY = Math.max(2, (gridH / ROWS) * 0.16);
    const segH = (gridH - gapY * (ROWS - 1)) / ROWS;
    const colX = c => x0 + pad + c * (colW + divider);
    const rowY = r => gridTop + (ROWS - 1 - r) * (segH + gapY); // row 0 is the bottom one

    const amount = softAmount(s);
    if (amount !== this.#softness) {
      this.#softness = amount;
      this.#rowColors = buildRowColors(amount);
      this.#spriteKey = ''; // forces the segment sprites to be redrawn in the new colours
    }
    this.#buildSprites(ctx, colW, segH);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // Bezel
    ctx.fillStyle = '#0f1118';
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.08 + 0.35 * pulse})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x0, y0, panelW, panelH, panelH * 0.05);
    ctx.fill();
    ctx.stroke();

    // All segments dim; the lit ones are painted over them.
    ctx.fillStyle = UNLIT;
    ctx.beginPath();
    for (let c = 0; c < columns; c++) for (let r = 0; r < ROWS; r++) ctx.rect(colX(c), rowY(r), colW, segH);
    ctx.fill();

    const lit = new Int16Array(columns);
    const partial = new Float32Array(columns);
    for (let c = 0; c < columns; c++) {
      const scaled = levels[c] * ROWS;
      lit[c] = Math.min(ROWS, Math.floor(scaled));
      partial[c] = lit[c] < ROWS ? scaled - lit[c] : 0; // the next segment fades in instead of popping on
    }

    // Lit segments, one colour at a time.
    for (let r = 0; r < ROWS; r++) {
      this.#paintRow(ctx, r, columns, c => (lit[c] > r ? 1 : 0), colX, rowY(r), colW, segH);
    }
    for (let c = 0; c < columns; c++) {
      const r = lit[c];
      if (r < ROWS && partial[c] > 0.02) this.#paintRow(ctx, r, columns, k => (k === c ? partial[c] : 0), colX, rowY(r), colW, segH);
    }

    // Peak hold: one segment hovering above (or at) the column.
    for (let c = 0; c < columns; c++) {
      const r = Math.min(ROWS - 1, Math.floor(holds[c] * ROWS));
      if (holds[c] > 0.04 && r >= lit[c]) this.#paintRow(ctx, r, columns, k => (k === c ? 0.95 : 0), colX, rowY(r), colW, segH);
    }

    this.#reflect(ctx, background, columns, lit, colX, rowY, colW, segH, y0 + panelH, panelH);
  }

  // Pre-renders one smooth segment per row colour (bright in the middle, fading towards the ends, like a real LED behind a diffuser).
  #buildSprites(ctx, colW, segH) {
    const ratio = ctx.getTransform().a;
    const key = `${Math.round(colW * ratio)}x${Math.round(segH * ratio)}`;
    if (key === this.#spriteKey) return;
    this.#spriteKey = key;
    const width = Math.max(1, Math.round(colW * ratio));
    const height = Math.max(1, Math.round(segH * ratio));
    this.#sprites = this.#rowColors.map(color => {
      const sprite = document.createElement('canvas');
      sprite.width = width;
      sprite.height = height;
      const sctx = sprite.getContext('2d');
      const gradient = sctx.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, color.edge);
      gradient.addColorStop(0.22, color.base);
      gradient.addColorStop(0.5, color.hot);
      gradient.addColorStop(0.78, color.base);
      gradient.addColorStop(1, color.edge);
      sctx.fillStyle = gradient;
      sctx.fillRect(0, 0, width, height);
      return sprite;
    });
  }

  // Paints one row's segments (for the columns where `amount(c)` > 0) with the row sprite and a soft halo.
  #paintRow(ctx, row, columns, amount, colX, y, colW, segH) {
    const sprite = this.#sprites[row];
    const halo = this.#rowColors[row].halo;
    for (let c = 0; c < columns; c++) {
      const a = amount(c);
      if (a <= 0) continue;
      const x = colX(c);
      ctx.globalAlpha = a;
      ctx.drawImage(sprite, x, y, colW, segH);
      // Halo spilling over the gaps; it flares on every beat
      ctx.globalAlpha = Math.min(1, a * (1 + 4 * this.#pulse));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = halo;
      const spill = 3 + 5 * this.#pulse;
      ctx.fillRect(x - spill, y - spill, colW + spill * 2, segH + spill * 2);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  // Tinted, fading mirror image of the lit segments on the "table" below the panel.
  #reflect(ctx, background, columns, lit, colX, rowY, colW, segH, panelBottom, panelH) {
    const depth = panelH * 0.55;
    const top = panelBottom + panelH * 0.03;
    ctx.globalAlpha = 0.4;
    for (let r = 0; r < ROWS; r++) {
      const y = top + (panelBottom - rowY(r) - segH);
      if (y - top > depth) continue;
      for (let c = 0; c < columns; c++) if (lit[c] > r) ctx.drawImage(this.#sprites[r], colX(c), y, colW, segH);
    }
    ctx.globalAlpha = 1;
    const fade = ctx.createLinearGradient(0, top, 0, top + depth);
    fade.addColorStop(0, withAlpha(background, 0.35));
    fade.addColorStop(1, background);
    ctx.fillStyle = fade;
    ctx.fillRect(0, top, ctx.canvas.width, depth + 2);
  }
}

// Averages bands into columns (bass left, treble right). `peak` takes the maximum instead, for the hold segments.
function groupBands(values, columns, peak) {
  const out = new Float32Array(columns);
  const n = values.length;
  for (let c = 0; c < columns; c++) {
    const from = Math.floor((c * n) / columns);
    const to = Math.max(from + 1, Math.floor(((c + 1) * n) / columns));
    let sum = 0;
    let max = 0;
    for (let i = from; i < to; i++) {
      sum += values[i];
      max = Math.max(max, values[i]);
    }
    // Mostly the average, nudged towards the loudest band so columns stay lively.
    out[c] = peak ? max : Math.min(1, (sum / (to - from)) * 0.6 + max * 0.4);
  }
  return out;
}

// Green at the bottom through cyan, blue, violet, magenta and red to yellow at the top.
function buildRowColors(softness) {
  return Array.from({ length: ROWS }, (_, r) => {
    const hue = (140 + 275 * (r / (ROWS - 1))) % 360;
    const tone = lightness => soften(hslToRgb(hue, 1, lightness), softness);
    const rgb = lightness => `rgb(${tone(lightness).join(', ')})`;
    const [red, green, blue] = tone(0.55);
    return {
      edge: rgb(0.42), // dimmer towards the ends of the segment
      base: rgb(0.55),
      hot: rgb(0.9), // near white in the middle
      halo: `rgba(${red}, ${green}, ${blue}, 0.12)`
    };
  });
}

// '#rrggbb' + alpha -> rgba()
function withAlpha(hex, alpha) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
