import { VAN_NAME } from '../config.js';
import { hslToRgb, softAmount, soften } from '../lib/colors.js';

// "Van" style: a retro camper van on a psychedelic night road, in honour of a friend with a camper van.
// Quiet: it is parked and asleep (pop-top shut, lamp on, Zzz). Music wakes it up: the pop-top rises, the paint cycles
// colours, the wheels turn and the road scrolls at the tempo, the body bounces on every beat, the windows are
// equalisers, the roof speakers thump with the bass, and a rainbow trail and coloured exhaust puffs stream out behind.
//
// The van is drawn in its own units (about 20 wide, y pointing up, ground at 0) and scaled to the canvas.

const TAU = Math.PI * 2;
const WHEEL_X = [-5.8, 5.8];
const WHEEL_R = 1.7;
const STAR_COUNT = 70;
const MAX_PUFFS = 60;
const TRAIL_STRIPES = 6;
const WINDOWS = [
  // Bass at the back, treble at the cab: [left, right, bottom, top] and the share of the spectrum shown in each window.
  { left: -7.2, right: -2.0, from: 0, to: 0.33 },
  { left: -1.2, right: 2.8, from: 0.33, to: 0.66 },
  { left: 3.4, right: 8.375, from: 0.66, to: 1, cab: true }
];
const WINDOW_BOTTOM = 6.2;
const WINDOW_TOP = 8.5;
const BARS_PER_WINDOW = 8;
const NAME_SIZE = 2.1; // name on the side: font size in van units
const NAME_MAX_WIDTH = 6.2; // the room between the wheel arches

export class Van {
  #stars = Array.from({ length: STAR_COUNT }, () => ({
    x: Math.random(),
    y: Math.random() * 0.6,
    size: 1 + Math.random() * 1.8,
    speed: 0.8 + Math.random() * 2.2,
    phase: Math.random() * TAU
  }));
  #puffs = [];
  #bass = 0;
  #mid = 0;
  #treble = 0;
  #loud = 0;
  #excite = 0;
  #distance = 0; // driven so far, in van units: scrolls the road and the hills
  #wheel = 0; // wheel angle in radians
  #bounce = 0; // suspension: how far the body is lifted, and how fast it is moving
  #bounceSpeed = 0;
  #hueStep = 0;
  #hueTarget = 0;
  #lastTime = 0;
  #soft = 0;

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w canvas width in CSS px
   * @param {number} h canvas height in CSS px
   * @param {Float32Array} norms band levels 0-1, bass first
   * @param {object} s current settings
   * @param {number} time seconds
   * @param {import('../dsp/tempo.js').TempoTracker} tempo shared beat and tempo tracker
   * @param {boolean} beat true when a beat was detected in this frame
   */
  draw(ctx, w, h, norms, s, time, tempo, beat) {
    const dt = Math.min(0.1, Math.max(0, time - this.#lastTime));
    this.#lastTime = time;
    this.#soft = softAmount(s);
    this.#analyse(norms, dt);

    const excite = this.#excite;
    const tempoScale = tempo.confidence > 0.5 ? Math.min(1.6, Math.max(0.7, tempo.bpm / 120)) : 1;
    const speed = excite * (5 + 9 * this.#loud) * tempoScale; // van units per second
    this.#distance += speed * dt;
    this.#wheel += (speed * dt) / WHEEL_R;

    if (beat) {
      // Every beat kicks the suspension; the first beat of a bar steps the paint colour on.
      this.#bounceSpeed += (tempo.beat % 4 === 0 ? 9 : 6) * (0.4 + 0.6 * excite);
      if (tempo.beat % 4 === 0) this.#hueTarget += 30;
    }
    this.#hueStep += (this.#hueTarget - this.#hueStep) * (1 - Math.exp(-dt / 0.25));
    // A spring: pulled back to rest, lightly damped.
    this.#bounceSpeed += (-140 * this.#bounce - 11 * this.#bounceSpeed) * dt;
    this.#bounce += this.#bounceSpeed * dt;

    const u = Math.min((w * 0.66) / 21, (h * 0.62) / 12.5);
    const groundY = h * 0.74;
    const vanX = w * 0.58;
    const hue = 175 + this.#hueStep + excite * time * 14; // calm: classic turquoise; awake: the paint cycles

    this.#drawSky(ctx, w, groundY, time, hue);
    this.#drawHills(ctx, w, groundY, hue, u);
    this.#drawRoad(ctx, w, h, groundY, hue, u);
    this.#drawTrail(ctx, vanX, groundY, time, tempo.pulse, u);
    this.#updatePuffs(ctx, vanX, groundY, dt, speed, beat, hue, u);
    this.#drawVan(ctx, vanX, groundY, u, norms, time, hue, tempo.pulse);
    this.#drawSleep(ctx, vanX, groundY, time, u);
  }

  // Three smoothed levels (bass, mids, treble) and an overall loudness that says how awake the van is.
  #analyse(norms, dt) {
    const n = norms.length;
    const average = (from, to) => {
      const a = Math.min(n - 1, Math.floor(from * n));
      const b = Math.max(a + 1, Math.floor(to * n));
      let sum = 0;
      for (let i = a; i < b && i < n; i++) sum += norms[i];
      return n === 0 ? 0 : sum / (b - a);
    };
    const follow = (current, target) => current + (target - current) * (1 - Math.exp(-dt / (target > current ? 0.04 : 0.2)));
    this.#bass = follow(this.#bass, Math.min(1, average(0, 0.12) * 1.3));
    this.#mid = follow(this.#mid, Math.min(1, average(0.12, 0.45) * 1.5));
    this.#treble = follow(this.#treble, Math.min(1, average(0.45, 1) * 2));
    const target = Math.min(1, ((this.#bass + this.#mid + this.#treble) / 3) * 1.7);
    this.#loud += (target - this.#loud) * (1 - Math.exp(-dt / (target > this.#loud ? 0.4 : 1.4)));
    this.#excite = smoothstep(0.03, 0.3, this.#loud);
  }

  #color(hue, saturation, lightness, alpha = 1) {
    const rgb = soften(hslToRgb(((hue % 360) + 360) % 360, saturation, lightness), this.#soft);
    return `rgba(${rgb.join(', ')}, ${alpha})`;
  }

  // ─── Scenery ──────────────────────────────────────────────────────────────

  #drawSky(ctx, w, groundY, time, hue) {
    const excite = this.#excite;
    const skyHue = 250 + (hue - 175) * 0.6;
    const sky = ctx.createLinearGradient(0, 0, 0, groundY);
    sky.addColorStop(0, this.#color(skyHue, 0.6, 0.05 + 0.03 * excite));
    sky.addColorStop(0.6, this.#color(skyHue + 35, 0.6, 0.13 + 0.1 * excite));
    sky.addColorStop(1, this.#color(skyHue + 75, 0.7, 0.24 + 0.2 * excite));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, groundY);

    // Stars; the treble makes them twinkle harder.
    ctx.fillStyle = '#fff';
    for (const star of this.#stars) {
      const twinkle = 0.5 + 0.5 * Math.sin(time * star.speed * (1 + 3 * this.#treble) + star.phase);
      ctx.globalAlpha = (0.25 + 0.75 * twinkle) * (0.6 + 0.4 * this.#treble);
      ctx.fillRect(star.x * w, star.y * groundY, star.size, star.size);
    }
    ctx.globalAlpha = 1;

    // A pale moon that, once the music starts, turns into a neon sun with pulsing rings.
    const cx = w * 0.86;
    const cy = groundY * 0.24;
    const radius = Math.min(w, groundY) * 0.085 * (1 + 0.1 * this.#bass);
    const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 2.6);
    glow.addColorStop(0, this.#color(skyHue + 110, 1, 0.65, 0.55 * excite + 0.12));
    glow.addColorStop(1, this.#color(skyHue + 110, 1, 0.5, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(cx - radius * 3, cy - radius * 3, radius * 6, radius * 6);
    ctx.fillStyle = this.#color(excite > 0.5 ? skyHue + 110 : 50, excite > 0.5 ? 1 : 0.35, 0.82);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = this.#color(skyHue + 110 + k * 30, 1, 0.65, excite * (0.4 - 0.1 * k));
      ctx.beginPath();
      ctx.arc(cx, cy, radius * (1.5 + k * 0.45 + 0.2 * this.#bass), 0, TAU);
      ctx.stroke();
    }
  }

  #drawHills(ctx, w, groundY, hue, u) {
    const layers = [
      { amp: 5.2, f1: 0.006, f2: 0.015, parallax: 0.04, fill: this.#color(hue + 40, 0.5, 0.14), line: 0.18 },
      { amp: 2.8, f1: 0.011, f2: 0.027, parallax: 0.11, fill: this.#color(hue + 20, 0.55, 0.085), line: 0.3 }
    ];
    for (const layer of layers) {
      const offset = this.#distance * u * layer.parallax;
      ctx.beginPath();
      ctx.moveTo(0, groundY);
      for (let x = 0; x <= w + 8; x += 8) {
        const y = groundY - 0.3 * u - layer.amp * u * (0.45 + 0.35 * Math.sin(x * layer.f1 + offset * 0.02) + 0.2 * Math.sin(x * layer.f2 + offset * 0.034 + 1.7));
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, groundY);
      ctx.closePath();
      ctx.fillStyle = layer.fill;
      ctx.fill();
      ctx.strokeStyle = this.#color(hue + 130, 1, 0.62, layer.line * (0.4 + 0.6 * this.#excite));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  #drawRoad(ctx, w, h, groundY, hue, u) {
    const top = groundY - 0.1 * u;
    ctx.fillStyle = this.#color(hue, 0.3, 0.05);
    ctx.fillRect(0, top, w, h - top);
    ctx.fillStyle = this.#color(hue + 130, 1, 0.6, 0.35 + 0.5 * this.#excite);
    ctx.fillRect(0, top, w, Math.max(2, u * 0.07));
    // Dashed centre line, scrolling backwards as the van drives forwards.
    const spacing = 4.5 * u;
    const offset = (this.#distance * u) % spacing;
    ctx.fillStyle = this.#color(hue + 60, 0.9, 0.8, 0.55);
    for (let x = -spacing + (spacing - offset); x < w; x += spacing) ctx.fillRect(x, groundY + 1.7 * u, 2.2 * u, u * 0.14);
  }

  // A rainbow ribbon streaming from the back of the van: it wiggles with the mids and flashes on the beat.
  #drawTrail(ctx, vanX, groundY, time, pulse, u) {
    const startX = vanX - 9.6 * u;
    const baseY = groundY - 3.6 * u - this.#bounce * 0.35 * u;
    const alpha = 0.03 + 0.87 * this.#excite;
    ctx.lineWidth = 0.34 * u;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    for (let k = 0; k < TRAIL_STRIPES; k++) {
      const hue = k * 55;
      const fade = ctx.createLinearGradient(0, 0, startX, 0); // one per stripe: its own colour, fading out with distance
      fade.addColorStop(0, this.#color(hue, 1, 0.58, 0));
      fade.addColorStop(1, this.#color(hue, 1, 0.58, Math.min(1, alpha + 0.2 * pulse)));
      ctx.strokeStyle = fade;
      ctx.beginPath();
      for (let x = startX; x > -10; x -= 10) {
        const away = (startX - x) / u;
        const wiggle = Math.sin(away * 0.55 - time * 6 + k * 0.38) * (0.25 + 1.7 * this.#mid) * Math.min(1, away / 8);
        const y = baseY + (k - (TRAIL_STRIPES - 1) / 2) * 0.34 * u + wiggle * u;
        x === startX ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // Exhaust: coloured puffs thrown out of the tailpipe on the beat, drifting back as the van drives away from them.
  #updatePuffs(ctx, vanX, groundY, dt, speed, beat, hue, u) {
    if (beat && this.#excite > 0.05) {
      const count = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < count && this.#puffs.length < MAX_PUFFS; k++) {
        this.#puffs.push({
          x: vanX - 10.6 * u,
          y: groundY - 1.3 * u - this.#bounce * 0.35 * u,
          vy: -(0.6 + Math.random() * 1.6) * u,
          vx: -(0.5 + Math.random() * 1.2) * u,
          radius: (0.3 + Math.random() * 0.3) * u,
          age: 0,
          life: 0.9 + Math.random() * 1.1,
          hue: hue + Math.random() * 120
        });
      }
    }
    for (let i = this.#puffs.length - 1; i >= 0; i--) {
      const puff = this.#puffs[i];
      puff.age += dt;
      if (puff.age > puff.life) {
        this.#puffs.splice(i, 1);
        continue;
      }
      puff.x += (puff.vx - speed * u * 0.7) * dt;
      puff.y += puff.vy * dt;
      puff.radius += 0.9 * u * dt;
      const t = puff.age / puff.life;
      ctx.fillStyle = this.#color(puff.hue, 0.9, 0.7, 0.5 * (1 - t) ** 1.5);
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, puff.radius, 0, TAU);
      ctx.fill();
    }
  }

  // ─── The van ──────────────────────────────────────────────────────────────

  #drawVan(ctx, vanX, groundY, u, norms, time, hue, pulse) {
    const excite = this.#excite;
    const lift = this.#bounce * 0.35 + Math.sin(time * 71) * 0.025 * excite; // engine shudder while awake
    const pitch = this.#bounceSpeed * 0.0012;
    const paint = this.#color(hue, 0.72, 0.5);
    const paintDark = this.#color(hue, 0.72, 0.36);
    const cream = this.#color(hue + 20, 0.25, 0.9);
    const hot = Math.min(1, 0.25 + 0.75 * excite + 0.5 * pulse);

    ctx.save();
    ctx.translate(vanX, groundY);
    ctx.scale(u, -u);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Headlight beam first, so the van sits in front of it.
    this.#drawBeam(ctx, hot);

    ctx.save();
    ctx.translate(0, lift + 4.6);
    ctx.rotate(pitch);
    ctx.translate(0, -4.6);

    // Tailpipe
    ctx.strokeStyle = '#59606f';
    ctx.lineWidth = 0.3;
    ctx.beginPath();
    ctx.moveTo(-8.9, 1.55);
    ctx.lineTo(-9.9, 1.1);
    ctx.stroke();

    // Body, painted in two tones: coloured lower body, cream upper body and roof.
    const body = () => {
      ctx.beginPath();
      ctx.moveTo(-9.4, 1.5);
      ctx.lineTo(-9.4, 8.2);
      ctx.quadraticCurveTo(-9.4, 9.2, -8.4, 9.2);
      ctx.lineTo(7, 9.2);
      ctx.lineTo(9, 6);
      ctx.quadraticCurveTo(9.65, 5.6, 9.7, 4.6);
      ctx.lineTo(9.7, 2.4);
      ctx.quadraticCurveTo(9.6, 1.5, 8.8, 1.5);
      ctx.closePath();
    };
    ctx.save();
    body();
    ctx.fillStyle = paint;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = cream;
    ctx.fillRect(-10, 5.4, 21, 5);
    ctx.fillStyle = paintDark; // the stripe along the lower body
    ctx.fillRect(-10, 2.9, 21, 0.28);
    ctx.fillStyle = this.#color(hue, 0.4, 0.8, 0.9); // beltline trim
    ctx.fillRect(-10, 5.36, 21, 0.12);
    // wheel arches: dark discs, clipped to the body
    ctx.fillStyle = '#07080c';
    for (const wx of WHEEL_X) {
      ctx.beginPath();
      ctx.arc(wx, WHEEL_R, WHEEL_R + 0.5, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Doors, handles
    ctx.strokeStyle = paintDark;
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (const x of [3.1, -1.6]) {
      ctx.moveTo(x, 9);
      ctx.lineTo(x, 1.9);
    }
    ctx.stroke();
    ctx.fillStyle = '#d8dce6';
    for (const x of [2.4, 2.0]) ctx.fillRect(x - 0.45, 5.05, 0.9, 0.2);

    // Windows: warm lamp light when asleep, an equaliser once the music plays.
    for (const win of WINDOWS) this.#drawWindow(ctx, win, norms, hue);

    // The name on the side
    ctx.save();
    ctx.scale(1 / u, -1 / u);
    // Big, centred on the body between the wheel arches, and shrunk if the name is too long to fit.
    ctx.font = `bold ${NAME_SIZE * u}px ui-rounded, system-ui, sans-serif`;
    const fit = Math.min(1, (NAME_MAX_WIDTH * u) / ctx.measureText(VAN_NAME).width);
    ctx.font = `bold ${NAME_SIZE * fit * u}px ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = cream;
    ctx.fillText(VAN_NAME, 0, -3.4 * u);
    ctx.restore();

    // Lights and bumpers
    ctx.fillStyle = '#c6cad6';
    ctx.beginPath();
    ctx.roundRect(-9.95, 1.7, 0.75, 0.5, 0.2);
    ctx.roundRect(9.1, 1.7, 0.95, 0.5, 0.2);
    ctx.fill();
    ctx.fillStyle = `rgba(255, 60, 60, ${0.35 + 0.65 * Math.min(1, this.#bass + pulse)})`;
    ctx.beginPath();
    ctx.roundRect(-9.6, 3.3, 0.4, 1.2, 0.12);
    ctx.fill();
    // Headlight: chrome ring, glass that lights up with the music
    ctx.fillStyle = '#d8dce6';
    ctx.beginPath();
    ctx.arc(9.2, 4.1, 0.74, 0, TAU);
    ctx.fill();
    ctx.fillStyle = `rgb(${Math.round(120 + 135 * hot)}, ${Math.round(120 + 124 * hot)}, ${Math.round(110 + 90 * hot)})`;
    ctx.beginPath();
    ctx.arc(9.2, 4.1, 0.56, 0, TAU);
    ctx.fill();
    // Mirror on a short stem, outside the cab window
    ctx.strokeStyle = '#aeb4c4';
    ctx.lineWidth = 0.1;
    ctx.beginPath();
    ctx.moveTo(8.25, 7.05);
    ctx.lineTo(8.55, 7.05);
    ctx.stroke();
    ctx.fillStyle = '#d8dce6';
    ctx.beginPath();
    ctx.roundRect(8.5, 6.65, 0.45, 0.85, 0.15);
    ctx.fill();

    this.#drawRoof(ctx, paint, cream, hue, pulse);
    ctx.restore();

    this.#drawWheels(ctx, hue);
    ctx.restore();
  }

  #drawBeam(ctx, hot) {
    const beam = ctx.createLinearGradient(9.4, 0, 22, 0);
    beam.addColorStop(0, `rgba(255, 244, 200, ${0.45 * hot})`);
    beam.addColorStop(1, 'rgba(255, 244, 200, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(9.5, 4.3);
    ctx.lineTo(22, 6.6 + 1.5 * this.#mid);
    ctx.lineTo(22, 0.6 - 1.2 * this.#mid);
    ctx.lineTo(9.5, 3.7);
    ctx.closePath();
    ctx.fill();
  }

  #drawWindow(ctx, win, norms, hue) {
    const path = () => {
      ctx.beginPath();
      if (win.cab) {
        // The cab window follows the slope of the windscreen.
        ctx.moveTo(win.left, WINDOW_TOP);
        ctx.lineTo(6.94, WINDOW_TOP);
        ctx.lineTo(win.right, WINDOW_BOTTOM);
        ctx.lineTo(win.left, WINDOW_BOTTOM);
        ctx.closePath();
      } else {
        ctx.roundRect(win.left, WINDOW_BOTTOM, win.right - win.left, WINDOW_TOP - WINDOW_BOTTOM, 0.3);
      }
    };
    ctx.save();
    path();
    ctx.fillStyle = '#0d1020';
    ctx.fill();
    ctx.clip();
    const excite = this.#excite;
    const height = WINDOW_TOP - WINDOW_BOTTOM;
    // Warm lamp light, fading out as the van wakes up
    ctx.fillStyle = `rgba(255, 190, 110, ${0.55 * (1 - excite)})`;
    ctx.fillRect(win.left, WINDOW_BOTTOM, win.right - win.left, height);
    // Equaliser: the window's share of the spectrum
    if (excite > 0.02) {
      const width = (win.right - win.left) / BARS_PER_WINDOW;
      const n = norms.length;
      for (let k = 0; k < BARS_PER_WINDOW; k++) {
        const t = (k + 0.5) / BARS_PER_WINDOW;
        const band = Math.min(n - 1, Math.floor((win.from + (win.to - win.from) * t) * n));
        const level = n > 0 ? Math.min(1, norms[band] * 1.4) : 0;
        ctx.fillStyle = this.#color(hue + 130 + 200 * (win.from + (win.to - win.from) * t), 1, 0.6, 0.9 * excite);
        ctx.fillRect(win.left + k * width + 0.06, WINDOW_BOTTOM, width - 0.12, Math.max(0.08, level * height));
      }
    }
    ctx.restore();
  }

  // Roof rack with two speaker cabinets that thump with the bass, and a pop-top that rises as the van wakes up.
  #drawRoof(ctx, paint, cream, hue, pulse) {
    const excite = this.#excite;
    const roofY = 9.2;

    // Roof rails
    ctx.strokeStyle = '#aeb4c4';
    ctx.lineWidth = 0.1;
    ctx.beginPath();
    ctx.moveTo(2.6, roofY + 0.25);
    ctx.lineTo(6.7, roofY + 0.25);
    ctx.stroke();

    // Speakers
    for (const x of [2.9, 4.8]) {
      ctx.fillStyle = '#14161e';
      ctx.beginPath();
      ctx.roundRect(x, roofY + 0.25, 1.7, 2.1, 0.18);
      ctx.fill();
      const cone = 0.45 + 0.22 * this.#bass + 0.12 * pulse;
      for (const [cy, r] of [
        [roofY + 0.95, 0.38],
        [roofY + 1.75, cone]
      ]) {
        ctx.fillStyle = '#2a2e3b';
        ctx.beginPath();
        ctx.arc(x + 0.85, cy, r, 0, TAU);
        ctx.fill();
        ctx.fillStyle = this.#color(hue + 130, 1, 0.6, 0.4 + 0.6 * this.#bass);
        ctx.beginPath();
        ctx.arc(x + 0.85, cy, r * 0.45, 0, TAU);
        ctx.fill();
      }
    }

    // Pop-top: the canvas sides (lit from inside by party lights) and the lid on top.
    const gap = 0.06 + 1.5 * excite;
    const lidTop = roofY + gap + 0.55;
    if (gap > 0.15) {
      const glow = ctx.createLinearGradient(0, roofY, 0, roofY + gap);
      glow.addColorStop(0, this.#color(hue + 150, 1, 0.55, 0.85 * excite));
      glow.addColorStop(1, this.#color(hue + 220, 1, 0.55, 0.85 * excite));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.moveTo(-7.5, roofY);
      ctx.lineTo(-7.2, roofY + gap);
      ctx.lineTo(1.9, roofY + gap);
      ctx.lineTo(2.2, roofY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.roundRect(-7.8, roofY + gap, 10.2, 0.55, 0.25);
    ctx.fill();
    ctx.fillStyle = paint;
    ctx.fillRect(-7.4, roofY + gap + 0.12, 9.4, 0.12);
    // A warm lantern glows on the lid while it sleeps.
    if (excite < 0.9) {
      ctx.fillStyle = `rgba(255, 190, 110, ${0.9 * (1 - excite)})`;
      ctx.beginPath();
      ctx.arc(-2.5, lidTop + 0.12, 0.2, 0, TAU);
      ctx.fill();
    }
    // Neon along the roof line, pulsing with the beat
    ctx.strokeStyle = this.#color(hue + 150, 1, 0.65, excite * (0.45 + 0.5 * pulse));
    ctx.lineWidth = 0.14;
    ctx.beginPath();
    ctx.moveTo(-8.4, roofY + 0.07);
    ctx.lineTo(7, roofY + 0.07);
    ctx.stroke();
  }

  #drawWheels(ctx, hue) {
    for (const wx of WHEEL_X) {
      ctx.save();
      ctx.translate(wx, WHEEL_R);
      ctx.fillStyle = '#0b0c11';
      ctx.beginPath();
      ctx.arc(0, 0, WHEEL_R, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#c9cedb';
      ctx.beginPath();
      ctx.arc(0, 0, 1.02, 0, TAU);
      ctx.fill();
      ctx.rotate(-this.#wheel); // clockwise on screen: driving to the right
      ctx.strokeStyle = '#7d8498';
      ctx.lineWidth = 0.13;
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const angle = (k / 5) * TAU;
        ctx.moveTo(Math.cos(angle) * 0.25, Math.sin(angle) * 0.25);
        ctx.lineTo(Math.cos(angle) * 0.92, Math.sin(angle) * 0.92);
      }
      ctx.stroke();
      ctx.fillStyle = '#596075';
      ctx.beginPath();
      ctx.arc(0, 0, 0.28, 0, TAU);
      ctx.fill();
      ctx.restore();
      // A neon ring round each wheel once it is rolling
      ctx.strokeStyle = this.#color(hue + 150, 1, 0.62, 0.7 * this.#excite);
      ctx.lineWidth = 0.1;
      ctx.beginPath();
      ctx.arc(wx, WHEEL_R, WHEEL_R + 0.08, 0, TAU);
      ctx.stroke();
    }
  }

  // Zzz floating up from the pop-top while the van is asleep.
  #drawSleep(ctx, vanX, groundY, time, u) {
    const asleep = 1 - this.#excite;
    if (asleep < 0.05) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (let k = 0; k < 3; k++) {
      const t = (time / 3.2 + k / 3) % 1;
      const size = (0.9 + 1.1 * t) * u;
      ctx.font = `bold ${size}px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = `rgba(220, 230, 255, ${asleep * Math.sin(t * Math.PI) * 0.9})`;
      ctx.fillText('Z', vanX - 4 * u + t * 2.6 * u + Math.sin(t * 6 + k) * 0.4 * u, groundY - (10.9 + 3.1 * t) * u);
    }
    ctx.restore();
  }
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
