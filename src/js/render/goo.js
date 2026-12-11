import { hslToRgb, softAmount, soften } from '../lib/colors.js';

// "Goo" style: an original character, a big bouncy blob of jelly with a face. Its body is the spectrum itself (the bass
// bulges its sides, the treble crowns the top), it hops on every beat, squashes when it lands and flings droplets,
// its eyes wander and bulge, and its mouth opens with the loudness. Quiet: it wobbles about and hops now and then.
//
// Everything is measured in R, the blob's resting radius in pixels; the body is drawn relative to the point where it touches the floor.

const TAU = Math.PI * 2;
const POINTS = 72; // points round the body outline
const SLOTS = 32; // smoothed spectrum slots the outline reads from
const BUBBLES = 26;
const MAX_DROPS = 90;
const HOPS = false; // the air-dancer style stays planted on the floor; true brings back the hopping, flipping version
const FIGURE_HEIGHT = 3.2; // standing height of the whole figure, in R
const SPINE_STEPS = 28; // the bendable spine is a chain of this many short pieces
const MAX_TURN = 0.09; // the most a piece of the spine may turn on the one below it (radians): a tube cannot kink tighter than its width
const GRAVITY = 30; // in R per second squared: a snappy hop that lands inside one beat
const DROP_GRAVITY = 9; // droplets fall more lazily
const LEG = 0.45; // leg length when standing, in R
const RIGHT_SHOULDER = Math.round(((TAU - 0.3) / TAU) * POINTS) % POINTS; // outline points where the arms attach
const LEFT_SHOULDER = Math.round(((Math.PI + 0.3) / TAU) * POINTS);
const PANEL_ROWS = 8; // floor panels: rows from the horizon to the viewer
const PANEL_COLS = 14; // and columns, bass in the middle and treble at the edges
const TOP_POINT = (POINTS * 3) / 4; // the outline point at the very top, where the antenna sprouts

export class Goo {
  #levels = new Float32Array(SLOTS);
  #px = new Float32Array(POINTS);
  #py = new Float32Array(POINTS);
  #bubbles = Array.from({ length: BUBBLES }, () => ({
    x: Math.random(),
    y: Math.random(),
    size: 0.6 + Math.random() * 1.6,
    speed: 0.02 + Math.random() * 0.05,
    phase: Math.random() * TAU
  }));
  #drops = [];
  #bass = 0;
  #mid = 0;
  #treble = 0;
  #loud = 0;
  #excite = 0;
  #x = 0; // sideways position, in R, relative to the middle
  #targetX = 0;
  #height = 0; // hop height above the floor, in R
  #vy = 0;
  #squash = 0; // positive: flattened, negative: stretched
  #squashV = 0;
  #hueStep = 0;
  #hueTarget = 0;
  #spineX = new Float32Array(SPINE_STEPS + 1); // the spine: sideways position, height and lean angle of each point, in R and radians
  #spineH = new Float32Array(SPINE_STEPS + 1);
  #spineA = new Float32Array(SPINE_STEPS + 1);
  #ph = new Float32Array(POINTS); // how far up the spine each outline point is
  #stretch = 1; // how stretched the body is along its length (1 = normal); it gets thinner as it gets longer
  #fanPulse = 0; // the beat pulse, which makes the figure whip harder
  #anchorX = 0; // where the sticky strings are stuck to the floor: where it took off
  #splats = []; // droplets that have hit the floor and are flattening out
  #nextDrip = 2;
  #vel = 0; // sideways speed, in R per second, smoothed
  #off = new Float32Array(POINTS); // jelly: how far each outline point is pushed in or out, and how fast it is moving
  #offV = new Float32Array(POINTS);
  #jiggle = 0; // jelly wobble left over from a landing or a take-off
  #flipAngle = 0; // somersault: how far round it has turned (radians), and how fast it is turning
  #flipSpin = 0;
  #ring = { x: 0, t0: -10, power: 0 }; // the shock wave of the last landing, travelling across the floor
  #look = { x: 0, y: 0, tx: 0, ty: 0, next: 1 };
  #blinkAt = 2.5;
  #nextHop = 1;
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

    const R = Math.min(w * 0.17, h * 0.165);
    const floorY = h * 0.8;
    this.#move(dt, time, tempo, beat, R, w);
    const hue = 305 + this.#hueStep + this.#excite * time * 9; // calm: pink and violet; awake: the colours drift round
    const centreX = w / 2 + this.#x * R;

    this.#drawBackdrop(ctx, w, h, floorY, time, hue, tempo.pulse, R);
    this.#drawBubbles(ctx, w, floorY, dt, hue);
    this.#drawShadow(ctx, centreX, floorY, R, hue);
    this.#drawStrands(ctx, centreX, floorY, R, time, hue);
    this.#drawDrops(ctx, w, dt, floorY, R, hue);
    this.#fanPulse = tempo.pulse;
    this.#drawBlob(ctx, centreX, floorY, R, time, hue, tempo.pulse);
  }

  // A smoothed 32-slot copy of the spectrum for the body outline, three band levels, and how awake the blob is.
  #analyse(norms, dt) {
    const n = norms.length;
    const attack = 1 - Math.exp(-dt / 0.04);
    const release = 1 - Math.exp(-dt / 0.38);
    for (let k = 0; k < SLOTS; k++) {
      let target = 0;
      if (n > 0) {
        const from = Math.floor((k / SLOTS) * n);
        const to = Math.max(from + 1, Math.floor(((k + 1) / SLOTS) * n));
        let sum = 0;
        for (let i = from; i < to && i < n; i++) sum += norms[i];
        target = sum / (to - from);
      }
      this.#levels[k] += (target - this.#levels[k]) * (target > this.#levels[k] ? attack : release);
    }
    const average = (from, to) => {
      let sum = 0;
      for (let k = from; k < to; k++) sum += this.#levels[k];
      return sum / (to - from);
    };
    this.#bass = Math.min(1, average(0, 4) * 1.4);
    this.#mid = Math.min(1, average(4, 14) * 1.6);
    this.#treble = Math.min(1, average(14, SLOTS) * 2.2);
    const target = Math.min(1, ((this.#bass + this.#mid + this.#treble) / 3) * 1.7);
    this.#loud += (target - this.#loud) * (1 - Math.exp(-dt / (target > this.#loud ? 0.3 : 1.2)));
    this.#excite = smoothstep(0.03, 0.3, this.#loud);
  }

  #color(hue, saturation, lightness, alpha = 1) {
    const rgb = soften(hslToRgb(((hue % 360) + 360) % 360, saturation, lightness), this.#soft);
    return `rgba(${rgb.join(', ')}, ${alpha})`;
  }

  // ─── Movement ─────────────────────────────────────────────────────────────

  #move(dt, time, tempo, beat, R, w) {
    const excite = this.#excite;
    const grounded = this.#height <= 0.001 && this.#vy <= 0;
    // A flip is a hop that is higher and turns the blob once round before it lands, forwards or backwards.
    const hop = (height, drops, flip = false) => {
      this.#vy = Math.sqrt(2 * GRAVITY * (flip ? Math.min(1.1, Math.max(0.8, height)) : Math.min(0.55, height)));
      this.#squash = -0.22;
      this.#squashV = 0;
      this.#spawnDrops(flip ? drops + 4 : drops, R);
      this.#jiggle = Math.max(this.#jiggle, 0.45);
      this.#kick(-0.6, theta => Math.cos(2 * theta));
      this.#flipAngle = 0;
      this.#flipSpin = flip ? (Math.random() < 0.5 ? -1 : 1) * (TAU / ((2 * this.#vy) / GRAVITY)) : 0;
    };

    if (beat && excite > 0.05 && tempo.beat % 4 === 0) this.#hueTarget += 34; // the first beat of a bar steps the colour on
    if (HOPS && beat && excite > 0.05 && grounded) {
      // Hop so that the flight lasts most of a beat (a bit shorter for quiet music), then land on the next one.
      const flight = Math.min(0.75, Math.max(0.25, tempo.period * 0.85)) * (0.7 + 0.3 * Math.min(1, this.#bass + 0.3 * tempo.pulse));
      const downbeat = tempo.beat % 4 === 0;
      hop((GRAVITY * flight * flight) / 8, 1 + Math.round(3 * this.#bass), downbeat && excite > 0.4 && Math.random() < 0.15);
      if (downbeat) {
        // The first beat of a bar: a new colour and a new place to dance.
        this.#targetX = (Math.random() * 2 - 1) * Math.min(1.6, (w * 0.3) / R);
      }
    } else if (HOPS && excite < 0.25 && grounded && time > this.#nextHop) {
      hop(0.2, 0, Math.random() < 0.05); // now and then it flips just for fun
      this.#nextHop = time + 2.2 + Math.random() * 2.5;
    }
    if (excite < 0.1) this.#targetX *= Math.exp(-dt / 4);

    // Ballistic hop; landing hits the squash spring.
    if (this.#height > 0 || this.#vy > 0) {
      this.#vy -= GRAVITY * dt;
      this.#height += this.#vy * dt;
      this.#flipAngle += this.#flipSpin * dt;
      if (this.#height <= 0) {
        this.#height = 0;
        this.#flipAngle = 0;
        this.#flipSpin = 0;
        this.#squashV += -this.#vy * 0.95;
        this.#kick(-this.#vy * 0.2, theta => Math.cos(2 * theta));
        this.#ring = { x: w / 2 + this.#x * R, t0: time, power: Math.min(1, -this.#vy / 6) };
        this.#jiggle = Math.max(this.#jiggle, Math.min(1, -this.#vy / 6));
        this.#vy = 0;
      }
    }
    this.#squashV += (-170 * this.#squash - 8 * this.#squashV) * dt;
    this.#squash += this.#squashV * dt;

    const previousX = this.#x;
    this.#x += (this.#targetX - this.#x) * (1 - Math.exp(-dt / 0.45));
    this.#hueStep += (this.#hueTarget - this.#hueStep) * (1 - Math.exp(-dt / 0.25));
    const stretchTo = 1 + 0.12 * this.#bass + 0.14 * tempo.pulse * excite + 0.05 * this.#mid;
    this.#stretch += (stretchTo - this.#stretch) * (1 - Math.exp(-dt / (stretchTo > this.#stretch ? 0.05 : 0.25)));

    // The strings stay stuck where it took off while it is in the air.
    if (this.#height <= 0) this.#anchorX = w / 2 + this.#x * R;
    this.#jiggle *= Math.exp(-dt / 0.45);
    this.#nextDrip -= dt;
    if (this.#nextDrip <= 0 && this.#flipAngle === 0) {
      this.#spawnDrip(R);
      this.#nextDrip = excite > 0.2 ? 0.3 + Math.random() * 0.5 : 1 + Math.random() * 1.2;
    }

    // Where the eyes are looking: the way it is travelling, otherwise somewhere at random.
    const look = this.#look;
    if (time > look.next) {
      look.tx = Math.random() * 2 - 1;
      look.ty = Math.random() * 1.2 - 0.6;
      look.next = time + 0.7 + Math.random() * 1.6;
    }
    const velocity = dt > 0 ? (this.#x - previousX) / dt : 0;
    const goalX = Math.abs(velocity) > 0.3 ? Math.sign(velocity) : look.tx;
    const velocityBefore = this.#vel;
    this.#vel += (velocity - this.#vel) * (1 - Math.exp(-dt / 0.12));
    const push = Math.max(-0.5, Math.min(0.5, (this.#vel - velocityBefore) * 2)); // inertia: the jelly slops the other way
    if (push !== 0) this.#kick(-push, theta => Math.cos(theta));
    if (beat && excite > 0.05) {
      const at = Math.random() * TAU;
      this.#kick(0.08 * (0.5 + this.#bass), theta => Math.max(0, Math.cos(theta - at)) ** 3); // a bump that runs round the body
    }
    this.#wobble(dt);
    look.x += (goalX - look.x) * (1 - Math.exp(-dt / 0.1));
    look.y += (look.ty - look.y) * (1 - Math.exp(-dt / 0.1));
  }

  #spawnDrops(count, R) {
    for (let k = 0; k < count && this.#drops.length < MAX_DROPS; k++) {
      const angle = -Math.PI / 2 + (Math.random() * 2 - 1) * 1.25;
      const speed = (2.5 + Math.random() * 4) * R;
      this.#drops.push({
        x: (this.#x + Math.cos(angle) * 0.9) * R,
        y: (this.#height + 0.9 + Math.sin(-angle) * 0.9) * R,
        vx: Math.cos(angle) * speed * 0.7,
        vy: -Math.sin(angle) * speed,
        r: (0.05 + Math.random() * 0.09) * R,
        age: 0,
        life: 1.4 + Math.random() * 1.6,
        hue: Math.random() * 70 - 20
      });
    }
  }

  // How far the spine leans (radians from straight up) at `f` of the way up the figure. It is planted at the base and a wave runs up
  // it, so the lean grows towards the top: in gusts that come and go, and harder on every beat, the head swings far over to
  // either side and sometimes right over, upside down.
  #angle(f, time) {
    const gust = 0.5 + 0.5 * Math.sin(time * 0.6 + 1.5 * Math.sin(time * 0.37)); // slow gusts: calm spells and wild ones
    const energy = 0.2 + 0.8 * this.#excite;
    const wave = 0.8 * Math.sin(2 * f - time * 2.4) + 0.2 * Math.sin(3.4 * f - time * 3.8 + 1.7);
    return (0.35 + 3.4 * energy * (0.25 + 0.75 * gust)) * (1 + 0.35 * this.#fanPulse) * f ** 1.2 * wave;
  }

  // Builds the spine by walking up it piece by piece, turning by the lean angle each time, but never kinking tighter than the body
  // is wide (or the inside of a bend would fold over itself). The head cannot go through the floor.
  #updateSpine(time) {
    const length = FIGURE_HEIGHT / SPINE_STEPS;
    let x = 0;
    let h = 0;
    let previous = this.#angle(0, time);
    this.#spineX[0] = 0;
    this.#spineH[0] = 0;
    this.#spineA[0] = previous;
    for (let k = 1; k <= SPINE_STEPS; k++) {
      const wanted = this.#angle(k / SPINE_STEPS, time);
      const angle = previous + Math.max(-MAX_TURN, Math.min(MAX_TURN, wanted - previous));
      const middle = (previous + angle) / 2;
      x += Math.sin(middle) * length;
      h = Math.max(0.25, h + Math.cos(middle) * length);
      this.#spineX[k] = x;
      this.#spineH[k] = h;
      this.#spineA[k] = angle;
      previous = angle;
    }
  }

  // The spine at `h` R along it: where it is, and which way it leans. Beyond the top it carries straight on.
  #spineAt(h) {
    const at = Math.min(SPINE_STEPS, Math.max(0, (h / FIGURE_HEIGHT) * SPINE_STEPS));
    const i = Math.min(SPINE_STEPS - 1, Math.floor(at));
    const t = at - i;
    const a = this.#spineA[i] + (this.#spineA[i + 1] - this.#spineA[i]) * t;
    const extra = Math.max(0, h - FIGURE_HEIGHT);
    return {
      x: this.#spineX[i] + (this.#spineX[i + 1] - this.#spineX[i]) * t + Math.sin(a) * extra,
      h: this.#spineH[i] + (this.#spineH[i + 1] - this.#spineH[i]) * t + Math.cos(a) * extra,
      a
    };
  }

  // Where something that sits `u` R to the right of the spine, `h` R along it, ends up once the figure is bent. In R, relative to the
  // body (which stands on its legs, LEG above the floor), y pointing down.
  #warp(u, h) {
    const spine = this.#spineAt(h);
    return { x: spine.x + u * Math.cos(spine.a), y: -(spine.h - u * Math.sin(spine.a)) + LEG };
  }

  // Pushes the jelly: `pattern(theta)` gives each outline point its share of the push.
  #kick(strength, pattern) {
    for (let i = 0; i < POINTS; i++) this.#offV[i] += strength * pattern((i / POINTS) * TAU);
  }

  // Every outline point is a spring tied to its neighbours, so a push travels round the body as a ripple and rings for a while.
  #wobble(dt) {
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / steps;
    for (let step = 0; step < steps; step++) {
      for (let i = 0; i < POINTS; i++) {
        const before = this.#off[(i + POINTS - 1) % POINTS];
        const after = this.#off[(i + 1) % POINTS];
        const accel = -85 * this.#off[i] + 130 * ((before + after) / 2 - this.#off[i]) - 4.5 * this.#offV[i];
        this.#offV[i] += accel * h;
      }
      for (let i = 0; i < POINTS; i++) this.#off[i] = Math.max(-0.2, Math.min(0.25, this.#off[i] + this.#offV[i] * h));
    }
  }

  // A slow drip sliding off the lower side of the body, wherever the body is.
  #spawnDrip(R) {
    if (this.#drops.length >= MAX_DROPS) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    const i = Math.round((side > 0 ? 0.03 + Math.random() * 0.15 : 0.32 + Math.random() * 0.15) * POINTS);
    const above = this.#height + LEG - this.#py[i]; // height above the floor, in R
    if (above < 0.3) return;
    this.#drops.push({
      x: (this.#x + this.#px[i]) * R,
      y: above * R,
      vx: 0,
      vy: 0,
      r: (0.06 + Math.random() * 0.05) * R,
      age: 0,
      life: 3,
      hue: Math.random() * 40 - 10
    });
  }

  // ─── Scenery ──────────────────────────────────────────────────────────────

  #drawBackdrop(ctx, w, h, floorY, time, hue, pulse, R) {
    const excite = this.#excite;
    const sky = ctx.createLinearGradient(0, 0, 0, floorY);
    sky.addColorStop(0, this.#color(hue + 220, 0.6, 0.04 + 0.03 * excite));
    sky.addColorStop(1, this.#color(hue + 250, 0.65, 0.12 + 0.1 * excite));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, floorY);

    // A glow behind the blob that swells with the music and flashes on the beat.
    const cx = w / 2 + this.#x * R;
    const cy = floorY - R * 1.2;
    const glow = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * (2.6 + 1.2 * this.#bass));
    glow.addColorStop(0, this.#color(hue, 1, 0.55, 0.12 + 0.3 * excite * (0.6 + 0.4 * this.#loud) + 0.18 * pulse));
    glow.addColorStop(1, this.#color(hue, 1, 0.5, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, floorY);

    // Floor: a perspective grid of panels that light up with the music.
    const floor = ctx.createLinearGradient(0, floorY, 0, h);
    floor.addColorStop(0, this.#color(hue + 250, 0.5, 0.1 + 0.06 * excite));
    floor.addColorStop(1, this.#color(hue + 250, 0.5, 0.03));
    ctx.fillStyle = floor;
    ctx.fillRect(0, floorY, w, h - floorY);
    this.#drawPanels(ctx, w, h, floorY, time, hue, pulse, R);
    ctx.strokeStyle = this.#color(hue + 150, 1, 0.7, 0.5 + 0.4 * excite);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(w, floorY);
    ctx.stroke();
  }

  // Every floor panel is a light: the columns are an equaliser (bass in the middle, treble at the edges) that fills up
  // from the front, the beat flashes a checkerboard, and each landing sends a ring of light out across the floor.
  #drawPanels(ctx, w, h, floorY, time, hue, pulse, R) {
    const excite = this.#excite;
    const depth = h - floorY;
    const rowY = row => floorY + depth * (row / PANEL_ROWS) ** 2;
    // x of a column edge at a given row: converging on a vanishing point at the horizon
    const edgeX = (edge, row) => {
      const t = row / PANEL_ROWS;
      const spread = w * (0.012 + (0.1 - 0.012) * t);
      return w / 2 + (edge - PANEL_COLS / 2) * spread;
    };
    const ringAge = time - this.#ring.t0;
    const ringRadius = ringAge * R * 7;
    const ringStrength = ringAge < 1.2 ? this.#ring.power * (1 - ringAge / 1.2) : 0;

    for (let row = 0; row < PANEL_ROWS; row++) {
      const y0 = rowY(row);
      const y1 = rowY(row + 1);
      const near = (row + 1) / PANEL_ROWS;
      for (let col = 0; col < PANEL_COLS; col++) {
        const fromMiddle = Math.abs(col + 0.5 - PANEL_COLS / 2) / (PANEL_COLS / 2);
        const level = Math.min(1, this.#levels[Math.min(SLOTS - 1, Math.floor(fromMiddle * SLOTS * 0.8))] * 1.5);
        // the equaliser fills up from the front: louder bands light more rows
        let glow = Math.max(0, Math.min(1, level * PANEL_ROWS * 1.1 - (PANEL_ROWS - 1 - row)));
        if ((row + col) % 2 === 0) glow += 0.32 * pulse * excite; // beat checkerboard
        if (ringStrength > 0) {
          const cx = (edgeX(col, row + 0.5) + edgeX(col + 1, row + 0.5)) / 2;
          const cy = (y0 + y1) / 2;
          const distance = Math.hypot(cx - this.#ring.x, (cy - floorY) * 2.5);
          glow += ringStrength * Math.exp(-(((distance - ringRadius) / (R * 0.8)) ** 2));
        }
        glow = Math.min(1, glow * excite + glow * 0.25 * (1 - excite));
        const x0a = edgeX(col, row);
        const x1a = edgeX(col + 1, row);
        const x0b = edgeX(col, row + 1);
        const x1b = edgeX(col + 1, row + 1);
        ctx.fillStyle = this.#color(hue + 150 + col * 9 - row * 6, 1, 0.38 + 0.34 * glow, 0.05 + 0.2 * near * excite + 0.7 * glow);
        ctx.beginPath();
        ctx.moveTo(x0a + 1, y0 + 1);
        ctx.lineTo(x1a - 1, y0 + 1);
        ctx.lineTo(x1b - 1.5, y1 - 1.5);
        ctx.lineTo(x0b + 1.5, y1 - 1.5);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Sticky strings between the feet and the floor while it is in the air: thick at take-off, thinning as it rises, with a bead of
  // goo sliding down each one, until they snap.
  #drawStrands(ctx, centreX, floorY, R, time, hue) {
    const rise = this.#height;
    const alpha = 1 - smoothstep(0.7, 1.3, rise);
    if (rise < 0.02 || alpha < 0.02) return;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      const fromX = centreX + side * 0.55 * R;
      const fromY = floorY - rise * R - 0.06 * R;
      const toX = this.#anchorX + side * 0.4 * R;
      const toY = floorY + 0.03 * R;
      const thick = (R * 0.22) / (1 + rise * 3.2);
      const sway = Math.sin(time * 8 + side) * R * 0.05 * rise;
      const cx = (fromX + toX) / 2 + sway - side * R * 0.08;
      const cy = (fromY + toY) / 2 + R * 0.12 * Math.min(1, rise);
      ctx.beginPath();
      ctx.moveTo(fromX, fromY);
      ctx.quadraticCurveTo(cx, cy, toX, toY);
      ctx.lineWidth = thick + Math.max(2, R * 0.03);
      ctx.strokeStyle = this.#color(hue + 40, 0.9, 0.75, 0.5 * alpha);
      ctx.stroke();
      ctx.lineWidth = thick;
      ctx.strokeStyle = this.#limbColor(hue, alpha);
      ctx.stroke();
      const t = 0.55; // a bead of goo on the string
      const bx = (1 - t) * (1 - t) * fromX + 2 * (1 - t) * t * cx + t * t * toX;
      const by = (1 - t) * (1 - t) * fromY + 2 * (1 - t) * t * cy + t * t * toY;
      ctx.fillStyle = this.#limbColor(hue + 10, alpha);
      ctx.beginPath();
      ctx.ellipse(bx, by, thick * 1.5, thick * 2, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath(); // a little sticky patch where the string is stuck to the floor
      ctx.ellipse(toX, toY, thick * 2.4, thick * 0.6, 0, 0, TAU);
      ctx.fill();
    }
  }

  // Bubbles drifting up; the treble makes them twinkle and speeds them along.
  #drawBubbles(ctx, w, floorY, dt, hue) {
    const lively = 0.5 + this.#excite * 1.5 + this.#treble * 2;
    ctx.lineWidth = 1.5;
    for (const bubble of this.#bubbles) {
      bubble.y -= bubble.speed * lively * dt;
      if (bubble.y < -0.05) {
        bubble.y = 1.02;
        bubble.x = Math.random();
      }
      bubble.phase += dt * 2;
      const x = (bubble.x + Math.sin(bubble.phase) * 0.01) * w;
      const y = bubble.y * floorY;
      const radius = bubble.size * (3 + 7 * this.#treble);
      ctx.strokeStyle = this.#color(hue + 60 + bubble.size * 40, 0.9, 0.7, 0.2 + 0.5 * this.#treble + 0.1 * Math.sin(bubble.phase));
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.stroke();
    }
  }

  #drawShadow(ctx, centreX, floorY, R, hue) {
    const up = Math.min(2, this.#height);
    const spread = 1.15 * (1 - 0.22 * up) * (1 + 0.15 * this.#squash);
    ctx.save();
    ctx.translate(centreX, floorY + R * 0.04);
    ctx.scale(1, 0.18);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, R * spread * 1.3);
    shadow.addColorStop(0, this.#color(hue, 1, 0.6, (0.3 + 0.3 * this.#excite) * (1 - 0.3 * up)));
    shadow.addColorStop(1, this.#color(hue, 1, 0.5, 0));
    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.arc(0, 0, R * spread * 1.3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Droplets flung off the body: they arc through the air and bounce on the floor until they fade.
  #drawDrops(ctx, w, dt, floorY, R, hue) {
    for (let i = this.#drops.length - 1; i >= 0; i--) {
      const drop = this.#drops[i];
      drop.age += dt;
      if (drop.age > drop.life) {
        this.#drops.splice(i, 1);
        continue;
      }
      drop.vy -= DROP_GRAVITY * R * dt;
      drop.x += drop.vx * dt;
      drop.y += drop.vy * dt;
      if (drop.y < drop.r) {
        // It lands with a splat: a flat smear on the floor that fades.
        this.#splats.push({ x: w / 2 + drop.x, r: drop.r, age: 0, hue: drop.hue });
        this.#drops.splice(i, 1);
        continue;
      }
      const t = drop.age / drop.life;
      ctx.fillStyle = this.#color(hue + drop.hue, 0.85, 0.62, 0.9 * (1 - t * t));
      ctx.beginPath();
      ctx.ellipse(w / 2 + drop.x, floorY - drop.y, drop.r, drop.r * (1 + Math.min(0.5, Math.abs(drop.vy) / (R * 14))), 0, 0, TAU);
      ctx.fill();
    }
    for (let i = this.#splats.length - 1; i >= 0; i--) {
      const splat = this.#splats[i];
      splat.age += dt;
      if (splat.age > 2.2) {
        this.#splats.splice(i, 1);
        continue;
      }
      const t = splat.age / 2.2;
      ctx.fillStyle = this.#color(hue + splat.hue, 0.85, 0.55, 0.8 * (1 - t));
      ctx.beginPath();
      ctx.ellipse(splat.x, floorY + R * 0.06, splat.r * (1.8 + 0.8 * Math.min(1, splat.age * 6)), splat.r * 0.35, 0, 0, TAU);
      ctx.fill();
    }
  }

  // ─── The blob ─────────────────────────────────────────────────────────────

  // Fills the outline arrays, in R units relative to the floor contact point (so the body is above, y negative).
  #shape(time) {
    // The body keeps its capsule shape: only a very slight wobble, and it stretches along its length instead (thinner as it gets
    // longer, so it keeps its volume), longer with the bass and the beat.
    const wobble = 0.008 + 0.012 * this.#excite;
    const stretch = this.#stretch + 0.02 * Math.sin(time * 1.8) * this.#excite;
    const width = 1 / Math.sqrt(stretch);
    for (let i = 0; i < POINTS; i++) {
      const theta = (i / POINTS) * TAU;
      const modes = wobble * Math.sin(2 * theta + time * 1.3) + wobble * 0.7 * Math.sin(3 * theta - time * 1.9) + this.#jiggle * 0.02 * Math.sin(2 * theta + time * 14);
      const r = 1 + modes + this.#off[i] * 0.35;
      const length = -Math.min(0, -1.3 + Math.sin(theta) * r * 1.25); // tall, and flat where it sits on the floor
      const height = LEG + length * stretch;
      const bent = this.#warp(Math.cos(theta) * r * 0.85 * width, height);
      this.#ph[i] = height;
      this.#px[i] = bent.x;
      this.#py[i] = bent.y;
    }
  }

  #outline(ctx, R) {
    const n = POINTS;
    ctx.beginPath();
    ctx.moveTo(((this.#px[n - 1] + this.#px[0]) / 2) * R, ((this.#py[n - 1] + this.#py[0]) / 2) * R);
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      ctx.quadraticCurveTo(this.#px[i] * R, this.#py[i] * R, ((this.#px[i] + this.#px[next]) / 2) * R, ((this.#py[i] + this.#py[next]) / 2) * R);
    }
    ctx.closePath();
  }

  #drawBlob(ctx, centreX, floorY, R, time, hue, pulse) {
    const excite = this.#excite;
    this.#updateSpine(time);
    this.#shape(time);
    const stretch = -0.2 * Math.min(1, Math.abs(this.#vy) / 6);
    const deflate = smoothstep(0.55, 1, 0.5 + 0.5 * Math.sin(time * 0.45) * Math.sin(time * 0.83 + 1)) * excite; // now and then it sags, then fills out again
    const squash = Math.max(-0.35, Math.min(0.55, this.#squash + stretch + 0.1 * deflate + 0.03 * Math.sin(time * 2.4) * (1 - excite)));
    const sy = 1 - squash;
    const sx = 1 / sy;

    ctx.save();
    ctx.translate(centreX, floorY - this.#height * R);
    // Wind: the whole body sways slowly from its feet, like an inflatable air dancer.
    ctx.rotate((0.04 * Math.sin(time * 1.1) + 0.025 * Math.sin(time * 2.3 + 1) + 0.02 * Math.sin(time * 0.37 + 2)) * (0.7 + 0.8 * this.#excite) + this.#vel * 0.015);
    ctx.transform(1, 0, Math.max(-0.2, Math.min(0.2, 0.03 * this.#vel)), 1, 0, 0); // the top lags behind when it moves sideways
    ctx.scale(sx, sy);

    // Legs first, behind the body: they fold up when the blob crouches to land and spring out for the hop.
    const stand = Math.max(0.3, Math.min(1, 1 - 0.8 * Math.max(0, squash)));
    if (this.#flipAngle !== 0) {
      const pivot = -(1 + LEG * stand) * R; // turn round the middle of the body
      ctx.translate(0, pivot);
      ctx.rotate(this.#flipAngle);
      ctx.translate(0, -pivot);
    }
    this.#drawLegs(ctx, R, time, hue, stand);
    ctx.translate(0, -LEG * stand * R);
    this.#drawArms(ctx, R, time, hue, pulse);

    // Body: translucent jelly, lit from the upper left, with a lighter rim.
    this.#outline(ctx, R);
    const body = ctx.createRadialGradient(-0.3 * R, -2.1 * R, 0.1 * R, 0, -1.3 * R, 2.3 * R);
    body.addColorStop(0, this.#color(hue + 20, 0.85, 0.72, 0.96));
    body.addColorStop(0.5, this.#color(hue, 0.8, 0.5, 0.94));
    body.addColorStop(1, this.#color(hue - 20, 0.8, 0.3, 0.92));
    ctx.fillStyle = body;
    ctx.fill();
    ctx.lineWidth = Math.max(2, R * 0.03);
    ctx.strokeStyle = this.#color(hue + 40, 0.9, 0.8, 0.6 + 0.3 * pulse);
    ctx.stroke();

    // Bubbles trapped inside the jelly, and a glossy highlight
    ctx.save();
    ctx.clip();
    ctx.fillStyle = this.#color(hue + 40, 0.9, 0.85, 0.2);
    for (let k = 0; k < 6; k++) {
      const a = time * 0.4 * (1 + (k % 3) * 0.3) + k * 1.9;
      ctx.beginPath();
      const spot = this.#warp(Math.cos(a) * 0.45, LEG + 1.3 - Math.sin(a * 1.3) * 0.8);
      ctx.arc(spot.x * R, spot.y * R, R * (0.05 + 0.03 * (k % 3)), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    const shine = this.#warp(-0.26, LEG + 2);
    const dot = this.#warp(-0.62, LEG + 1.75);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath();
    ctx.ellipse(shine.x * R, shine.y * R, 0.2 * R, 0.13 * R, -0.6 + this.#spineAt(LEG + 2).a, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.beginPath();
    ctx.arc(dot.x * R, dot.y * R, 0.05 * R, 0, TAU);
    ctx.fill();

    this.#drawAntenna(ctx, R, time, hue);
    ctx.save();
    const faceHeight = LEG + 1.55;
    const face = this.#warp(0, faceHeight);
    ctx.translate(face.x * R, face.y * R); // the face sits on the spine: it moves and leans with the body at its height
    ctx.rotate(this.#spineAt(faceHeight).a);
    ctx.translate(0, 1.55 * R);
    // and it slides about on the jelly: it lags sideways and sinks on impact
    ctx.translate(Math.max(-0.14, Math.min(0.14, -0.03 * this.#vel)) * R, Math.max(-0.15, Math.min(0.15, this.#squashV * 0.012)) * R);
    this.#drawFace(ctx, R, time, hue, pulse);
    ctx.restore();
    ctx.restore();
  }

  #limbColor(hue, alpha = 0.96) {
    return this.#color(hue, 0.8, 0.46, alpha);
  }

  // A limb is a chain of points with a wave running along it, drawn as a tapered ribbon with a lighter rim, so it wobbles like
  // jelly instead of following one smooth arc. `offset(t)` is how far the chain is pushed sideways at t = 0 (start) to 1 (end).
  // Returns where the end of the limb is.
  #limb(ctx, from, control, to, offset, widthFrom, widthTo, hue, shift) {
    const steps = 14;
    const left = [];
    const right = [];
    let tip = to;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const m = 1 - t;
      const x = m * m * from.x + 2 * m * t * control.x + t * t * to.x;
      const y = m * m * from.y + 2 * m * t * control.y + t * t * to.y;
      const dx = 2 * m * (control.x - from.x) + 2 * t * (to.x - control.x);
      const dy = 2 * m * (control.y - from.y) + 2 * t * (to.y - control.y);
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;
      const o = offset(t);
      const half = (widthFrom + (widthTo - widthFrom) * t) / 2;
      const px = x + nx * o + (shift ? shift(y) : 0);
      const py = y + ny * o;
      left.push([px + nx * half, py + ny * half]);
      right.push([px - nx * half, py - ny * half]);
      if (k === steps) tip = { x: px, y: py };
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i <= steps; i++) ctx.lineTo(left[i][0], left[i][1]);
    for (let i = steps; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.fillStyle = this.#limbColor(hue);
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, widthFrom * 0.1);
    ctx.strokeStyle = this.#color(hue + 40, 0.9, 0.7, 0.55);
    ctx.stroke();
    return tip;
  }

  // Stubby wobbly legs with round feet. The feet stay on the floor contact point; the hips ride on the body.
  #drawLegs(ctx, R, time, hue, stand) {
    const lift = LEG * stand * R;
    const amp = R * (0.04 + 0.04 * this.#excite + 0.05 * this.#jiggle);
    for (const side of [-1, 1]) {
      const footX = side * (0.52 + 0.1 * (1 - stand)) * R;
      const bend = side * (0.16 + 0.12 * (1 - stand)) * R; // knees poke outwards as it crouches
      this.#limb(
        ctx,
        { x: side * 0.32 * R, y: -lift - 0.1 * R },
        { x: side * 0.32 * R + bend, y: -lift / 2 },
        { x: footX, y: -0.06 * R },
        t => amp * Math.sin(Math.PI * t) * Math.sin(t * 4 - time * 2.8 + side),
        R * 0.25,
        R * 0.2,
        hue - 10,
        y => this.#spineAt(-y / R).x * R
      );
      ctx.fillStyle = this.#color(hue - 20, 0.8, 0.34);
      ctx.beginPath();
      ctx.ellipse(footX + side * 0.1 * R, -0.06 * R, R * 0.23, R * 0.11, 0, 0, TAU);
      ctx.fill();
    }
  }

  // Noodly wobbly arms that swing up on every beat, flail with the mids and hang loose when it is quiet.
  #drawArms(ctx, R, time, hue, pulse) {
    const excite = this.#excite;
    const amp = R * (0.04 + 0.06 * excite);
    for (const side of [-1, 1]) {
      const shoulder = side > 0 ? RIGHT_SHOULDER : LEFT_SHOULDER;
      const height = this.#ph[shoulder];
      const spine = this.#spineAt(height);
      const sx = (this.#px[shoulder] * 0.88 + spine.x * 0.12) * R; // tucked a little into the body
      const sy = this.#py[shoulder] * R;
      // The arms hang down and out from the body's own lean, and carry on the body's curve a moment late, so they move with it.
      const f = height / FIGURE_HEIGHT;
      const curve = Math.max(-1, Math.min(1, 0.7 * (this.#angle(Math.min(1, f + 0.35), time - 0.12) - this.#angle(f, time - 0.12))));
      const rest = Math.PI / 2 + 0.55 - 0.3 * pulse; // hanging a little below horizontal, lifting a little on the beat
      const sway = Math.sin(time * 1.7 + side) * 0.08;
      const a1 = spine.a + side * rest + 0.5 * curve + sway;
      const a2 = spine.a + side * rest + curve + sway;
      const length = R * 1.25 * (1 + 0.05 * pulse);
      const mid = { x: sx + (length / 2) * Math.sin(a1), y: sy - (length / 2) * Math.cos(a1) };
      const to = { x: mid.x + (length / 2) * Math.sin(a2), y: mid.y - (length / 2) * Math.cos(a2) };
      const tip = this.#limb(
        ctx,
        { x: sx, y: sy },
        { x: 2 * mid.x - 0.5 * (sx + to.x), y: 2 * mid.y - 0.5 * (sy + to.y) }, // so that the curve passes through the middle
        to,
        t => amp * t * Math.sin(t * 5 - time * 4 + side * 1.3), // a little ripple along the arm
        R * 0.22,
        R * 0.14,
        hue
      );
      // A round mitten for a hand
      ctx.fillStyle = this.#limbColor(hue + 10);
      ctx.strokeStyle = this.#color(hue + 40, 0.9, 0.7, 0.55);
      ctx.lineWidth = Math.max(1.5, R * 0.025);
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, R * 0.15, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
  }

  // A curly antenna on top whose bead lights up with the treble.
  #drawAntenna(ctx, R, time, hue) {
    const topX = this.#px[TOP_POINT] * R;
    const topY = this.#py[TOP_POINT] * R;
    const sway = Math.sin(time * 3) * 0.12 + Math.sin(time * 17) * 0.1 * this.#treble + Math.sin(time * 13) * 0.3 * this.#jiggle - 0.05 * this.#vel;
    const beadX = topX + (0.22 + sway) * R;
    const beadY = topY - 0.5 * R;
    ctx.strokeStyle = this.#color(hue - 10, 0.8, 0.35);
    ctx.lineWidth = Math.max(2, R * 0.045);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(topX, topY + R * 0.05);
    ctx.quadraticCurveTo(topX - 0.18 * R, topY - 0.3 * R, beadX, beadY);
    ctx.stroke();
    const radius = R * (0.09 + 0.05 * this.#treble);
    const halo = ctx.createRadialGradient(beadX, beadY, 0, beadX, beadY, radius * 4);
    halo.addColorStop(0, this.#color(hue + 170, 1, 0.7, 0.2 + 0.6 * this.#treble));
    halo.addColorStop(1, this.#color(hue + 170, 1, 0.6, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(beadX, beadY, radius * 4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = this.#color(hue + 170, 1, 0.78);
    ctx.beginPath();
    ctx.arc(beadX, beadY, radius, 0, TAU);
    ctx.fill();
  }

  #drawFace(ctx, R, time, hue, pulse) {
    const excite = this.#excite;
    // Blink every few seconds
    let blink = 1;
    if (time > this.#blinkAt) {
      const into = time - this.#blinkAt;
      blink = Math.min(1, Math.max(0.08, Math.abs(1 - into / 0.07)));
      if (into > 0.14) this.#blinkAt = time + 2.5 + Math.random() * 3.5;
    }
    const eyeRadius = R * 0.25 * (1 + 0.3 * this.#bass + 0.12 * pulse);
    const eyeY = -1.95 * R - this.#treble * 0.05 * R;
    for (const side of [-1, 1]) {
      const ex = side * 0.3 * R;
      ctx.save();
      ctx.translate(ex, eyeY);
      ctx.scale(1, blink);
      ctx.fillStyle = '#fbf9ff';
      ctx.beginPath();
      ctx.arc(0, 0, eyeRadius, 0, TAU);
      ctx.fill();
      const reach = eyeRadius * 0.38;
      const px = this.#look.x * reach;
      const py = this.#look.y * reach;
      ctx.fillStyle = '#1b1233';
      ctx.beginPath();
      ctx.arc(px, py, eyeRadius * (0.5 + 0.08 * this.#bass), 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(px - eyeRadius * 0.16, py - eyeRadius * 0.18, eyeRadius * 0.15, 0, TAU);
      ctx.fill();
      ctx.restore();
      // Eyebrows: raised and arched by the treble
      ctx.strokeStyle = this.#color(hue - 10, 0.8, 0.28);
      ctx.lineWidth = Math.max(2, R * 0.05);
      ctx.lineCap = 'round';
      const lift = eyeRadius * (1.2 + 0.7 * this.#treble + 0.4 * excite);
      ctx.beginPath();
      ctx.moveTo(ex - side * eyeRadius * 0.85, eyeY - lift + eyeRadius * 0.15 * side);
      ctx.quadraticCurveTo(ex, eyeY - lift - eyeRadius * 0.35, ex + side * eyeRadius * 0.85, eyeY - lift + eyeRadius * 0.15 * -side * 0.5);
      ctx.stroke();
      // Rosy cheeks
      ctx.fillStyle = this.#color(hue + 60, 0.9, 0.75, 0.22);
      ctx.beginPath();
      ctx.ellipse(side * 0.6 * R, -1.45 * R, R * 0.13, R * 0.08, 0, 0, TAU);
      ctx.fill();
    }

    // Mouth: a smile when it is quiet, wide open and singing when it is loud.
    const open = Math.min(1, this.#loud * 1.4 + 0.35 * pulse) * smoothstep(0.05, 0.3, excite + pulse * 0.3);
    const mouthY = -1.2 * R;
    if (open < 0.08) {
      ctx.strokeStyle = '#3a1448';
      ctx.lineWidth = Math.max(2, R * 0.04);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, mouthY - R * 0.14, R * 0.24, 0.25 * Math.PI, 0.75 * Math.PI);
      ctx.stroke();
    } else {
      const width = R * (0.22 + 0.16 * open);
      const height = R * (0.05 + 0.32 * open);
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, mouthY, width, height, 0, 0, TAU);
      ctx.fillStyle = '#2a0d3c';
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = this.#color(hue + 330, 0.8, 0.65);
      ctx.beginPath();
      ctx.ellipse(0, mouthY + height * 0.9, width * 0.7, height * 0.6, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
