import { hslToRgb, softAmount, soften } from '../lib/colors.js';

// "Orb" style: a rainbow wireframe sphere whose rings are deformed by the spectrum, over drifting coloured ribbons.
// Bass lives in the big lumps at the bottom (red), treble in the fine ridges at the top (blue).

const CAMERA_DISTANCE = 3.4;
// Fixed orientation of the axis; the orb only ever spins around that one axis, like a globe.
const TILT = 0.05; // radians the north pole leans towards the viewer (almost side-on, so no pole stares at us)
const ROLL = 0.5; // radians the axis is rolled counter-clockwise, so the top leans to the left
const SPIN_BASE = 0.2; // radians per second at silence (about 30 s per turn)
const SPIN_LOUD = 0.5; // extra radians per second at full loudness: beats make it spin up a little
// The grid stops this far (radians) from each pole and is closed with a flat disc, so thin slivers never converge on a point.
const POLE_INSET = 0.16;

export class Orb {
  #lon = 0;
  #lat = 0;
  #vx = new Float32Array(0); // projected screen x
  #vy = new Float32Array(0);
  #vz = new Float32Array(0); // camera-space depth
  #wx = new Float32Array(0); // camera-space position (before projection), for facing and distance
  #wy = new Float32Array(0);
  #vh = new Float32Array(0); // hue (degrees)
  #va = new Float32Array(0); // ring energy 0-1
  #order = [];
  #ring = new Float32Array(0);
  #scratch = new Float32Array(0);
  #styles = new Map();
  #spin = 0;
  #lastTime = 0;

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w canvas width in CSS px
   * @param {number} h canvas height in CSS px
   * @param {string} background canvas background colour (used to hide what is behind a face)
   * @param {Float32Array} norms band levels 0-1, bass first
   * @param {object} s current settings
   * @param {number} time seconds
   */
  draw(ctx, w, h, background, norms, s, time) {
    const dt = Math.min(0.1, Math.max(0, time - this.#lastTime));
    this.#lastTime = time;
    this.#spin += dt * (SPIN_BASE + SPIN_LOUD * averageOf(norms, 0, norms.length));
    const bass = averageOf(norms, 0, Math.max(1, Math.floor(norms.length * 0.15)));
    const soft = softAmount(s);
    this.#drawRibbons(ctx, w, h, time, bass, soft);
    this.#drawMesh(ctx, w, h, background, norms, s, time, bass, soft);
  }

  // ─── Backdrop ─────────────────────────────────────────────────────────────

  #drawRibbons(ctx, w, h, time, bass, soft) {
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
      const edge = sign => {
        for (let x = 0; x <= w + step; x += step) {
          const u = (x / w) * Math.PI * 2;
          const wave = r.a1 * Math.sin(u * r.f1 + time * r.s1 + k) + r.a2 * Math.sin(u * r.f2 + time * r.s2);
          const y = (r.y + wave * swell + sign * r.thick * (0.6 + 0.4 * Math.sin(u * 0.9 + k + time * 0.2))) * h;
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
      };
      ctx.beginPath();
      edge(-1);
      // walk back along the lower edge
      for (let x = w + step; x >= 0; x -= step) {
        const u = (x / w) * Math.PI * 2;
        const wave = r.a1 * Math.sin(u * r.f1 + time * r.s1 + k) + r.a2 * Math.sin(u * r.f2 + time * r.s2);
        ctx.lineTo(x, (r.y + wave * swell + r.thick * (0.6 + 0.4 * Math.sin(u * 0.9 + k + time * 0.2))) * h);
      }
      ctx.closePath();
      const hue = (r.hue + time * 3) % 360; // colours drift slowly around the wheel
      ctx.fillStyle = `rgba(${soften(hslToRgb(hue, 0.85, 0.6), soft).join(', ')}, ${r.alpha * 1.3})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${soften(hslToRgb(hue, 0.9, 0.68), soft).join(', ')}, ${r.alpha * 2.8})`;
      ctx.stroke();
    }
  }

  // ─── Mesh ─────────────────────────────────────────────────────────────────

  #drawMesh(ctx, w, h, background, norms, s, time, bass, soft) {
    const lon = Math.min(96, Math.max(24, Math.round(s.bars / 2)));
    const lat = Math.round(lon * 0.62);
    this.#allocate(lon, lat);

    const rings = lat + 1;
    this.#fillRings(norms, rings);

    const radiusPx = Math.min(w, h) * 0.27;
    const gain = (s.maxbar / 0.6) * 0.5;
    const pulse = 1 + bass * 0.16;
    const spin = this.#spin;
    const cosT = Math.cos(TILT);
    const sinT = Math.sin(TILT);
    const cosR = Math.cos(ROLL);
    const sinR = Math.sin(ROLL);
    const cosY = Math.cos(spin);
    const sinY = Math.sin(spin);
    const focal = CAMERA_DISTANCE * radiusPx;
    const cx = w / 2;
    const cy = h / 2;

    for (let i = 0; i < rings; i++) {
      const v = i / lat; // 0 = bottom (bass) ... 1 = top (treble)
      const theta = POLE_INSET + (Math.PI - 2 * POLE_INSET) * (1 - v); // polar angle measured from the top
      const sinTh = Math.sin(theta);
      const cosTh = Math.cos(theta);
      const energy = this.#ring[i];
      // Deformation fades out towards the poles: no craters where the rings get tiny.
      const poleFade = Math.min(1, (sinTh * 2.2) ** 2);
      for (let j = 0; j <= lon; j++) {
        const phi = (j / lon) * Math.PI * 2;
        // Two drifting waves around the ring make the lumps; a little height-dependent twist makes them spiral.
        const lobes = 0.5 + 0.5 * Math.sin(3 * phi + time * 1.1 + i * 0.33) * (0.65 + 0.35 * Math.sin(5 * phi - time * 0.8 + i * 0.21));
        // Stacked ridges towards the top give the layered shell look.
        const ridges = 0.045 * v * Math.sin(i * 1.15 - time * 2.2) * (0.4 + energy * 2);
        const r = pulse * (1 + poleFade * (gain * energy * (0.2 + 0.8 * lobes) + ridges));

        let x = r * sinTh * Math.cos(phi);
        let y = r * cosTh;
        let z = r * sinTh * Math.sin(phi);

        // spin around the vertical axis, lean towards the viewer, then roll
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosT - z1 * sinT;
        const z2 = y * sinT + z1 * cosT;
        x = x1 * cosR - y2 * sinR;
        y = x1 * sinR + y2 * cosR;
        z = z2 + CAMERA_DISTANCE;

        const k = i * (lon + 1) + j;
        const scale = focal / z;
        this.#vx[k] = cx + x * scale;
        this.#vy[k] = cy - y * scale;
        this.#vz[k] = z;
        this.#wx[k] = x;
        this.#wy[k] = y;
        // Rainbow by height (red bottom -> blue top) with a slow swirl so neighbouring lumps differ.
        this.#vh[k] = (((10 + 255 * v + 28 * Math.sin(2 * phi + 1 + time * 0.2)) % 360) + 360) % 360;
        this.#va[k] = energy;
      }
    }

    // Collect front-facing quads, far to near (painter's algorithm: dents are hidden correctly).
    const order = this.#order;
    order.length = 0;
    const stride = lon + 1;
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = b + stride;
        const d = a + stride;
        // Screen-space winding decides facing: cheap and exact for a closed surface.
        const area = (this.#vx[b] - this.#vx[a]) * (this.#vy[d] - this.#vy[a]) - (this.#vy[b] - this.#vy[a]) * (this.#vx[d] - this.#vx[a]);
        if (area <= 0) continue;
        // Camera-space centre and normal: how squarely the face looks at the viewer (1 = head on, 0 = edge on).
        const cx = (this.#wx[a] + this.#wx[b] + this.#wx[c] + this.#wx[d]) / 4;
        const cy = (this.#wy[a] + this.#wy[b] + this.#wy[c] + this.#wy[d]) / 4;
        const cz = (this.#vz[a] + this.#vz[b] + this.#vz[c] + this.#vz[d]) / 4;
        const ux = this.#wx[b] - this.#wx[a];
        const uy = this.#wy[b] - this.#wy[a];
        const uz = this.#vz[b] - this.#vz[a];
        const vx = this.#wx[d] - this.#wx[a];
        const vy = this.#wy[d] - this.#wy[a];
        const vz = this.#vz[d] - this.#vz[a];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const distance = Math.hypot(cx, cy, cz); // sorting by true distance from the camera suits a ball better than depth alone
        const facing = Math.abs(nx * cx + ny * cy + nz * cz) / (Math.hypot(nx, ny, nz) * distance || 1);
        order.push({ a, b, c, d, depth: distance, area, facing });
      }
    }
    order.sort((p, q) => q.depth - p.depth);

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.8, radiusPx / 220);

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
      // The cap's outward normal points from the orb's centre (0, 0, CAMERA_DISTANCE) to the ring's centre.
      const nx = sx / lon;
      const ny = sy / lon;
      const nz = sz / lon - CAMERA_DISTANCE;
      // Facing the viewer when the normal points back towards the camera at the origin.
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
      ctx.fillStyle = background;
      ctx.fill();
      if (capFade < 0.02) continue;
      // A soft wash of the ring's colour, so the cap reads as part of the surface rather than a hole.
      ctx.globalAlpha = 0.22 * capFade;
      ctx.fillStyle = this.#color(this.#vh[ring * stride], 40, soft);
      ctx.fill();
      ctx.globalAlpha = 0.6 * capFade;
      ctx.strokeStyle = this.#color(this.#vh[ring * stride], 50, soft);
      ctx.stroke();
    }

    // A typical quad's on-screen area: squashed ones (near the poles, edge-on at the rim) fade out instead of clumping.
    const typicalArea = ((2 * Math.PI) / lon) * (Math.PI / lat) * radiusPx * radiusPx;
    for (const quad of order) {
      // Faces always hide what is behind them; only their lines fade, by how squashed and how edge-on they are.
      const fade = Math.sqrt(Math.min(1, quad.area / (0.35 * typicalArea))) * smoothstep(0.04, 0.4, quad.facing);
      const { a, b, c, d } = quad;
      ctx.beginPath();
      ctx.moveTo(this.#vx[a], this.#vy[a]);
      ctx.lineTo(this.#vx[b], this.#vy[b]);
      ctx.lineTo(this.#vx[c], this.#vy[c]);
      ctx.lineTo(this.#vx[d], this.#vy[d]);
      ctx.closePath();
      ctx.globalAlpha = 1;
      ctx.fillStyle = background;
      ctx.fill();

      const energy = (this.#va[a] + this.#va[d]) / 2;
      const nearness = Math.min(1, Math.max(0, (CAMERA_DISTANCE + 1.3 - quad.depth / 4) / 2.6));
      const lightness = 40 + energy * 22 + nearness * 12;
      if (fade < 0.02) continue;
      ctx.globalAlpha = (0.45 + 0.55 * nearness) * fade;
      ctx.strokeStyle = this.#color(this.#vh[a], lightness, soft);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Resamples the band levels onto the sphere's rings (bass at ring 0) and smooths them so the surface stays calm.
  #fillRings(norms, rings) {
    const n = norms.length;
    for (let i = 0; i < rings; i++) {
      const pos = (i / (rings - 1)) * (n - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(n - 1, lo + 1);
      this.#ring[i] = norms[lo] + (norms[hi] - norms[lo]) * (pos - lo);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < rings; i++) this.#scratch[i] = (this.#ring[Math.max(0, i - 1)] + this.#ring[i] * 2 + this.#ring[Math.min(rings - 1, i + 1)]) / 4;
      this.#ring.set(this.#scratch.subarray(0, rings));
    }
  }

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
    this.#ring = new Float32Array(lat + 1);
    this.#scratch = new Float32Array(lat + 1);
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
}

const smoothstep = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const averageOf = (values, from, to) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum / (to - from);
};
