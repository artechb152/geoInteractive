/**
 * The world of the code-built "map as layers" scene (hidden lab page; a code version of
 * topic-02's #scene-onboarding frame video). Everything here is generated from a seed: terrain,
 * river, roads, the village, the border line and the vehicle routes. No image or video assets.
 *
 * Units are metres. x runs to the right of the frame, z towards the camera, y up. The terrain
 * covers x ∈ [-HALF_W, HALF_W], z ∈ [-HALF_D, HALF_D]: a rocky massif at the back left, a
 * river winding from the back right to the front centre, rolling scrub hills east of it, a broad
 * plain in the middle and dunes / badlands in the front left — the composition of the video.
 * The ground runs on far behind the frame's top edge (into the haze) so its end is never seen.
 */

export const X_MIN = -560;
export const X_MAX = 880;
export const Z_MIN = -1560;
export const Z_MAX = 330;
/** Grid cells across x / z (≈ 3.3 m × 3.5 m per cell). */
export const NX = 440;
export const NZ = 545;

// ---------------------------------------------------------------------------------------------
// seeded random + simplex noise

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PERM = new Uint8Array(512);
{
  const r = rng(9007);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

/** 2D simplex noise, ≈ [-1, 1]. */
export function noise(x: number, y: number): number {
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = 1 - i1;
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;
  let n = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    const g = (PERM[ii + PERM[jj]] & 7) * 2;
    t0 *= t0;
    n += t0 * t0 * (GRAD[g] * x0 + GRAD[g + 1] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    const g = (PERM[ii + i1 + PERM[jj + j1]] & 7) * 2;
    t1 *= t1;
    n += t1 * t1 * (GRAD[g] * x1 + GRAD[g + 1] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    const g = (PERM[ii + 1 + PERM[jj + 1]] & 7) * 2;
    t2 *= t2;
    n += t2 * t2 * (GRAD[g] * x2 + GRAD[g + 1] * y2);
  }
  return 70 * n;
}

export function fbm(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f, y * f);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** Ridged multifractal, ≈ [0, 1]: sharp crests, the look of a rocky massif. */
function ridged(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let prev = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise(x * f, y * f));
    n *= n;
    sum += n * amp * prev;
    norm += amp;
    prev = n;
    amp *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export function smoothstep(e0: number, e1: number, x: number) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------
// paths

export type XZ = [number, number];

/** A dense polyline through control points (Catmull-Rom), `step` metres apart. */
export type Polyline = { x: Float32Array; z: Float32Array; s: Float32Array; length: number; count: number };

export function densify(ctrl: XZ[], step: number): Polyline {
  const raw: number[] = [];
  const n = ctrl.length;
  for (let k = 0; k < n - 1; k++) {
    const p0 = ctrl[Math.max(0, k - 1)];
    const p1 = ctrl[k];
    const p2 = ctrl[k + 1];
    const p3 = ctrl[Math.min(n - 1, k + 2)];
    const sub = 40;
    for (let i = 0; i < sub; i++) {
      const t = i / sub;
      const t2 = t * t;
      const t3 = t2 * t;
      for (let c = 0; c < 2; c++) {
        raw.push(
          0.5 *
            (2 * p1[c] +
              (-p0[c] + p2[c]) * t +
              (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 +
              (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3),
        );
      }
    }
  }
  raw.push(ctrl[n - 1][0], ctrl[n - 1][1]);
  // resample at an even spacing
  const xs: number[] = [raw[0]];
  const zs: number[] = [raw[1]];
  const ss: number[] = [0];
  let acc = 0;
  let since = 0;
  for (let i = 2; i < raw.length; i += 2) {
    const dx = raw[i] - raw[i - 2];
    const dz = raw[i + 1] - raw[i - 1];
    const d = Math.hypot(dx, dz);
    acc += d;
    since += d;
    if (since >= step || i === raw.length - 2) {
      xs.push(raw[i]);
      zs.push(raw[i + 1]);
      ss.push(acc);
      since = 0;
    }
  }
  return { x: Float32Array.from(xs), z: Float32Array.from(zs), s: Float32Array.from(ss), length: acc, count: xs.length };
}

/** Distance from (px, pz) to a polyline (brute force; the river is the only hot caller). */
export function distanceTo(line: Polyline, px: number, pz: number): number {
  let best = Infinity;
  for (let i = 0; i < line.count - 1; i++) {
    const ax = line.x[i];
    const az = line.z[i];
    const bx = line.x[i + 1] - ax;
    const bz = line.z[i + 1] - az;
    const l2 = bx * bx + bz * bz || 1;
    const t = clamp01(((px - ax) * bx + (pz - az) * bz) / l2);
    const dx = px - (ax + bx * t);
    const dz = pz - (az + bz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// The river, from the back right (upstream) to the front centre. Monotonic in z, so it is also
// "x of the river at this z" (riverX), which the east-bank hills use.
export const RIVER_CTRL: XZ[] = [
  [780, -1500],
  [655, -1435],
  [533, -1335],
  [466, -1274],
  [425, -1118],
  [445, -988],
  [489, -842],
  [460, -579],
  [410, -418],
  [333, -261],
  [324, -179],
  [292, -73],
  [242, 16],
  [179, 59],
  [121, 109],
  [106, 170],
  [104, 228],
  [90, 340],
  [70, 460],
];
export const RIVER = densify(RIVER_CTRL, 6);
const RIVER_COARSE = densify(RIVER_CTRL, 14);

export function riverX(z: number): number {
  const L = RIVER;
  if (z <= L.z[0]) return L.x[0];
  for (let i = 0; i < L.count - 1; i++) {
    if (z <= L.z[i + 1]) {
      const t = (z - L.z[i]) / (L.z[i + 1] - L.z[i] || 1);
      return mix(L.x[i], L.x[i + 1], t);
    }
  }
  return L.x[L.count - 1];
}

/** River bed height at z: 12 m under the plain's base level. */
export const riverBed = (z: number) => 3 - z * 0.034;
/** Channel half-width (water), metres. */
export const channelHalf = (z: number) => 13 + 4 * noise(z / 90, 4.2);
/** Water surface height. */
export const waterLevel = (z: number) => riverBed(z) - 0.9;

// ---------------------------------------------------------------------------------------------
// terrain

/** Zones the terrain shader colours by: massif, east hills, front badlands. */
type Zones = { massif: number; east: number; badlands: number; rock: number };
const zones: Zones = { massif: 0, east: 0, badlands: 0, rock: 0 };

/**
 * The massif: one long ridge west of the river, its crest along CREST_CTRL: up the left edge of
 * the frame, then bending east along its top (as in the video, where the rock face fills the upper
 * left of the map), its face turned to the valley and the camera. Behind the crest
 * the ground falls away steeply, so the crest is the frame's skyline with a thin band of the
 * background above it, as in the video.
 */
export const CREST_CTRL: XZ[] = [
  [-700, -60],
  [-470, -120],
  [-400, -200],
  [-372, -330],
  [-365, -490],
  [-352, -640],
  [-305, -790],
  [-215, -900],
  [-90, -975],
  [40, -1020],
  [150, -1075],
  [230, -1170],
  [262, -1330],
  [285, -1520],
  [300, -1760],
];
const CREST = densify(CREST_CTRL, 24);

/** signed distance to the crest (+ on the valley side) and the arc length along it */
function crestFrame(x: number, z: number): { d: number; u: number } {
  const L = CREST;
  let best = Infinity;
  let side = 1;
  let u = 0;
  for (let i = 0; i < L.count - 1; i++) {
    const ax = L.x[i];
    const az = L.z[i];
    const bx = L.x[i + 1] - ax;
    const bz = L.z[i + 1] - az;
    const l2 = bx * bx + bz * bz || 1;
    const t = clamp01(((x - ax) * bx + (z - az) * bz) / l2);
    const dx = x - (ax + bx * t);
    const dz = z - (az + bz * t);
    const d = dx * dx + dz * dz;
    if (d < best) {
      best = d;
      side = bx * (z - az) - bz * (x - ax) >= 0 ? 1 : -1;
      u = L.s[i] + t * Math.sqrt(l2);
    }
  }
  return { d: side * Math.sqrt(best), u };
}

/**
 * The massif's rock outcrops, where the video has them: traced on its first still (screen %) and
 * projected onto this terrain for the fixed camera. [x, z, radius]
 */
export const OUTCROPS: [number, number, number][] = [
  [-324, -200, 60], [-275, -223, 60], [-229, -232, 55], [-245, -138, 55], [-284, -112, 55],
  [-328, -280, 55], [-318, -486, 70],
  [-251, -509, 65], [-195, -544, 65],
  [-197, -783, 75], [-135, -721, 70], [-105, -663, 65],
  [-87, -934, 80], [-16, -906, 80], [24, -919, 75], [4, -824, 70],
  [192, -1051, 80],
];

/** height (above the plain) of the massif at a point on its face, and how rocky it is there */
function massifHeight(x: number, z: number): { h: number; face: number; rock: number } {
  const { d, u } = crestFrame(x, z);
  // a wavering crest: summits and saddles along it, its line pushed back and forth
  // towards the river canyon (top right of the frame) the ridge sinks into lower hills
  const east = smoothstep(-40, 240, x) * smoothstep(-700, -1000, z);
  // along the top of the frame the crest stays low enough to leave a thin band of backdrop above it
  const top = smoothstep(-600, -900, z);
  const crestH = (160 + 45 * fbm(u / 420 + 2.3, 0.7, 3) + 14 * ridged(u / 160, 4.1, 2)) * (1 - 0.3 * top) * (1 - 0.45 * east) * (1 - 0.3 * smoothstep(-1300, -1550, z));
  const dd = d + 40 * fbm(u / 260, 5.5, 2);
  if (dd < 0) {
    // the back of the ridge drops faster than the camera's sight line over the crest
    const back = -dd;
    return { h: Math.max(-160, (crestH + 34) * (1 - (back / 90) ** 2) - Math.max(0, back - 90) * 1.4), face: 1, rock: 0 };
  }
  // the face: steep under the crest, a long concave apron down towards the river
  const W = (340 + 60 * fbm(u / 300 + 7, 1.9, 2)) * (1 - 0.3 * east);
  const t = clamp01(dd / W);
  const faceShape = (1 - t) ** 1.7;
  const apron = (1 - smoothstep(0, 760, dd)) ** 2;
  // spurs and gullies running down the face (narrow across it, long down it): rounded spurs,
  // V-shaped gullies between them, finer ribs on the spurs
  const wu = u + 40 * fbm(u / 160, dd / 160 + 3, 2);
  const spur = 1 - Math.abs(noise(wu / 280, dd / 460 + 1.3));
  const rib = 1 - Math.abs(noise(wu / 60 + 5, dd / 180));
  const midFace = smoothstep(0, 60, dd) * (1 - smoothstep(160, W * 1.05, dd));
  let h = crestH * faceShape + 34 * apron + midFace * ((spur * spur - 0.45) * 20 + (rib - 0.6) * 1.5) * (1 - t * 0.5);
  // knobs and outcrops scattered over the face
  h += midFace * 10 * Math.max(0, fbm(x / 55 + 3, z / 55 - 8, 3));
  // rock benches: where the rock breaks through, the face steps in low cliffs
  // the outcrops (ragged edges), on the face only
  const edge = 22 * fbm(x / 60 + 7, z / 60 - 2, 3);
  let out = 0;
  for (const [ox, oz, or] of OUTCROPS) out = Math.max(out, 1 - smoothstep(or * 0.45, or, Math.hypot(x - ox, z - oz) + edge));
  const rock = out * smoothstep(10, 45, dd) * (1 - smoothstep(W * 0.75, W * 1.05, dd));
  if (rock > 0) {
    const T = 16 + 6 * noise(x / 200, z / 200);
    const f = h / T;
    const step = (Math.floor(f) + smoothstep(0.74, 0.96, f - Math.floor(f))) * T;
    h = mix(h, step, rock);
  }
  return { h, face: 1 - smoothstep(W * 0.7, W * 1.25, dd), rock };
}

function baseHeight(x: number, z: number): number {
  const plain = 15 - z * 0.034;
  let h = plain + 7 * fbm(x / 240 + 3.1, z / 240 - 1.7, 3) + 2 * fbm(x / 60, z / 60, 3);

  const m = massifHeight(x, z);
  h += m.h;
  const massif = m.face;

  // rolling scrub hills east of the river
  const east = x - riverX(z);
  const hills = smoothstep(40, 190, east);
  if (hills > 0) {
    const rr = ridged((x + 40) / 170, (z - 30) / 170, 4);
    h += hills * (18 + 48 * rr + 8 * fbm(x / 70, z / 70, 3));
  }

  // the far end of the valley rises into low ranges, so only a thin band of the backdrop shows
  // above them (the river cuts through them in its canyon)
  const farRise = smoothstep(-650, -1250, z) * (1 - 0.55 * smoothstep(-1250, -1560, z));
  if (farRise > 0) h += farRise * (1 - massif) * smoothstep(40, 230, Math.abs(x - riverX(z))) * (70 + 55 * (0.5 + 0.5 * fbm(x / 260 + 5, z / 260, 3)));

  // the valley floor is not a flat plain: low swells and terraces, finer erosion on them
  let floorW = (1 - massif) * (1 - hills);
  for (const v of VILLAGES) floorW *= smoothstep(v.R * 0.7, v.R * 1.25, Math.hypot(x - v.cx, z - v.cz));
  h += floorW * (10 * fbm(x / 130 + 21, z / 130 - 6, 3) + 2.6 * (ridged(x / 38 + 4, z / 52, 2) - 0.5));

  // front left: low ground with dunes
  const front = smoothstep(20, 230, z) * smoothstep(60, -200, x);
  h -= front * 5;
  h += front * 2.2 * fbm(x / 34 + z / 90, z / 24, 2);

  zones.massif = massif;
  zones.east = hills;
  zones.badlands = front;
  zones.rock = m.rock;
  return h;
}

export type Terrain = {
  heights: Float32Array;
  /** distance to the river centreline, per vertex */
  river: Float32Array;
  /** massif / east hills / badlands mask, per vertex (3 floats) */
  zone: Float32Array;
  /** depth of the channel cut at each vertex (m) */
  chan: Float32Array;
  /** concavity (m): positive in gullies and valley floors, negative on crests — for shading */
  curv: Float32Array;
};

/** The village clusters (settlements layer); the ground under them is kept smooth. */
export const VILLAGES = [
  { cx: 62, cz: -160, R: 170, ang: -0.27, spacing: 24, start: 0 },
  { cx: 44, cz: -523, R: 120, ang: -0.31, spacing: 24, start: 0.18 },
];

/**
 * Small dry channels cut into the valley floor, from the foot of the massif down to the river
 * (as in the video's centre). Where a road or the railway crosses one, the cut is filled (a
 * culvert), so nothing draped over it dips.
 */
export const CHANNELS: { ctrl: XZ[]; depth: number; half: number }[] = [
  { ctrl: [[-195, -90], [-154, -71], [-110, -55], [-75, -44], [-35, -6]], depth: 6, half: 11 },
  { ctrl: [[-40, -122], [-25, -96], [16, -41], [53, 20], [79, 61], [102, 73], [138, 88]], depth: 7, half: 12 },
];

function channelCut(lines: { line: Polyline; depth: number; half: number; box: number[] }[], roadLines: Polyline[]) {
  return (x: number, z: number): number => {
    let cut = 0;
    for (const c of lines) {
      if (x < c.box[0] || x > c.box[1] || z < c.box[2] || z > c.box[3]) continue;
      const wig = noise(x / 40 + 3, z / 40);
      const half = c.half * (1 + 0.25 * wig);
      const d = distanceTo(c.line, x, z);
      if (d >= half * 1.8) continue;
      // a flat-bottomed cut with steep walls, a low lip of spoil beside it
      const t = d / half;
      const v = t < 1 ? c.depth * (1 - smoothstep(0.45, 1, t)) : -0.35 * Math.sin(Math.PI * (t - 1) / 0.8);
      cut = Math.max(cut, v);
    }
    if (cut <= 0) return cut;
    // culverts: no cut under roads and the railway
    for (const r of roadLines) {
      const d = distanceTo(r, x, z);
      if (d < 22) return cut * smoothstep(13, 22, d);
    }
    return cut;
  };
}

export function buildTerrain(): Terrain {
  const chanLines = CHANNELS.map((c) => {
    const line = densify(c.ctrl, 5);
    const pad = c.half * 2;
    const box = [Math.min(...line.x) - pad, Math.max(...line.x) + pad, Math.min(...line.z) - pad, Math.max(...line.z) + pad];
    return { line, depth: c.depth, half: c.half, box };
  });
  const cutAt = channelCut(chanLines, ROADS.map((r) => densify(r.ctrl, 8)));
  const n = (NX + 1) * (NZ + 1);
  const heights = new Float32Array(n);
  const river = new Float32Array(n);
  const zone = new Float32Array(n * 4);
  const chan = new Float32Array(n);
  for (let j = 0; j <= NZ; j++) {
    const z = Z_MIN + (j * (Z_MAX - Z_MIN)) / NZ;
    const bed = riverBed(z);
    const half = channelHalf(z);
    for (let i = 0; i <= NX; i++) {
      const x = X_MIN + (i * (X_MAX - X_MIN)) / NX;
      const k = j * (NX + 1) + i;
      let h = baseHeight(x, z);
      const cut = cutAt(x, z);
      h -= cut;
      chan[k] = cut;
      zone[k * 4] = zones.massif;
      zone[k * 4 + 1] = zones.east;
      zone[k * 4 + 2] = zones.badlands;
      zone[k * 4 + 3] = zones.rock;

      // only points near the river need the exact distance
      const approx = Math.abs(x - riverX(z));
      const d = approx > 260 ? approx : distanceTo(RIVER_COARSE, x, z);
      river[k] = d;
      // the carved valley: channel, gravel bars, then the valley walls back up to the land
      const gravel = half + 20 + 10 * noise(x / 60, z / 60);
      let floor: number;
      if (d < half) floor = bed - 2.6 * (1 - (d / half) ** 2);
      else floor = bed + 0.5 + 0.6 * noise(x / 18, z / 18) + Math.min(14, Math.max(0, d - gravel) * 0.08);
      const wall = smoothstep(gravel, gravel + 70 + 50 * zones.east, d);
      // the floor only holds the land up near the river (far off, the ridge's back must drop away)
      const far = smoothstep(gravel + 160, gravel + 280, d);
      h = mix(floor, mix(Math.max(h, floor), h, far), wall);
      heights[k] = h;
    }
  }
  // concavity over a ±3-cell (≈10 m) neighbourhood
  const curv = new Float32Array(n);
  const R = 3;
  for (let j = R; j <= NZ - R; j++) {
    for (let i = R; i <= NX - R; i++) {
      const k = j * (NX + 1) + i;
      const avg = (heights[k - R] + heights[k + R] + heights[k - R * (NX + 1)] + heights[k + R * (NX + 1)]) / 4;
      curv[k] = avg - heights[k];
    }
  }
  return { heights, river, zone, curv, chan };
}

/** Height of the terrain mesh at (x, z), bilinear on its grid. */
export function makeHeightAt(heights: Float32Array) {
  const sx = NX / (X_MAX - X_MIN);
  const sz = NZ / (Z_MAX - Z_MIN);
  return (x: number, z: number) => {
    const fx = Math.min(NX - 1e-4, Math.max(0, (x - X_MIN) * sx));
    const fz = Math.min(NZ - 1e-4, Math.max(0, (z - Z_MIN) * sz));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * (NX + 1) + i;
    // the mesh's own triangle (diagonal from (i, j+1) to (i+1, j)), so draped lines never sink
    const h00 = heights[k];
    const h10 = heights[k + 1];
    const h01 = heights[k + NX + 1];
    const h11 = heights[k + NX + 2];
    if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
    return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
  };
}
export type HeightAt = ReturnType<typeof makeHeightAt>;

// ---------------------------------------------------------------------------------------------
// layer 2 — roads and infrastructure

export type RoadKind = 'asphalt' | 'dirt' | 'rail';
export type RoadDef = {
  id: string;
  kind: RoadKind;
  width: number;
  ctrl: XZ[];
  /** share of the layer's progress over which it is drawn */
  window: [number, number];
};

export const ROADS: RoadDef[] = [
  // the main road: in from the left edge, past the village, over the bridge, out to the right
  {
    id: 'main',
    kind: 'asphalt',
    width: 22,
    window: [0, 0.62],
    ctrl: [
      [-330, 200],
      [-228, 100],
      [-186, 52],
      [-148, -28],
      [-108, -104],
      [-63, -194],
      [-18, -248],
      [30, -285],
      [88, -284],
      [147, -287],
      [206, -284],
      [244, -279],
      [321, -278],
      [392, -264],
      [470, -262],
      [600, -290],
      [750, -320],
    ],
  },
  // the railway: front centre to the back right, along the river's west bank
  {
    id: 'rail',
    kind: 'rail',
    width: 16,
    window: [0.32, 0.92],
    ctrl: [
      [-50, 450],
      [-20, 340],
      [10, 251],
      [39, 166],
      [87, 57],
      [172, -79],
      [266, -253],
      [332, -403],
      [389, -693],
      [404, -865],
      [384, -1137],
      [451, -1315],
      [541, -1420],
      [635, -1501],
    ],
  },
  // the dirt track: off the main road, up and round behind the village, back down to the road
  {
    id: 'hairpin',
    kind: 'dirt',
    width: 14,
    window: [0.48, 1],
    ctrl: [
      [-63, -194],
      [-76, -230],
      [-75, -262],
      [-60, -330],
      [2, -404],
      [94, -406],
      [158, -372],
      [198, -315],
      [206, -284],
    ],
  },
];

/** The pipeline along the front left, on short supports. */
export const PIPELINE: RoadDef = {
  id: 'pipeline',
  kind: 'asphalt',
  width: 2.6,
  window: [0.4, 1],
  ctrl: [
    [-330, 175],
    [-189, 189],
    [-130, 197],
    [-72, 209],
    [-7, 219],
    [30, 224],
  ],
};
export const PIPE_LIFT = 4;
export const PIPE_RADIUS = 1.6;

// ---------------------------------------------------------------------------------------------
// layer 3 — settlements

export type Building = {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  base: number;
  roof: 'flat' | 'pitched';
  wall: [number, number, number];
  roofColor: [number, number, number];
  /** share of the layer's progress at which it starts falling into place */
  delay: number;
};

/** a tree crown: base layer (by the river, delay < 0) or the village's (falls in with the houses) */
export type Tree = { x: number; z: number; y: number; r: number; h: number; tone: number; delay: number };

export type Field = { x: number; z: number; w: number; d: number; rot: number; tone: number; delay: number };

const WALLS: [number, number, number][] = [
  [0.86, 0.82, 0.74],
  [0.82, 0.77, 0.68],
  [0.9, 0.87, 0.8],
  [0.78, 0.72, 0.62],
  [0.88, 0.84, 0.77],
];
const TILES: [number, number, number][] = [
  [0.72, 0.36, 0.26],
  [0.66, 0.31, 0.22],
  [0.78, 0.44, 0.32],
];

function distToPath(line: Polyline, x: number, z: number) {
  return distanceTo(line, x, z);
}

export function buildSettlements(
  heightAt: HeightAt,
  roads: Polyline[],
  keepClear: XZ[],
): { buildings: Building[]; fields: Field[]; trees: Tree[] } {
  const r = rng(424242);
  const buildings: Building[] = [];
  const fields: Field[] = [];
  const trees: Tree[] = [];
  const clusters = VILLAGES;
  const chLines = CHANNELS.map((c) => densify(c.ctrl, 8));
  const slopeAt = (x: number, z: number) => {
    const e = 4;
    return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  };
  for (const c of clusters) {
    const ca = Math.cos(c.ang);
    const sa = Math.sin(c.ang);
    const n = Math.ceil(c.R / c.spacing) + 1;
    for (let gi = -n; gi <= n; gi++) {
      for (let gj = -n; gj <= n; gj++) {
        // a street every third row: keep it empty
        if (gj % 3 === 0 && gj !== 0) continue;
        const lx = gi * c.spacing + (r() - 0.5) * 6;
        const lz = gj * c.spacing * 0.86 + (r() - 0.5) * 4;
        const rad = Math.hypot(lx, lz / 0.75) / c.R;
        if (rad > 1 || r() > 1.55 - rad * 0.7) continue;
        const x = c.cx + lx * ca - lz * sa;
        const z = c.cz + lx * sa + lz * ca;
        if (distanceTo(RIVER, x, z) < 62) continue;
        if (keepClear.some(([kx, kz]) => Math.hypot(x - kx, z - kz) < 70)) continue;
        if (roads.some((l) => distToPath(l, x, z) < 24)) continue;
        if (chLines.some((l, ci) => distanceTo(l, x, z) < CHANNELS[ci].half + 16)) continue;
        if (slopeAt(x, z) > 0.22) continue;
        // a yard tree instead of a house now and then
        if (r() < 0.13) {
          trees.push({ x, z, y: heightAt(x, z), r: 4 + r() * 3, h: 6 + r() * 4, tone: r(), delay: Math.min(0.75, c.start + rad * 0.42 + 0.1 + r() * 0.2) });
          continue;
        }
        const w = 13 + r() * 8;
        const d = 12 + r() * 6;
        const hgt = 8 + r() * (rad < 0.45 ? 12 : 6);
        // footprint base: the lowest corner, so no wall floats
        const hw = w / 2;
        const hd = d / 2;
        let base = Infinity;
        for (const [ox, oz] of [
          [-hw, -hd],
          [hw, -hd],
          [-hw, hd],
          [hw, hd],
        ]) {
          base = Math.min(base, heightAt(x + ox * ca - oz * sa, z + ox * sa + oz * ca));
        }
        const pitched = r() < 0.17;
        buildings.push({
          x,
          z,
          w,
          d,
          h: pitched ? hgt * 0.8 : hgt,
          rot: -c.ang + (r() - 0.5) * 0.12,
          base: base - 0.6,
          roof: pitched ? 'pitched' : 'flat',
          wall: WALLS[Math.floor(r() * WALLS.length)],
          roofColor: pitched ? TILES[Math.floor(r() * TILES.length)] : [0.8, 0.77, 0.71],
          delay: Math.min(0.68, c.start + rad * 0.42 + r() * 0.18),
        });
      }
    }
  }

  // fields: between the upper cluster and the river, and east of the village
  const fieldSpots: [number, number, number][] = [
    [174, -518, -0.3],
    [224, -442, -0.35],
    [262, -380, -0.4],
    [190, -362, -0.3],
    [245, -540, -0.3],
    [215, -610, -0.25],
    [200, -470, -0.3],
  ];
  for (const [x, z, rot] of fieldSpots) {
    if (distanceTo(RIVER, x, z) < 40) continue;
    if (roads.some((l) => distToPath(l, x, z) < 30)) continue;
    fields.push({ x, z, w: 34 + r() * 12, d: 18 + r() * 8, rot, tone: r(), delay: 0.3 + r() * 0.45 });
  }
  // trees by the river (part of the natural ground): clumps along both banks
  const rr = rng(777);
  for (let i = 0; i < RIVER.count; i += 1) {
    for (const side of [-1, 1]) {
      if (rr() > 0.55) continue;
      const a = Math.max(0, i - 1);
      const b = Math.min(RIVER.count - 1, i + 1);
      let tx = RIVER.x[b] - RIVER.x[a];
      let tz = RIVER.z[b] - RIVER.z[a];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const off = side * (channelHalf(RIVER.z[i]) + 8 + rr() * 26);
      const x = RIVER.x[i] - tz * off + (rr() - 0.5) * 6;
      const z = RIVER.z[i] + tx * off + (rr() - 0.5) * 6;
      if (z < -760 || z > 470) continue;
      if (noise(x / 70 + 3, z / 70) < -0.15) continue; // gaps between the clumps
      if (roads.some((l) => distToPath(l, x, z) < 12)) continue;
      trees.push({ x, z, y: heightAt(x, z), r: 3 + rr() * 3.5, h: 5 + rr() * 5, tone: rr(), delay: -1 });
    }
  }
  return { buildings, fields, trees };
}

/** boulders on the gravel bars and in the shallows (part of the natural ground) */
export type Rock = { x: number; z: number; y: number; s: number; rot: number; tone: number };

export function riverRocks(heightAt: HeightAt): Rock[] {
  const r = rng(5150);
  const rocks: Rock[] = [];
  for (let i = 0; i < RIVER.count; i++) {
    if (RIVER.z[i] < -760 || RIVER.z[i] > 470) continue;
    const a = Math.max(0, i - 1);
    const b = Math.min(RIVER.count - 1, i + 1);
    let tx = RIVER.x[b] - RIVER.x[a];
    let tz = RIVER.z[b] - RIVER.z[a];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const n = Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const off = (r() * 2 - 1) * (channelHalf(RIVER.z[i]) + 22);
      const x = RIVER.x[i] - tz * off + (r() - 0.5) * 5;
      const z = RIVER.z[i] + tx * off + (r() - 0.5) * 5;
      const s = 1.2 + r() * r() * 4;
      rocks.push({ x, z, y: Math.max(heightAt(x, z), waterLevel(z) - s * 0.4), s, rot: r() * Math.PI, tone: r() });
    }
  }
  return rocks;
}

// ---------------------------------------------------------------------------------------------
// layer 4 — the border line

export const BORDER_CTRL: XZ[] = [
  [300, -1500],
  [195, -935],
  [147, -717],
  [155, -521],
  [224, -320],
  [237, -208],
  [166, -49],
  [102, 65],
  [42, 169],
  [12, 251],
  [-20, 340],
  [-60, 450],
];
/** the border is a low, flat band hugging the ground (as in the video), not a raised tube */
export const BORDER_WIDTH = 20;
export const BORDER_HEIGHT = 2.4;
/** width of the soft glow spread on the ground around it */
export const BORDER_GLOW_WIDTH = 70;

// ---------------------------------------------------------------------------------------------
// layer 5 — the operational picture

export type VehicleKind = 'tank' | 'apc' | 'truck';
export type VehicleDef = {
  kind: VehicleKind;
  side: 'own' | 'enemy';
  /** off-screen start, a bend, the final position (Bézier) */
  from: XZ;
  via: XZ;
  to: XZ;
  window: [number, number];
  /** symbol size; defaults to VEHICLE_SCALE (the far tanks are drawn larger, as in the video) */
  scale?: number;
};

export const VEHICLES: VehicleDef[] = [
  // own forces come up from the front of the frame, the enemy column down the east bank from the
  // back right, turning to face west — both drive across ground the camera sees, so their dust is too
  { kind: 'truck', side: 'own', from: [-560, 560], via: [-300, 250], to: [-92, 42], window: [0, 0.78] },
  { kind: 'apc', side: 'own', from: [-600, 640], via: [-380, 330], to: [-146, 192], window: [0.12, 0.9] },
  { kind: 'apc', side: 'own', from: [-320, 680], via: [-170, 340], to: [-60, 184], window: [0.22, 1] },
  { kind: 'tank', side: 'enemy', from: [650, -1320], via: [680, -950], to: [432, -905], window: [0.08, 0.84], scale: 15 },
  { kind: 'tank', side: 'enemy', from: [630, -1300], via: [640, -760], to: [395, -500], window: [0.18, 0.94], scale: 15 },
  { kind: 'tank', side: 'enemy', from: [610, -1280], via: [600, -580], to: [540, -760], window: [0.28, 1], scale: 15 },
];
/** The vehicles read as map symbols: larger than life, as in the video. */
export const VEHICLE_SCALE = 11.5;
