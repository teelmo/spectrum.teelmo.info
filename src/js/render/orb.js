import { hslToRgb, softAmount, soften } from '../lib/colors.js';

// "Orb" style: a wireframe head that wakes up with the music. In silence it is a human face, gently looking around.
// The spectrum is split into a few groups, and each group is randomly handed a different effect (lumps, twist, ripples,
// spikes, stretch, melt, flower folds, colour burst, tunnel trails). The assignment is reshuffled every so often, so the
// picture is driven by the music without being a spectrum in order. Loud music dissolves the face, quiet brings it back.

const TAU = Math.PI * 2;
const CAMERA_DISTANCE = 3.4;
// The grid stops this far (radians) from each pole and is closed with a flat disc, so thin slivers never converge on a point.
const POLE_INSET = 0.16;
const GROUP_EDGES = [0, 0.08, 0.2, 0.38, 0.6, 0.8, 1]; // band-index fractions: bass ... treble (bands are log-spaced)
const GROUPS = GROUP_EDGES.length - 1;
const LUMPS = 0;
const TWIST = 1;
const RIPPLE = 2;
const SPIKES = 3;
const STRETCH = 4;
const MELT = 5;
const FLOWER = 6;
const HUE = 7;
const TUNNEL = 8;
const EFFECTS = 9;
const MAX_SPIKES = 44;
const RESHUFFLE_MIN = 16; // seconds between new random assignments when there is no steady tempo (the upper bound otherwise)
const RESHUFFLE_MAX = 30;
const SHUFFLE_BEATS = 32; // with a steady tempo the shuffle lands on every 32nd beat (8 bars), at least this many seconds apart:
const SHUFFLE_MIN_GAP = 8;
const LIGHT = normalise3(-0.5, 0.55, -0.67); // towards the light, camera space: upper left, in front

// Face relief: [centre u, centre v, width u, width v, height]. u is right, v is up, on the unit sphere's front.
const FEATURES = [
  [0, 0.1, 0.07, 0.2, 0.07], // nose bridge
  [0, -0.12, 0.09, 0.09, 0.17], // nose tip
  [-0.1, -0.15, 0.05, 0.04, 0.05], // nostrils
  [0.1, -0.15, 0.05, 0.04, 0.05],
  [-0.3, 0.16, 0.12, 0.075, -0.13], // eye sockets
  [0.3, 0.16, 0.12, 0.075, -0.13],
  [-0.3, 0.16, 0.055, 0.045, 0.06], // eyeballs
  [0.3, 0.16, 0.055, 0.045, 0.06],
  [-0.28, 0.3, 0.16, 0.045, 0.09], // brow ridges
  [0.28, 0.3, 0.16, 0.045, 0.09],
  [0, 0.58, 0.4, 0.22, 0.05], // forehead
  [-0.46, -0.08, 0.12, 0.1, 0.07], // cheekbones
  [0.46, -0.08, 0.12, 0.1, 0.07],
  [-0.42, -0.36, 0.14, 0.14, -0.04], // cheek hollows
  [0.42, -0.36, 0.14, 0.14, -0.04],
  [0, -0.43, 0.18, 0.028, -0.08], // mouth line
  [0, -0.37, 0.14, 0.035, 0.05], // upper lip
  [0, -0.49, 0.13, 0.04, 0.06], // lower lip
  [0, -0.7, 0.15, 0.1, 0.09] // chin
];

export class Orb {
  #lon = 0;
  #lat = 0;
  #vx = new Float32Array(0); // projected screen x
  #vy = new Float32Array(0);
  #vz = new Float32Array(0); // camera-space depth
  #wx = new Float32Array(0); // camera-space position (before projection), for facing and distance
  #wy = new Float32Array(0);
  #vh = new Float32Array(0); // hue (degrees)
  #va = new Float32Array(0); // local energy 0-1
  #face = new Float32Array(0); // face relief per vertex, fixed for the mesh
  #ringSin = new Float32Array(0);
  #ringCos = new Float32Array(0);
  #colSin = new Float32Array(0);
  #colCos = new Float32Array(0);
  #quadDepth = new Float32Array(0);
  #quadArea = new Float32Array(0);
  #quadFacing = new Float32Array(0);
  #quadShade = new Float32Array(0);
  #order = new Uint32Array(0);
  #styles = new Map();
  #fills = new Map();
  #background = '';
  #backgroundRgb = [11, 13, 20];

  // Music analysis and effect state
  #drive = new Float32Array(GROUPS); // per group: how hard it is hitting right now (levels plus transients)
  #slow = new Float32Array(GROUPS); // per group: slow average, to spot transients
  #weights = Array.from({ length: GROUPS }, () => new Float32Array(EFFECTS)); // group -> effect, eased towards the targets
  #targets = new Int8Array(GROUPS).fill(-1);
  #fx = new Float32Array(EFFECTS);
  #spikes = []; // living spikes: random direction, size and lifetime, so no two look alike
  #spikeDebt = 0; // fractional spawns carried between frames
  #spikeX = new Float32Array(MAX_SPIKES); // per frame: direction, width, sharpness and current height of each spike
  #spikeY = new Float32Array(MAX_SPIKES);
  #spikeZ = new Float32Array(MAX_SPIKES);
  #spikeWidth = new Float32Array(MAX_SPIKES);
  #spikeSharp = new Float32Array(MAX_SPIKES);
  #spikeAmp = new Float32Array(MAX_SPIKES);
  #spikeCount = 0;
  #nextShuffle = 0;
  #lastShuffle = 0;
  #tempo = { pulse: 0, confidence: 0, phase: 0, beat: 0 }; // the shared tracker, set on every draw
  #hueStep = 0; // colour wheel offset that jumps on each bar and eases into place
  #hueTarget = 0;
  #loud = 0;
  #excite = 0; // 0 = quiet (a calm face) ... 1 = going wild

  // Pose and canvas feedback
  #spin = 0;
  #lastTime = 0;
  #primed = false;
  #sizeKey = '';
  #buffer = null;

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w canvas width in CSS px
   * @param {number} h canvas height in CSS px
   * @param {string} background canvas background colour; this style clears (and fades) the canvas itself
   * @param {Float32Array} norms band levels 0-1, bass first
   * @param {object} s current settings
   * @param {number} time seconds
   * @param {import('../dsp/tempo.js').TempoTracker} tempo shared beat and tempo tracker
   * @param {boolean} beat true when a beat was detected in this frame
   */
  draw(ctx, w, h, background, norms, s, time, tempo, beat) {
    this.#tempo = tempo;
    const gap = time - this.#lastTime;
    const dt = Math.min(0.1, Math.max(0, gap));
    this.#lastTime = time;
    if (background !== this.#background) this.#setBackground(background);

    this.#analyse(norms, dt);
    if (beat && this.#tempo.beat % 4 === 0) this.#hueTarget += 36; // the colours step round on the first beat of every bar
    this.#hueStep += (this.#hueTarget - this.#hueStep) * (1 - Math.exp(-dt / 0.25));
    this.#updateEffects(dt, time, beat);
    this.#updateSpikes(dt, time, beat);
    const soft = softAmount(s);
    const feed = Math.min(1, this.#excite * 0.35 + this.#fx[TUNNEL] * 0.9);
    this.#prepareCanvas(ctx, w, h, background, dt, gap, time, feed);
    this.#drawRibbons(ctx, w, h, time, this.#drive[0], soft, 0.45);
    this.#drawMesh(ctx, w, h, s, time, soft);
  }

  // ─── Music -> effects ─────────────────────────────────────────────────────

  #analyse(norms, dt) {
    const n = norms.length;
    let total = 0;
    for (let g = 0; g < GROUPS; g++) {
      const from = Math.min(n - 1, Math.floor(GROUP_EDGES[g] * n));
      const to = Math.max(from + 1, Math.floor(GROUP_EDGES[g + 1] * n));
      let sum = 0;
      let max = 0;
      for (let i = from; i < to; i++) {
        sum += norms[i];
        max = Math.max(max, norms[i]);
      }
      const level = (sum / (to - from)) * 0.6 + max * 0.4;
      total += level;
      // Transients (a level well above its own recent average) hit harder than steady sound.
      const kick = Math.max(0, level - this.#slow[g]);
      this.#slow[g] += (level - this.#slow[g]) * (1 - Math.exp(-dt / 0.35));
      const target = Math.min(1.3, level * 0.8 + kick * 2.2);
      const rate = target > this.#drive[g] ? 1 - Math.exp(-dt / 0.03) : 1 - Math.exp(-dt / 0.18);
      this.#drive[g] += (target - this.#drive[g]) * rate;
    }
    const loudTarget = Math.min(1, (total / GROUPS) * 1.7);
    this.#loud += (loudTarget - this.#loud) * (1 - Math.exp(-dt / (loudTarget > this.#loud ? 0.4 : 1.4)));
    this.#excite = smoothstep(0.03, 0.3, this.#loud);
  }

  #updateEffects(dt, time, beat) {
    // Steady tempo: change the effects on a bar line, in time with the music. Otherwise on a random timer.
    const onBar = beat && this.#tempo.confidence > 0.5 && this.#tempo.beat % SHUFFLE_BEATS === 0 && time - this.#lastShuffle > SHUFFLE_MIN_GAP;
    if (onBar || time >= this.#nextShuffle) {
      this.#shuffle();
      this.#lastShuffle = time;
      this.#nextShuffle = time + RESHUFFLE_MIN + Math.random() * (RESHUFFLE_MAX - RESHUFFLE_MIN);
    }
    const ease = 1 - Math.exp(-dt / 0.7);
    this.#fx.fill(0);
    for (let g = 0; g < GROUPS; g++) {
      const weights = this.#weights[g];
      for (let e = 0; e < EFFECTS; e++) {
        weights[e] += ((this.#targets[g] === e ? 1 : 0) - weights[e]) * ease;
        this.#fx[e] += weights[e] * this.#drive[g];
      }
    }
    for (let e = 0; e < EFFECTS; e++) this.#fx[e] = Math.min(1.4, this.#fx[e]);
  }

  // Spikes come and go at random: the louder their groups, the more are born, and each one has its own size, shape and life.
  #updateSpikes(dt, time, beat) {
    const spikes = this.#spikes;
    for (let n = spikes.length - 1; n >= 0; n--) if (time - spikes[n].born > spikes[n].life) spikes.splice(n, 1);

    const drive = this.#fx[SPIKES];
    if (drive > 0.05) {
      this.#spikeDebt += dt * (1 + 9 * drive);
      // Every beat shoots a burst of spikes at once, more on the first beat of a bar.
      if (beat) this.#spikeDebt += 3 + Math.floor(Math.random() * 4) + (this.#tempo.beat % 4 === 0 ? 3 : 0);
      while (this.#spikeDebt >= 1) {
        this.#spikeDebt -= 1;
        if (spikes.length < MAX_SPIKES) spikes.push(newSpike(time, spikes));
      }
      this.#spikeDebt = Math.min(this.#spikeDebt, 1);
    }

    let count = 0;
    for (const spike of spikes) {
      const age = time - spike.born;
      const envelope = smoothstep(0, 0.07, age) * (1 - age / spike.life) ** 1.6; // quick rise, slow fade
      const quiver = 0.8 + 0.2 * Math.sin(time * spike.quiver + spike.phase);
      this.#spikeX[count] = spike.x;
      this.#spikeY[count] = spike.y;
      this.#spikeZ[count] = spike.z;
      this.#spikeWidth[count] = spike.width;
      this.#spikeSharp[count] = spike.sharp;
      this.#spikeAmp[count] = spike.height * envelope * quiver * Math.min(1.4, drive);
      count++;
    }
    this.#spikeCount = count;
  }

  // Every group gets a different, randomly chosen effect.
  #shuffle() {
    const ids = Array.from({ length: EFFECTS }, (_, e) => e);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    for (let g = 0; g < GROUPS; g++) this.#targets[g] = ids[g];
  }

  // ─── Canvas: clearing, with a trail/tunnel feedback ───────────────────────

  // Instead of wiping the canvas, the previous frame is drawn back slightly enlarged and rotated, faded towards the
  // background. Quiet: almost a plain clear. Loud: streaming trails that spiral out of the head.
  #prepareCanvas(ctx, w, h, background, dt, gap, time, feed) {
    const canvas = ctx.canvas;
    const key = `${canvas.width}x${canvas.height}`;
    if (!this.#primed || key !== this.#sizeKey || gap > 0.3) {
      this.#primed = true;
      this.#sizeKey = key;
      ctx.globalAlpha = 1;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const frames = dt * 60;
    const persistence = (0.55 + 0.37 * feed) ** frames;
    const zoom = 1 + (0.002 + 0.02 * feed + 0.016 * this.#tempo.pulse * smoothstep(0.03, 0.15, this.#loud)) * frames; // each beat pushes the trails outward
    const rotation = feed * 0.014 * Math.sin(time * 0.4) * frames;

    // Snapshot the canvas, then draw the snapshot back over a fresh background.
    if (!this.#buffer || this.#buffer.width !== canvas.width || this.#buffer.height !== canvas.height) {
      this.#buffer = document.createElement('canvas');
      this.#buffer.width = canvas.width;
      this.#buffer.height = canvas.height;
    }
    const bctx = this.#buffer.getContext('2d');
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.drawImage(canvas, 0, 0);

    ctx.globalAlpha = 1;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = persistence;
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rotation);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -h / 2);
    ctx.drawImage(this.#buffer, 0, 0, w, h);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // ─── Backdrop ─────────────────────────────────────────────────────────────

  #drawRibbons(ctx, w, h, time, bass, soft, strength) {
    const ribbons = [
      { hue: 265, y: 0.3, thick: 0.1, a1: 0.07, f1: 1.6, s1: 0.35, a2: 0.03, f2: 3.1, s2: -0.5, alpha: 0.1 },
      { hue: 215, y: 0.5, thick: 0.14, a1: 0.09, f1: 1.1, s1: -0.28, a2: 0.04, f2: 2.4, s2: 0.42, alpha: 0.08 },
      { hue: 325, y: 0.7, thick: 0.1, a1: 0.07, f1: 1.9, s1: 0.3, a2: 0.035, f2: 3.6, s2: -0.37, alpha: 0.1 },
      { hue: 15, y: 0.86, thick: 0.07, a1: 0.05, f1: 2.3, s1: -0.4, a2: 0.025, f2: 4.2, s2: 0.33, alpha: 0.07 }
    ];
    const step = 10;
    ctx.lineWidth = 1;
    for (const [k, r] of ribbons.entries()) {
      const swell = 1 + bass * 1.2;
      const edge = (x, sign) => {
        const u = (x / w) * TAU;
        const wave = r.a1 * Math.sin(u * r.f1 + time * r.s1 + k) + r.a2 * Math.sin(u * r.f2 + time * r.s2);
        return (r.y + wave * swell + sign * r.thick * (0.6 + 0.4 * Math.sin(u * 0.9 + k + time * 0.2))) * h;
      };
      ctx.beginPath();
      for (let x = 0; x <= w + step; x += step) {
        x === 0 ? ctx.moveTo(x, edge(x, -1)) : ctx.lineTo(x, edge(x, -1));
      }
      for (let x = w + step; x >= 0; x -= step) ctx.lineTo(x, edge(x, 1));
      ctx.closePath();
      const hue = (r.hue + time * 3 + this.#fx[HUE] * 120) % 360; // colours drift slowly around the wheel
      ctx.fillStyle = `rgba(${soften(hslToRgb(hue, 0.85, 0.6), soft).join(', ')}, ${r.alpha * 1.3 * strength})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${soften(hslToRgb(hue, 0.9, 0.68), soft).join(', ')}, ${r.alpha * 2.8 * strength})`;
      ctx.stroke();
    }
  }

  // ─── Head ─────────────────────────────────────────────────────────────────

  #drawMesh(ctx, w, h, s, time, soft) {
    const lon = Math.min(110, Math.max(60, Math.round(s.bars * 0.9)));
    const lat = Math.round(lon * 0.62);
    this.#allocate(lon, lat);

    const fx = this.#fx;
    const excite = this.#excite;
    const radiusPx = Math.min(w, h) * 0.26 * (1 - 0.2 * excite); // a little smaller when wild, so it stays in frame
    const gain = (s.maxbar / 0.6) * 0.78;
    const faceAmount = 1 - 0.7 * excite; // loud music melts the face into abstract forms
    const beatGate = smoothstep(0.03, 0.15, this.#loud); // beats move the head only once there is real music
    const pulse = 1 + 0.07 * this.#drive[0] + 0.06 * this.#tempo.pulse * beatGate;
    const hueBase = time * 8 + fx[HUE] * 160 + this.#hueStep;
    const spikeCount = this.#spikeCount;
    const stretch = 1 + 0.35 * gain * fx[STRETCH] * Math.sin(time * 3.3);
    const squash = 1 / Math.sqrt(stretch);

    // Pose: calm = a face looking at us, swaying a little; excited = a spinning, leaning head.
    this.#updateSpin(time, excite);
    const spin = this.#spin;
    // With a steady tempo the head nods in time with it.
    const nod = this.#tempo.confidence > 0.5 ? Math.sin(this.#tempo.phase * TAU) : 0;
    const tilt = 0.04 + excite * 0.1 * Math.sin(time * 0.7) + 0.05 * nod * excite;
    const roll = 0.4 * excite * Math.sin(time * 0.23 + 1);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const cosY = Math.cos(spin);
    const sinY = Math.sin(spin);
    const focal = CAMERA_DISTANCE * radiusPx;
    const cx = w / 2;
    const cy = h * 0.47; // a touch above centre: room for the intro below the face
    const stride = lon + 1;

    for (let i = 0; i <= lat; i++) {
      const v = i / lat; // 0 = bottom ... 1 = top
      const theta = POLE_INSET + (Math.PI - 2 * POLE_INSET) * (1 - v);
      const sinTh = this.#ringSin[i];
      const cosTh = this.#ringCos[i];
      // Deformation fades out towards the poles: no craters where the rings get tiny.
      const poleFade = Math.min(1, (sinTh * 2.2) ** 2);
      const jaw = 1 - 0.14 * smoothstep(0.1, -0.8, cosTh);
      for (let j = 0; j <= lon; j++) {
        const k = i * stride + j;
        const phi = (j / lon) * TAU;
        const dx = sinTh * this.#colCos[j];
        const dy = cosTh;
        let r = 1 + 1.25 * faceAmount * this.#face[k];

        let local = 0; // how much the music is moving this vertex, for colour and brightness
        if (fx[LUMPS] > 0.01) {
          const lobes = 0.5 + 0.5 * Math.sin(3 * phi + time * 1.1 + i * 0.33) * (0.65 + 0.35 * Math.sin(5 * phi - time * 0.8 + i * 0.21));
          const bump = poleFade * gain * fx[LUMPS] * 0.5 * (0.2 + 0.8 * lobes);
          r += bump;
          local += bump;
        }
        if (fx[RIPPLE] > 0.01) {
          const ripple = poleFade * gain * fx[RIPPLE] * 0.13 * Math.sin(theta * 10 - time * 6 + Math.sin(phi * 2) * 1.5);
          r += ripple;
          local += Math.abs(ripple);
        }
        if (spikeCount > 0) {
          const dz = sinTh * this.#colSin[j];
          let sum = 0;
          for (let n = 0; n < spikeCount; n++) {
            // 1 - cos(angle to the spike): a cone whose width and sharpness differ per spike.
            const away = 1 - (dx * this.#spikeX[n] + dy * this.#spikeY[n] + dz * this.#spikeZ[n]);
            if (away < this.#spikeWidth[n]) sum += this.#spikeAmp[n] * (1 - away / this.#spikeWidth[n]) ** this.#spikeSharp[n];
          }
          const spike = poleFade * gain * 0.9 * Math.min(sum, 1.3);
          r += spike;
          local += spike;
        }
        if (fx[FLOWER] > 0.01) r *= 1 + poleFade * gain * fx[FLOWER] * 0.2 * Math.cos(6 * phi + time * 0.6 + dy * 3);
        r *= pulse;

        let x = r * dx * 0.9 * jaw * squash;
        let y = r * dy * 1.16 * stretch;
        let z = r * sinTh * this.#colSin[j] * squash;

        if (fx[MELT] > 0.01) y -= gain * fx[MELT] * 0.3 * (0.5 - 0.5 * dy) * (0.5 + 0.5 * Math.sin(5 * phi + time * 1.2));
        if (fx[TWIST] > 0.01) {
          const angle = gain * fx[TWIST] * (1.4 * dy + 0.3 * Math.sin(time));
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          const tx = x * cosA + z * sinA;
          z = -x * sinA + z * cosA;
          x = tx;
        }

        // spin around the vertical axis, lean towards the viewer, then roll
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosT - z1 * sinT;
        const z2 = y * sinT + z1 * cosT;
        x = x1 * cosR - y2 * sinR;
        y = x1 * sinR + y2 * cosR;
        z = z2 + CAMERA_DISTANCE;

        const scale = focal / z;
        this.#vx[k] = cx + x * scale;
        this.#vy[k] = cy - y * scale;
        this.#vz[k] = z;
        this.#wx[k] = x;
        this.#wy[k] = y;
        // Rainbow by height with a slow swirl so neighbouring areas differ; the colour burst effect spins the whole wheel.
        this.#vh[k] = (((10 + 255 * v + 28 * Math.sin(2 * phi + 1 + time * 0.2) + hueBase) % 360) + 360) % 360;
        this.#va[k] = Math.min(1, local * 2);
      }
    }

    // Collect front-facing quads, then draw them far to near (painter's algorithm: dents are hidden correctly).
    let count = 0;
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = b + stride;
        const d = a + stride;
        // Screen-space winding decides facing: cheap and exact for a closed surface.
        const area = (this.#vx[b] - this.#vx[a]) * (this.#vy[d] - this.#vy[a]) - (this.#vy[b] - this.#vy[a]) * (this.#vx[d] - this.#vx[a]);
        if (area >= 0) continue; // this winding is negative for the side facing the camera
        const qx = (this.#wx[a] + this.#wx[b] + this.#wx[c] + this.#wx[d]) / 4;
        const qy = (this.#wy[a] + this.#wy[b] + this.#wy[c] + this.#wy[d]) / 4;
        const qz = (this.#vz[a] + this.#vz[b] + this.#vz[c] + this.#vz[d]) / 4;
        const ux = this.#wx[b] - this.#wx[a];
        const uy = this.#wy[b] - this.#wy[a];
        const uz = this.#vz[b] - this.#vz[a];
        const vx = this.#wx[d] - this.#wx[a];
        const vy = this.#wy[d] - this.#wy[a];
        const vz = this.#vz[d] - this.#vz[a];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz) || 1;
        const distance = Math.hypot(qx, qy, qz) || 1; // sorting by true distance from the camera suits a ball better than depth alone
        let toward = (nx * qx + ny * qy + nz * qz) / (length * distance);
        if (toward > 0) {
          // make the normal point at the camera
          nx = -nx;
          ny = -ny;
          nz = -nz;
          toward = -toward;
        }
        const q = i * lon + j;
        this.#quadDepth[q] = distance;
        this.#quadArea[q] = -area;
        this.#quadFacing[q] = -toward; // 1 = head on, 0 = edge on
        this.#quadShade[q] = Math.max(0, (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / length);
        this.#order[count++] = q;
      }
    }
    const depth = this.#quadDepth;
    const order = this.#order.subarray(0, count);
    order.sort((p, q) => depth[q] - depth[p]);

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.8, radiusPx / 260);

    // Pole discs go first. Like every face they fade out as they turn away, so the far pole never shows.
    for (const ring of [0, lat]) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let j = 0; j < lon; j++) {
        const k = ring * stride + j;
        sx += this.#wx[k];
        sy += this.#wy[k];
        sz += this.#vz[k];
      }
      // The cap's outward normal points from the head's centre (0, 0, CAMERA_DISTANCE) to the ring's centre.
      const nx = sx / lon;
      const ny = sy / lon;
      const nz = sz / lon - CAMERA_DISTANCE;
      const toward = -(nx * nx + ny * ny + nz * (nz + CAMERA_DISTANCE)) / (Math.hypot(nx, ny, nz) * Math.hypot(nx, ny, nz + CAMERA_DISTANCE) || 1);
      const capFade = smoothstep(0.08, 0.45, toward);
      ctx.beginPath();
      for (let j = 0; j < lon; j++) {
        const k = ring * stride + j;
        j === 0 ? ctx.moveTo(this.#vx[k], this.#vy[k]) : ctx.lineTo(this.#vx[k], this.#vy[k]);
      }
      ctx.closePath();
      // The dark fill is always painted (it closes the silhouette); the far cap is hidden behind the body anyway.
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.#fillColor(this.#vh[ring * stride], 1, soft);
      ctx.fill();
      if (capFade < 0.02) continue;
      ctx.globalAlpha = 0.6 * capFade;
      ctx.strokeStyle = this.#color(this.#vh[ring * stride], 50, soft);
      ctx.stroke();
    }

    // A typical quad's on-screen area: squashed ones (near the poles, edge-on at the rim) fade out instead of clumping.
    const typicalArea = ((2 * Math.PI) / lon) * (Math.PI / lat) * radiusPx * radiusPx;
    for (const q of order) {
      const i = Math.floor(q / lon);
      const a = i * stride + (q - i * lon);
      const b = a + 1;
      const c = b + stride;
      const d = a + stride;
      const shade = this.#quadShade[q];
      const fade = Math.sqrt(Math.min(1, this.#quadArea[q] / (0.35 * typicalArea))) * smoothstep(0.04, 0.4, this.#quadFacing[q]);
      ctx.beginPath();
      ctx.moveTo(this.#vx[a], this.#vy[a]);
      ctx.lineTo(this.#vx[b], this.#vy[b]);
      ctx.lineTo(this.#vx[c], this.#vy[c]);
      ctx.lineTo(this.#vx[d], this.#vy[d]);
      ctx.closePath();
      // The face is solid: its fill is a faint tint of the line colour, lit from the upper left, so the relief reads.
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.#fillColor(this.#vh[a], Math.round(shade * 7), soft);
      ctx.fill();
      if (fade < 0.02) continue;
      const energy = (this.#va[a] + this.#va[d]) / 2;
      ctx.globalAlpha = (0.18 + 0.82 * shade) * fade;
      ctx.strokeStyle = this.#color(this.#vh[a], 30 + shade * 40 + energy * 18, soft);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Calm: ease back to a front view with a slow sway. Excited: keep turning, faster with the music.
  #updateSpin(time, excite) {
    const dt = Math.min(0.1, Math.max(0, time - this.#poseTime));
    this.#poseTime = time;
    const calm = 1 - smoothstep(0.02, 0.14, this.#loud);
    const kick = 1.6 * this.#tempo.pulse; // every beat gives the spin a push
    this.#spin += dt * (0.1 + 0.55 * excite + 0.5 * this.#drive[0] + kick) * (1 - calm);
    const rest = Math.round(this.#spin / TAU) * TAU + 0.45 * Math.sin(time * 0.3);
    this.#spin += (rest - this.#spin) * (1 - Math.exp(-dt * 2.2)) * calm;
  }
  #poseTime = 0;

  #allocate(lon, lat) {
    if (lon === this.#lon && lat === this.#lat) return;
    this.#lon = lon;
    this.#lat = lat;
    const count = (lon + 1) * (lat + 1);
    this.#vx = new Float32Array(count);
    this.#vy = new Float32Array(count);
    this.#vz = new Float32Array(count);
    this.#wx = new Float32Array(count);
    this.#wy = new Float32Array(count);
    this.#vh = new Float32Array(count);
    this.#va = new Float32Array(count);
    this.#face = new Float32Array(count);
    this.#quadDepth = new Float32Array(lon * lat);
    this.#quadArea = new Float32Array(lon * lat);
    this.#quadFacing = new Float32Array(lon * lat);
    this.#quadShade = new Float32Array(lon * lat);
    this.#order = new Uint32Array(lon * lat);
    this.#ringSin = new Float32Array(lat + 1);
    this.#ringCos = new Float32Array(lat + 1);
    this.#colSin = new Float32Array(lon + 1);
    this.#colCos = new Float32Array(lon + 1);
    for (let i = 0; i <= lat; i++) {
      const theta = POLE_INSET + (Math.PI - 2 * POLE_INSET) * (1 - i / lat);
      this.#ringSin[i] = Math.sin(theta);
      this.#ringCos[i] = Math.cos(theta);
    }
    for (let j = 0; j <= lon; j++) {
      const phi = (j / lon) * TAU;
      this.#colSin[j] = Math.sin(phi);
      this.#colCos[j] = Math.cos(phi);
    }
    // The face looks towards the camera: local -z (phi = -90 degrees), with +x to the viewer's right.
    for (let i = 0; i <= lat; i++) {
      for (let j = 0; j <= lon; j++) {
        const u = this.#ringSin[i] * this.#colCos[j];
        const v = this.#ringCos[i];
        const dz = this.#ringSin[i] * this.#colSin[j];
        const front = smoothstep(0.05, -0.35, dz);
        let relief = 0;
        for (const [fu, fv, su, sv, height] of FEATURES) {
          relief += height * Math.exp(-(((u - fu) / su) ** 2 + ((v - fv) / sv) ** 2) / 2);
        }
        this.#face[i * (lon + 1) + j] = relief * front;
      }
    }
  }

  // ─── Colours ──────────────────────────────────────────────────────────────

  #setBackground(background) {
    this.#background = background;
    const value = Number.parseInt(background.slice(1), 16);
    this.#backgroundRgb = Number.isFinite(value) ? [(value >> 16) & 255, (value >> 8) & 255, value & 255] : [11, 13, 20];
    this.#fills.clear();
  }

  // Cached colour strings: building one per quad per frame would be wasteful.
  #color(hue, lightness, soft) {
    const hueStep = Math.round(hue / 3) % 120;
    const key = hueStep * 100 + Math.round(lightness / 4) + (soft > 0 ? 100000 : 0);
    let color = this.#styles.get(key);
    if (!color) {
      color = `rgb(${soften(hslToRgb(hueStep * 3, 1, (Math.round(lightness / 4) * 4) / 100), soft).join(', ')})`;
      this.#styles.set(key, color);
    }
    return color;
  }

  // The solid colour of a quad: the background with a little of the hue mixed in, more where it is lit (level 0-7).
  #fillColor(hue, level, soft) {
    const hueStep = Math.round(hue / 3) % 120;
    const key = hueStep * 8 + level + (soft > 0 ? 100000 : 0);
    let color = this.#fills.get(key);
    if (!color) {
      const mix = 0.02 + 0.5 * (level / 7) ** 1.5;
      const tint = soften(hslToRgb(hueStep * 3, 1, 0.5), soft);
      color = `rgb(${this.#backgroundRgb.map((c, k) => Math.round(c + (tint[k] - c) * mix)).join(', ')})`;
      this.#fills.set(key, color);
    }
    return color;
  }
}

// A new spike: random direction (sometimes right next to an existing one, so they form clumps), height, width
// (needle to blunt), sharpness, lifetime and quiver.
function newSpike(time, spikes) {
  let x;
  let y;
  let z;
  if (spikes.length > 0 && Math.random() < 0.25) {
    const near = spikes[Math.floor(Math.random() * spikes.length)];
    [x, y, z] = [near.x + (Math.random() - 0.5) * 0.5, near.y + (Math.random() - 0.5) * 0.5, near.z + (Math.random() - 0.5) * 0.5];
  } else {
    [x, y, z] = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1];
  }
  const length = Math.hypot(x, y, z) || 1;
  const blunt = Math.random() ** 2; // mostly slim, now and then a fat one
  return {
    x: x / length,
    y: y / length,
    z: z / length,
    height: 0.25 + 0.75 * Math.random() ** 0.8,
    width: 0.008 + 0.075 * blunt,
    sharp: 1.3 + 2.4 * (1 - blunt) * Math.random(),
    born: time,
    life: 0.5 + 3.2 * Math.random() ** 1.5,
    quiver: 4 + Math.random() * 14,
    phase: Math.random() * TAU
  };
}

function normalise3(x, y, z) {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
