/**
 * Geometry and materials of the code-built layers scene, built once from world.ts. Every reveal
 * in the scene goes through a draw range or an instance matrix (never a shader uniform on a
 * shadow caster), so QualityCanvas's shadow cache sees each change.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BORDER_CTRL,
  BORDER_GLOW_WIDTH,
  BORDER_HEIGHT,
  BORDER_WIDTH,
  NX,
  NZ,
  PIPELINE,
  PIPE_LIFT,
  PIPE_RADIUS,
  RIVER,
  ROADS,
  X_MAX,
  X_MIN,
  Z_MAX,
  Z_MIN,
  buildSettlements,
  riverRocks,
  type Rock,
  buildTerrain,
  channelHalf,
  densify,
  distanceTo,
  makeHeightAt,
  waterLevel,
  type Building,
  type Field,
  type HeightAt,
  type Polyline,
  type RoadDef,
  type Tree,
  type VehicleKind,
  VEHICLES,
} from './world';

// ---------------------------------------------------------------------------------------------
// shared GLSL

const NOISE_GLSL = /* glsl */ `
float lbHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 lbHash2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float lbNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(lbHash(i), lbHash(i + vec2(1., 0.)), u.x), mix(lbHash(i + vec2(0., 1.)), lbHash(i + vec2(1., 1.)), u.x), u.y);
}
// octaves rotated against each other, so no axis-aligned lattice shows on far slopes
const mat2 LB_ROT = mat2(.8, -.6, .6, .8);
float lbFbm3(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * lbNoise(p); p = LB_ROT * p * 2.03 + 17.1; a *= .5; } return s / .875; }
float lbFbm5(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * lbNoise(p); p = LB_ROT * p * 2.03 + 17.1; a *= .5; } return s / .96875; }
float lbRidge(vec2 p) { return 1. - abs(2. * lbFbm3(p) - 1.); }
// rock blocks (Voronoi): xy = the block's facet tilt (-1..1), z = distance to its edge, w = tone
vec4 lbFacet(vec2 p) {
  vec2 g = floor(p), f = p - g, id = g;
  float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    float d = length(f - o - lbHash2(g + o));
    if (d < d1) { d2 = d1; d1 = d; id = g + o; } else if (d < d2) { d2 = d; }
  }
  return vec4(lbHash2(id + 19.7) * 2. - 1., d2 - d1, lbHash(id + 7.3));
}
// scattered round shrubs: coverage 0..1
float lbShrubs(vec2 p, float cell, float density) {
  vec2 g = floor(p / cell); vec2 f = p / cell - g; float cov = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    if (lbHash(g + o + 41.3) > density) continue;
    vec2 c = o + .2 + .6 * lbHash2(g + o);
    float r = .2 + .28 * lbHash(g + o + 7.7);
    cov = max(cov, 1. - smoothstep(.55, 1., length(f - c) / r));
  }
  return cov;
}
// bushes on a jittered grid: x = coverage, y = crown shading (lit towards the sun), z = tone
vec3 lbBushes(vec2 p, float cell, float density, vec2 sun) {
  vec2 g = floor(p / cell); vec2 f = p / cell - g; vec3 best = vec3(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    if (lbHash(g + o + 41.3) > density) continue;
    vec2 c = o + .2 + .6 * lbHash2(g + o);
    float r = .2 + .28 * lbHash(g + o + 7.7);
    vec2 dv = (f - c) / r;
    float cov = 1. - smoothstep(.7, 1., length(dv));
    if (cov > best.x) best = vec3(cov, clamp(.5 + .5 * dot(dv, sun), 0., 1.), lbHash(g + o + 3.1));
  }
  return best;
}
vec3 lbLin(vec3 c) { return pow(c, vec3(2.2)); }
`;

// ---------------------------------------------------------------------------------------------
// terrain

export function terrainMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aRiver; attribute vec4 aZone; attribute vec2 aCurv;
varying vec3 vWPos; varying vec3 vWN; varying float vRiver; varying vec4 vZone; varying vec2 vCurv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.)).xyz;
vWN = normalize(mat3(modelMatrix) * objectNormal);
vRiver = aRiver; vZone = aZone; vCurv = aCurv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos; varying vec3 vWN; varying float vRiver; varying vec4 vZone; varying vec2 vCurv;
${NOISE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec2 tp = vWPos.xz;
vec3 tn = normalize(vWN);
float slope = 1. - tn.y;
float big = lbFbm3(tp * .0042);
float mid = lbFbm5(tp * .028);
float fine = lbNoise(tp * .45);
float chan = vCurv.y;
// the sun's direction on the ground (it stands in the back right)
vec2 sunXZ = vec2(.857, -.514);
// soil: warm tan, browner patches (sampled from the video's ground: #b79775, #a28c71, #c8b39f)
vec3 soil = mix(vec3(.72, .6, .47), vec3(.9, .79, .64), smoothstep(.25, .75, big));
soil = mix(soil, vec3(.8, .66, .5), smoothstep(.5, .74, mid) * .35);
soil = mix(soil, vec3(.64, .53, .42), smoothstep(.6, .82, lbFbm3(tp * .009 + 11.)) * .4);
// dry washes: pale meandering gravel threads across the plain
float wash = 1. - smoothstep(.006, .02, abs(lbFbm3(tp * .0055 + vec2(lbNoise(tp * .01) * 1.4, 0.)) - .5));
soil = mix(soil, vec3(.84, .79, .69), wash * (1. - vZone.x) * .35);
// front-left badlands: pale cracked clay
float clay = vZone.z * smoothstep(.46, .64, lbFbm3(tp * .012 + 3.7));
float mud = 1. - smoothstep(.0, .05, abs(lbNoise(tp * .21) - .5));
soil = mix(soil, vec3(.87, .85, .8) * (1. - .2 * mud), clay * .9);
// on the massif the ground is rock debris: greyer than the valley sand (sampled #b9ab94, #a3937c)
soil = mix(soil, vec3(.67, .61, .53), vZone.x * .85);
// rock: pale limestone, weathered darker, with a network of thin dark cracks
// (biplanar: steep faces take the pattern from an upright plane, not from above, so they are not
// streaked; one plane on the x = -z diagonal serves faces turned east or south, as the massif's are)
vec2 fp = vec2((vWPos.x - vWPos.z) * .7071, vWPos.y);
vec2 tw = pow(vec2(abs(tn.x + tn.z) * .7071, abs(tn.y)), vec2(4.));
tw /= tw.x + tw.y;
float rockN = tw.y * lbFbm5(tp * .028);
float crevN = tw.y * lbNoise(tp * .11);
if (tw.x > .02) { rockN += tw.x * lbFbm5(fp * .028 + 3.1); crevN += tw.x * lbNoise(fp * .11 + 3.1); }
vec3 rock = mix(vec3(.47, .45, .42), vec3(.82, .79, .74), smoothstep(.38, .62, rockN));
float crev = 1. - smoothstep(.0, .035, abs(crevN - .5));
rock *= 1. - .5 * crev;
float rockAmt = smoothstep(.22, .45, slope + (mid - .5) * .3);
rockAmt = max(rockAmt, vZone.w * smoothstep(.4, .64, mid + slope * 1.6));
rockAmt = max(rockAmt, vZone.x * smoothstep(.72, .92, mid + slope * 1.3));
rockAmt = clamp(rockAmt, 0., 1.);
// (the outcrops are where the video has them: vZone.w, with a ragged edge)
float crop = vZone.w + .3 * (lbFbm3(tp * .03) - .5);
rockAmt = max(rockAmt * mix(1., smoothstep(.1, .55, crop), vZone.x), smoothstep(.2, .7, crop) * smoothstep(.08, .3, slope));
rockAmt = clamp(rockAmt, 0., 1.);
// the rock breaks into blocks: each lit as one plane (its own tilt), its own tone, dark cracks
// between them; upright faces take blocks wider than tall (bedding), from the upright plane
vec4 fa = vec4(0., 0., 1., .5);
bool vertFace = tw.x > tw.y;
if (rockAmt > .02) fa = lbFacet(vertFace ? fp * vec2(.05, .09) + 5.3 : tp * .05);
rock *= .8 + .4 * fa.w;
rock *= 1. - .4 * (1. - smoothstep(.0, .07, fa.z));
vec3 tcol = mix(soil, rock, rockAmt);
// weathered streaks down the rock faces
float streak = lbNoise(vec2((tw.x * fp.x + tw.y * tp.x) * .09, vWPos.y * .012));
tcol *= 1. - rockAmt * .12 * smoothstep(.45, .8, streak);
// the dry channels: shaded walls, a pale gravel bed
float bed = smoothstep(2.5, 4.5, chan);
tcol *= 1. - .32 * smoothstep(.5, 2.6, chan) * (1. - bed);
tcol = mix(tcol, vec3(.8, .75, .66) * (.9 + .2 * fine), bed * .55);
// river: gravel bars, then green banks
float bank = 1. - smoothstep(18., 46., vRiver - 12. * (mid - .5));
tcol = mix(tcol, vec3(.78, .75, .69) * (.9 + .2 * fine), bank * .85);
// cobbles on the bars, and a dark wet margin where the water laps the bank
tcol *= 1. - bank * .22 * smoothstep(.45, .75, lbNoise(tp * .7));
tcol *= 1. - .3 * (1. - smoothstep(13., 21., vRiver + 4. * (fine - .5)));
float riparian = smoothstep(14., 24., vRiver) * (1. - smoothstep(30., 62., vRiver + 30. * (mid - .5)));
tcol = mix(tcol, vec3(.42, .43, .28), riparian * .22);
tcol *= .9 + .2 * fine;
// bushes in natural groups: groves, smaller clumps inside them, a line along the channels and
// the river, the odd one alone on the sand; each with a lit crown and a shadow beside it
float grp = smoothstep(.48, .7, lbFbm3(tp * .011 + 5.));
float grp2 = smoothstep(.5, .78, lbNoise(tp * .05 + 9.));
float lip = smoothstep(.2, 1.5, chan) * (1. - smoothstep(3.5, 5.5, chan));
float dens = .006 + .5 * grp * (.3 + .7 * grp2)
  + vZone.x * (1. - rockAmt * .85) * (.34 + .6 * grp2)
  + vZone.y * (.08 + .4 * grp2)
  + .7 * riparian + .5 * lip;
dens = clamp(dens, 0., .9) * (1. - vZone.z * .7);
// (the height term shortens them again on slopes turned to the camera, where z alone would stretch them)
vec2 bp = vec2(tp.x, tp.y * .6 - vWPos.y * .7);
vec2 bsun = normalize(vec2(sunXZ.x, sunXZ.y * .6));
vec3 b1 = lbBushes(bp, 8.5, dens, bsun);
vec3 b2 = lbBushes(bp + 2.3, 4.2, dens * .45, bsun);
vec3 bush = b1.x >= b2.x ? b1 : b2;
float shd = max(lbBushes(bp + bsun * 3.2, 8.5, dens, bsun).x, lbBushes(bp + 2.3 + bsun * 1.8, 4.2, dens * .45, bsun).x);
tcol *= 1. - .4 * shd * (1. - bush.x);
vec3 bc = mix(vec3(.16, .16, .08), vec3(.34, .34, .19), bush.z) * (.55 + .7 * bush.y);
tcol = mix(tcol, bc, bush.x * .95);
float shrub = bush.x;
// relief shading: gullies and valley floors darker, crests a touch lighter
float cav = clamp(vCurv.x * .1, -.3, .6);
tcol *= 1. - max(cav, 0.) * .42 + max(-cav, 0.) * .14;
diffuseColor.rgb = lbLin(tcol);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // fine relief the 3 m grid cannot carry: cracks and boulders on rock, ripples on sand
  float e = .8;
  vec2 q = tp * .09;
  float h0 = lbFbm3(q);
  float hx = lbFbm3(q + vec2(e * .09, 0.));
  float hz = lbFbm3(q + vec2(0., e * .09));
  float k = .8 + 4.5 * rockAmt + 1.5 * shrub;
  vec3 dn = k * vec3(h0 - hx, 0., h0 - hz);
  // rock: a second, finer and sharper relief (ridged), so ledges and blocks catch the light
  if (rockAmt > .02) {
    vec3 rd = vec3(0.);
    if (tw.y > .02) {
      vec2 q2 = tp * .16;
      float r0 = lbRidge(q2);
      rd += tw.y * vec3(r0 - lbRidge(q2 + vec2(.1, 0.)), 0., r0 - lbRidge(q2 + vec2(0., .1)));
    }
    if (tw.x > .02) {
      vec2 q2 = fp * .16 + 3.1;
      float r0 = lbRidge(q2);
      rd += tw.x * ((r0 - lbRidge(q2 + vec2(.1, 0.))) * vec3(.7071, 0., -.7071) + vec3(0., r0 - lbRidge(q2 + vec2(0., .1)), 0.));
    }
    dn += rockAmt * 1.8 * rd;
    // each block a plane of its own, so light and shadow break on its edges
    dn += rockAmt * .75 * (vertFace ? vec3(fa.x * .7071, fa.y, -fa.x * .7071) : vec3(fa.x, 0., fa.y));
  }
  vec3 pn = normalize(tn + dn);
  normal = normalize((viewMatrix * vec4(pn, 0.)).xyz);
}`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-terrain';
  return m;
}

export type World = {
  heightAt: HeightAt;
  terrain: THREE.BufferGeometry;
  water: THREE.BufferGeometry;
  roads: RoadMesh[];
  bridge: BridgeMesh;
  pipe: TubeMesh;
  pipeSupports: { geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; at: number[] };
  buildings: Building[];
  trees: Tree[];
  rocks: Rock[];
  fields: THREE.BufferGeometry;
  border: BandMesh;
  borderGlow: BandMesh;
};

function terrainGeometry(heights: Float32Array, river: Float32Array, zone: Float32Array, curv: Float32Array, chan: Float32Array) {
  const n = (NX + 1) * (NZ + 1);
  const pos = new Float32Array(n * 3);
  for (let j = 0; j <= NZ; j++) {
    const z = Z_MIN + (j * (Z_MAX - Z_MIN)) / NZ;
    for (let i = 0; i <= NX; i++) {
      const k = j * (NX + 1) + i;
      pos[k * 3] = X_MIN + (i * (X_MAX - X_MIN)) / NX;
      pos[k * 3 + 1] = heights[k];
      pos[k * 3 + 2] = z;
    }
  }
  const index = new Uint32Array(NX * NZ * 6);
  let p = 0;
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i;
      const b = a + 1;
      const c = a + NX + 1;
      const d = c + 1;
      // behind the crest the ground drops out of sight (world.ts massifHeight): no triangles there
      if (Math.max(heights[a], heights[b], heights[c], heights[d]) < -20) continue;
      // diagonal b–c, matching makeHeightAt
      index[p++] = a;
      index[p++] = c;
      index[p++] = b;
      index[p++] = b;
      index[p++] = c;
      index[p++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRiver', new THREE.BufferAttribute(river, 1));
  g.setAttribute('aZone', new THREE.BufferAttribute(zone, 4));
  // concavity and channel depth share one attribute
  const cc = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    cc[k * 2] = curv[k];
    cc[k * 2 + 1] = chan[k];
  }
  g.setAttribute('aCurv', new THREE.BufferAttribute(cc, 2));
  g.setIndex(new THREE.BufferAttribute(index.slice(0, p), 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function waterGeometry() {
  const L = RIVER;
  const cols = 4;
  const pos: number[] = [];
  const col: number[] = [];
  const uvw: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < L.count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(L.count - 1, i + 1);
    let tx = L.x[b] - L.x[a];
    let tz = L.z[b] - L.z[a];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const half = channelHalf(L.z[i]) + 2;
    const y = waterLevel(L.z[i]);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const off = (u - 0.5) * 2 * half;
      pos.push(L.x[i] - tz * off, y, L.z[i] + tx * off);
      uvw.push(u, L.s[i]);
      // smoky blue-grey (sampled from the video: #567178 deep, #708086 shallows), paler at the banks
      const edge = Math.abs(u - 0.5) * 2;
      const t = edge * edge;
      const c0 = new THREE.Color().setRGB(0.22 + 0.14 * t, 0.34 + 0.12 * t, 0.4 + 0.1 * t, THREE.SRGBColorSpace);
      col.push(c0.r, c0.g, c0.b);
    }
    if (i > 0) {
      const r0 = (i - 1) * (cols + 1);
      const r1 = i * (cols + 1);
      for (let c = 0; c < cols; c++) idx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aWater', new THREE.Float32BufferAttribute(uvw, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.02 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aWater; varying vec2 vWater;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater = aWater;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vWater;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// a braided channel: gravel bars split the water into threads (the gravel bed shows through)
float across = abs(vWater.x - .5) * 2.;
float bar = lbFbm3(vec2(vWater.y * .02, vWater.x * 2.4 + 3.)) - across * .1;
if (bar > .6) discard;
float rip = lbFbm3(vec2(vWater.y * .09, vWater.x * 9.));
diffuseColor.rgb *= .9 + .18 * rip;
// the gravel bed showing through the shallows: mottled stones near the bars and banks
float shallow = max(smoothstep(.35, .58, bar), smoothstep(.55, .95, across));
float stones = lbNoise(vec2(vWater.y * .6, vWater.x * 40.));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5, .54, .52) * (.85 + .3 * stones), shallow * .28);
// rapids: stretches where the flow breaks white over the stones, chevrons pointing downstream
float rapid = smoothstep(.58, .72, lbFbm3(vec2(vWater.y * .006 + 9., 1.3)));
float chevron = lbNoise(vec2(vWater.y * .22 + across * 3., vWater.x * 6.));
float white = rapid * smoothstep(.5, .75, chevron);
// riffles along the flow, foam where the water meets a bar or the bank
float riffle = smoothstep(.64, .8, lbFbm3(vec2(vWater.y * .05, vWater.x * 14.)));
float foam = smoothstep(.52, .6, bar) + smoothstep(.8, .98, across) * .7;
// kept soft: a few pale threads, not white stripes
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.74, .79, .8), clamp(riffle * .1 + foam * .22 + white * .3, 0., .38));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // ripples: the sun glints off them (a slight current-wise stretch)
  vec2 q = vec2(vWater.y * .18, vWater.x * 7.);
  float h0 = lbFbm3(q);
  float hx = lbFbm3(q + vec2(.05, 0.));
  float hz = lbFbm3(q + vec2(0., .05));
  vec3 pn = normalize(vec3((h0 - hx) * 3., 1., (h0 - hz) * 3.));
  normal = normalize(normal + (viewMatrix * vec4(pn - vec3(0., 1., 0.), 0.)).xyz);
}`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-water';
  return m;
}

// ---------------------------------------------------------------------------------------------
// roads: draped ribbons, drawn on by draw range (rows follow the path)

export type RoadMesh = {
  def: RoadDef;
  line: Polyline;
  geometry: THREE.BufferGeometry;
  rows: number;
  /** indices per row */
  perRow: number;
};

const ROAD_COLS = 4;

function ribbon(line: Polyline, width: number, yAt: (i: number, x: number, z: number) => number) {
  const pos = new Float32Array(line.count * (ROAD_COLS + 1) * 3);
  const uv = new Float32Array(line.count * (ROAD_COLS + 1) * 2);
  const idx: number[] = [];
  for (let i = 0; i < line.count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(line.count - 1, i + 1);
    let tx = line.x[b] - line.x[a];
    let tz = line.z[b] - line.z[a];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    for (let c = 0; c <= ROAD_COLS; c++) {
      const u = c / ROAD_COLS;
      const off = (u - 0.5) * width;
      const x = line.x[i] - tz * off;
      const z = line.z[i] + tx * off;
      const k = i * (ROAD_COLS + 1) + c;
      pos[k * 3] = x;
      pos[k * 3 + 1] = yAt(i, x, z);
      pos[k * 3 + 2] = z;
      uv[k * 2] = u;
      uv[k * 2 + 1] = line.s[i];
    }
    if (i > 0) {
      const r0 = (i - 1) * (ROAD_COLS + 1);
      const r1 = i * (ROAD_COLS + 1);
      for (let c = 0; c < ROAD_COLS; c++) idx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRoad', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function roadMaterial(kind: RoadDef['kind']) {
  const m = new THREE.MeshStandardMaterial({
    roughness: 0.9,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  const body =
    kind === 'asphalt'
      ? `
vec3 c = vec3(.56, .55, .53) * (.92 + .14 * lbNoise(vRoad.yy * .3 + vRoad.x * 4.));
float shoulder = 1. - smoothstep(.08, .14, min(vRoad.x, 1. - vRoad.x));
c = mix(c, vec3(.8, .77, .7), shoulder);
float dash = step(abs(vRoad.x - .5), .035) * step(fract(vRoad.y / 14.), .5);
c = mix(c, vec3(.93, .92, .88), dash);`
      : kind === 'dirt'
        ? `
vec3 c = vec3(.88, .8, .68) * (.94 + .1 * lbNoise(vRoad.yy * .2 + vRoad.x * 3.));
float rut = 1. - smoothstep(.0, .06, abs(abs(vRoad.x - .5) - .2));
c = mix(c, vec3(.78, .69, .56), rut * .35);
float verge = 1. - smoothstep(.0, .16, min(vRoad.x, 1. - vRoad.x));
c = mix(c, vec3(.73, .64, .52), verge * .5);`
        : `
vec3 c = vec3(.55, .52, .49) * (.9 + .2 * lbNoise(vRoad.yy * .8 + vRoad.x * 9.));
float tie = step(.3, vRoad.x) * step(vRoad.x, .7) * step(fract(vRoad.y / 2.4), .45);
c = mix(c, vec3(.36, .31, .26), tie * .8);
float rail = 1. - smoothstep(.0, .035, abs(abs(vRoad.x - .5) - .12));
c = mix(c, vec3(.24, .23, .22), rail);
float edge = 1. - smoothstep(.06, .16, min(vRoad.x, 1. - vRoad.x));
c = mix(c, vec3(.74, .7, .62), edge * .7);`;
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRoad; varying vec2 vRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vRoad;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${body}\ndiffuseColor.rgb = lbLin(c);`);
  };
  m.customProgramCacheKey = () => `lab-layers-road-${kind}`;
  return m;
}

// ---------------------------------------------------------------------------------------------
// the bridge: a swept deck (with parapets) under the main road, and piers in the river

export type BridgeMesh = {
  geometry: THREE.BufferGeometry;
  /** main-road row where the deck starts, and its rows */
  firstRow: number;
  rows: number;
  vertsPerRow: number;
  piers: { geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; at: number[] };
};

function bridgeFor(line: Polyline, width: number, deckY: (i: number) => number, first: number, last: number): BridgeMesh {
  const hw = width / 2;
  // cross-section (across, up), a closed loop: parapets on top, the girder below
  const sec: [number, number][] = [
    [-hw - 0.7, 1.2],
    [-hw, 1.2],
    [-hw, 0],
    [hw, 0],
    [hw, 1.2],
    [hw + 0.7, 1.2],
    [hw + 0.7, -2.6],
    [-hw - 0.7, -2.6],
  ];
  const pos: number[] = [];
  const corner = (i: number, s: [number, number]) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(line.count - 1, i + 1);
    let tx = line.x[b] - line.x[a];
    let tz = line.z[b] - line.z[a];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    return [line.x[i] - tz * s[0], deckY(i) - 0.05 + s[1], line.z[i] + tx * s[0]];
  };
  for (let i = first; i < last; i++) {
    for (let e = 0; e < sec.length; e++) {
      const s0 = sec[e];
      const s1 = sec[(e + 1) % sec.length];
      const a0 = corner(i, s0);
      const a1 = corner(i, s1);
      const b0 = corner(i + 1, s0);
      const b1 = corner(i + 1, s1);
      pos.push(...a0, ...b0, ...a1, ...a1, ...b0, ...b1);
    }
  }
  // end caps are hidden in the abutments
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const vertsPerRow = sec.length * 6;

  const pierGeo = new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, 0.5, 0);
  const matrices: THREE.Matrix4[] = [];
  const at: number[] = [];
  const span = line.s[last] - line.s[first];
  const nPiers = Math.max(2, Math.round(span / 18));
  for (let k = 1; k < nPiers; k++) {
    const target = line.s[first] + (span * k) / nPiers;
    let i = first;
    while (i < last && line.s[i] < target) i++;
    const bottom = waterLevel(line.z[i]) - 4;
    const top = deckY(i) - 2.6;
    if (top <= bottom) continue;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(line.x[i], bottom, line.z[i]),
      new THREE.Quaternion(),
      new THREE.Vector3(3, top - bottom, 3),
    );
    matrices.push(m);
    at.push(i);
  }
  return { geometry: g, firstRow: first, rows: last - first, vertsPerRow, piers: { geometry: pierGeo, matrices, at } };
}

// ---------------------------------------------------------------------------------------------
// the border: a flat band draped on the ground, and a glow ribbon spread around it
// (rows follow the path, so both draw on by draw range, like the roads)

export type BandMesh = { geometry: THREE.BufferGeometry; rows: number; perRow: number };

/**
 * Sweeps a cross-section (offset across the path in metres, height above the ground) along the
 * path; every vertex sits on the ground under it, so the band hugs the relief.
 */
function bandAlong(line: Polyline, section: [number, number][], groundAt: (x: number, z: number) => number): BandMesh {
  const cols = section.length;
  const pos = new Float32Array(line.count * cols * 3);
  const uv = new Float32Array(line.count * cols * 2);
  const idx: number[] = [];
  const a0 = section[0][0];
  const a1 = section[cols - 1][0];
  for (let i = 0; i < line.count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(line.count - 1, i + 1);
    let tx = line.x[b] - line.x[a];
    let tz = line.z[b] - line.z[a];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    for (let c = 0; c < cols; c++) {
      const [off, h] = section[c];
      const x = line.x[i] - tz * off;
      const z = line.z[i] + tx * off;
      const k = i * cols + c;
      pos[k * 3] = x;
      pos[k * 3 + 1] = groundAt(x, z) + h;
      pos[k * 3 + 2] = z;
      uv[k * 2] = (off - a0) / (a1 - a0);
      uv[k * 2 + 1] = line.s[i];
    }
    if (i > 0) {
      const r0 = (i - 1) * cols;
      const r1 = i * cols;
      for (let c = 0; c < cols - 1; c++) idx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aBand', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geometry: g, rows: line.count - 1, perRow: (cols - 1) * 6 };
}

/** The border band: glowing orange, a bright core and two light stripes running along it. */
export function borderMaterial() {
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ee7a1f'),
    emissive: new THREE.Color('#ff6a10'),
    emissiveIntensity: 0.55,
    roughness: 0.4,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -8,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aBand; varying vec2 vBand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBand = aBand;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBand;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float across = abs(vBand.x - .5) * 2.;
float core = 1. - smoothstep(.0, .22, across);
float stripes = 1. - smoothstep(.0, .06, abs(across - .62));
totalEmissiveRadiance *= .7 + .9 * core + .5 * stripes;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1., .78, .5), stripes * .3 + core * .1);`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-border';
  return m;
}

/** The glow: additive orange spread on the ground, strongest under the band. */
export function borderGlowMaterial() {
  const m = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ff7a1c'),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
    toneMapped: false,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aBand; varying vec2 vBand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBand = aBand;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBand;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float g = 1. - abs(vBand.x - .5) * 2.;
diffuseColor.a *= .42 * g * g * g;`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-border-glow';
  return m;
}

// ---------------------------------------------------------------------------------------------
// dust behind the vehicles: camera-facing soft puffs, one instance each, alpha per instance

export const DUST_PER_VEHICLE = 18;
export const UNIT_PUFF = new THREE.PlaneGeometry(1, 1);

export function dustMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color('#f1e8d8'), transparent: true, depthWrite: false });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha; varying float vAlpha; varying vec2 vPuff; varying float vSeed;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvAlpha = aAlpha; vPuff = uv; vSeed = float(gl_InstanceID) * 7.31;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vAlpha; varying vec2 vPuff; varying float vSeed;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec2 d = vPuff - .5;
float billow = lbFbm3(vPuff * 3.2 + vSeed);
float r = length(d) * 2. + (billow - .5) * .55;
float a = 1. - smoothstep(.35, 1., r);
// lit from above: bright billows on top, a shaded underside, so the cloud reads against the sand
diffuseColor.rgb *= mix(.72, 1.04, smoothstep(.15, .85, vPuff.y + (billow - .5) * .5)) * (.92 + .16 * billow);
diffuseColor.a *= vAlpha * a;`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-dust';
  return m;
}

// ---------------------------------------------------------------------------------------------
// tubes (pipeline), drawn on by draw range

export type TubeMesh = { geometry: THREE.TubeGeometry; segments: number; radial: number };

function tubeAlong(line: Polyline, lift: (x: number, z: number) => number, radius: number, radial: number): TubeMesh {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < line.count; i++) pts.push(new THREE.Vector3(line.x[i], lift(line.x[i], line.z[i]), line.z[i]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const segments = Math.max(16, Math.round(line.length / 2.5));
  const geometry = new THREE.TubeGeometry(curve, segments, radius, radial, false);
  return { geometry, segments, radial };
}

// ---------------------------------------------------------------------------------------------
// fields (part of the settlements layer): draped patches, faded in by a uniform (no shadows)

function fieldsGeometry(fields: Field[], heightAt: HeightAt) {
  const parts: THREE.BufferGeometry[] = [];
  for (const f of fields) {
    const sx = 8;
    const sz = 5;
    const pos: number[] = [];
    const attr: number[] = [];
    const idx: number[] = [];
    const ca = Math.cos(f.rot);
    const sa = Math.sin(f.rot);
    for (let j = 0; j <= sz; j++) {
      for (let i = 0; i <= sx; i++) {
        const lx = (i / sx - 0.5) * f.w;
        const lz = (j / sz - 0.5) * f.d;
        const x = f.x + lx * ca - lz * sa;
        const z = f.z + lx * sa + lz * ca;
        pos.push(x, heightAt(x, z) + 0.3, z);
        attr.push(i / sx, j / sz, f.tone, f.delay);
      }
    }
    for (let j = 0; j < sz; j++) {
      for (let i = 0; i < sx; i++) {
        const a = j * (sx + 1) + i;
        idx.push(a, a + sx + 1, a + 1, a + 1, a + sx + 1, a + sx + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aField', new THREE.Float32BufferAttribute(attr, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  return parts.length ? mergeGeometries(parts)! : new THREE.BufferGeometry();
}

export function fieldsMaterial(reveal: { value: number }) {
  const m = new THREE.MeshStandardMaterial({
    roughness: 0.95,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uReveal = reveal;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aField; varying vec4 vField;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvField = aField;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uReveal; varying vec4 vField;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 g = mix(vec3(.46, .5, .32), vec3(.62, .62, .42), vField.z);
float row = step(.5, fract(vField.x * 16.));
g *= .86 + .14 * row;
float edge = smoothstep(0., .05, min(min(vField.x, 1. - vField.x), min(vField.y, 1. - vField.y)));
diffuseColor.rgb = lbLin(g);
diffuseColor.a = smoothstep(vField.w, vField.w + .25, uReveal) * mix(.6, .95, edge);`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-fields';
  return m;
}

// ---------------------------------------------------------------------------------------------
// buildings: walls + roofs as instances

export function wallMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.88 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWallUv; varying float vSide;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallUv = uv; vSide = 1. - abs(normal.y);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWallUv; varying float vSide;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec2 cell = fract(vWallUv * vec2(3., 2.));
float win = step(.3, cell.x) * step(cell.x, .7) * step(.35, cell.y) * step(cell.y, .75) * step(.18, vWallUv.y);
diffuseColor.rgb *= mix(1., .38, win * vSide);
diffuseColor.rgb *= mix(1., .86, (1. - smoothstep(0., .1, vWallUv.y)) * vSide);`,
      );
  };
  m.customProgramCacheKey = () => 'lab-layers-walls';
  return m;
}

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
/** a gable along x: triangle in (z, y), base on y = 0 */
export const UNIT_GABLE = (() => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, 0);
  s.lineTo(0.5, 0);
  s.lineTo(0, 1);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  // extrude runs along +z; turn it to run along x, centred
  g.translate(0, 0, -0.5);
  g.rotateY(Math.PI / 2);
  g.computeVertexNormals();
  return g;
})();

/** a faceted boulder, unit size, sitting on y = 0 */
export const UNIT_ROCK = (() => {
  const g = new THREE.DodecahedronGeometry(0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 0.6 + 0.2);
  g.computeVertexNormals();
  return g;
})();

/** a lumpy tree crown, base at y = 0, unit radius and height */
export const UNIT_CROWN = (() => {
  const g = new THREE.IcosahedronGeometry(0.5, 2);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + 0.16 * Math.sin(v.x * 17 + v.y * 11) * Math.cos(v.z * 13 - v.y * 7);
    v.multiplyScalar(k);
    p.setXYZ(i, v.x, v.y + 0.5, v.z);
  }
  g.computeVertexNormals();
  return g;
})();

// ---------------------------------------------------------------------------------------------
// vehicles: low-poly models built from boxes and cylinders, forward = +x, base at y = 0

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}
function wheel(r: number, wdt: number, x: number, y: number, z: number) {
  return new THREE.CylinderGeometry(r, r, wdt, 14).rotateX(Math.PI / 2).translate(x, y, z);
}
function shapeOf(points: [number, number][]) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (const p of points.slice(1)) s.lineTo(p[0], p[1]);
  s.closePath();
  return s;
}
/** small chamfers on every armour plate, so edges catch the light like the rendered models */
const BEVEL = { bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 1 };
/** a prism from a side profile (x, y), extruded across z (centred) */
function profile(points: [number, number][], width: number, y = 0) {
  return new THREE.ExtrudeGeometry(shapeOf(points), { depth: width - 0.14, ...BEVEL }).translate(0, y, -(width - 0.14) / 2);
}
/** a prism from a cross-section (z, y), extruded along x from x0 to x0 + length */
function along(points: [number, number][], length: number, x0: number, y = 0) {
  return new THREE.ExtrudeGeometry(shapeOf(points), { depth: length - 0.14, ...BEVEL })
    .rotateY(Math.PI / 2)
    .translate(x0 + 0.07, y, 0);
}
/** a wheel with a hub: tyre (dark) and hub (body colour) */
function wheelSet(r: number, wdt: number, x: number, y: number, z: number, body: THREE.BufferGeometry[], dark: THREE.BufferGeometry[]) {
  dark.push(wheel(r, wdt, x, y, z));
  const out = Math.sign(z) * (wdt / 2 + 0.02);
  body.push(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 0.08, 12).rotateX(Math.PI / 2).translate(x, y, z + out));
  dark.push(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.14, 8).rotateX(Math.PI / 2).translate(x, y, z + out * 1.04));
}

function clean(g: THREE.BufferGeometry) {
  // ExtrudeGeometry carries a uv + groups; drop them so everything merges
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  out.clearGroups();
  out.computeVertexNormals();
  return out;
}

export function vehicleGeometry(kind: VehicleKind): { body: THREE.BufferGeometry; dark: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const dark: THREE.BufferGeometry[] = [];
  const barrel = (r0: number, r1: number, len: number, x: number, y: number, z = 0) =>
    new THREE.CylinderGeometry(r1, r0, len, 14).rotateZ(-Math.PI / 2).translate(x, y, z);
  if (kind === 'tank') {
    // main battle tank: hull between the tracks, sloped glacis, wedge turret with bustle
    body.push(profile([[-3.55, 0.5], [3.25, 0.5], [3.95, 1.05], [3.55, 1.6], [-3.55, 1.6], [-3.75, 0.95]], 2.7));
    body.push(profile([[-3.65, 1.55], [3.4, 1.55], [3.7, 1.75], [-3.65, 1.75]], 4.1)); // deck over the tracks
    // side skirts over the upper run of the tracks
    for (const z of [-1.98, 1.98]) body.push(profile([[-3.4, 0.75], [3.3, 0.75], [3.6, 1.55], [-3.55, 1.55]], 0.16).translate(0, 0, z));
    // tracks and road wheels
    for (const z of [-1.62, 1.62]) {
      dark.push(profile([[-3.85, 0.35], [-3.4, 0], [3.4, 0], [3.95, 0.4], [3.6, 1.0], [-3.7, 1.0]], 0.72).translate(0, 0, z));
      for (let i = 0; i < 6; i++) dark.push(wheel(0.36, 0.2, -2.6 + i * 1.04, 0.42, z + Math.sign(z) * 0.42));
    }
    // turret
    body.push(profile([[-2.05, 0], [1.25, 0], [2.25, 0.32], [1.85, 0.92], [-1.85, 0.92], [-2.3, 0.42]], 3.2, 1.74).translate(-0.3, 0, 0));
    body.push(profile([[-3.25, 0.12], [-2.2, 0.12], [-2.2, 0.82], [-3.15, 0.82]], 2.6, 1.74)); // bustle
    body.push(box(0.7, 0.72, 1.05, 2.05, 2.2, 0)); // mantlet
    body.push(barrel(0.15, 0.13, 5.6, 5.0, 2.22)); // gun
    body.push(barrel(0.24, 0.24, 0.95, 4.1, 2.22)); // fume extractor
    body.push(barrel(0.18, 0.18, 0.35, 7.7, 2.22)); // muzzle
    body.push(new THREE.CylinderGeometry(0.42, 0.46, 0.38, 12).translate(-0.8, 2.84, 0.75)); // commander's cupola
    body.push(new THREE.CylinderGeometry(0.34, 0.36, 0.22, 12).translate(-0.6, 2.75, -0.8)); // loader's hatch
    dark.push(barrel(0.05, 0.05, 1.0, -0.2, 3.15, 0.75)); // machine gun
    for (const z of [-1.45, 1.45]) dark.push(box(0.5, 0.32, 0.35, 0.9, 2.45, z)); // smoke dischargers
    body.push(box(1.0, 0.3, 0.6, -3.75, 1.05, 1.1)); // rear stowage
  } else if (kind === 'apc') {
    // 8×8 armoured personnel carrier
    body.push(profile([[-3.75, 0.85], [2.45, 0.85], [3.9, 1.5], [3.4, 2.3], [-3.55, 2.3], [-3.8, 1.55]], 2.95));
    body.push(profile([[-3.4, 2.28], [2.8, 2.28], [2.6, 2.45], [-3.3, 2.45]], 2.5)); // roof
    for (const z of [-1.5, 1.5]) body.push(box(6.8, 0.14, 0.22, -0.35, 1.75, z)); // side rails
    body.push(profile([[-0.85, 0], [0.65, 0], [1.0, 0.3], [0.7, 0.62], [-0.85, 0.62]], 1.6, 2.42).translate(-0.4, 0, 0)); // weapon station
    body.push(barrel(0.08, 0.07, 2.2, 1.55, 2.78));
    body.push(box(0.9, 0.12, 0.9, -2.3, 2.5, 0.5)); // hatches
    body.push(box(0.9, 0.12, 0.9, -2.3, 2.5, -0.5));
    body.push(box(0.22, 0.6, 2.4, 3.55, 1.6, 0)); // trim vane
    dark.push(box(0.1, 0.35, 0.9, 3.72, 2.0, 0.55)); // driver's vision block
    for (const x of [-2.7, -1.05, 0.85, 2.5]) for (const z of [-1.4, 1.4]) wheelSet(0.64, 0.5, x, 0.64, z, body, dark);
  } else {
    // 6×6 cargo truck with a canvas-covered bed
    dark.push(box(8.2, 0.42, 1.9, 0.2, 1.05, 0)); // chassis
    body.push(profile([[0, 0], [2.15, 0], [2.15, 1.25], [1.85, 2.25], [0, 2.25]], 2.5, 1.25).translate(2.0, 0, 0)); // cab
    dark.push(profile([[1.95, 1.3], [2.17, 1.3], [1.9, 2.1], [1.68, 2.1]], 2.2, 1.25).translate(2.0, 0, 0)); // windscreen
    for (const z of [-1.26, 1.26]) dark.push(box(1.0, 0.7, 0.04, 3.05, 3.0, z)); // side windows
    body.push(box(1.15, 1.0, 2.3, 4.7, 1.75, 0)); // bonnet
    dark.push(box(0.12, 0.62, 1.9, 5.3, 1.72, 0)); // grille
    for (const z of [-1.15, 1.15]) body.push(box(1.5, 0.12, 0.6, 3.85, 1.42, z)); // front wings
    body.push(box(5.3, 0.45, 2.6, -0.95, 1.5, 0)); // bed
    // canvas cover with ribs
    const arch: [number, number][] = [[-1.28, 0], [1.28, 0], [1.28, 1.35], [0.95, 1.9], [-0.95, 1.9], [-1.28, 1.35]];
    body.push(along(arch, 5.1, -3.5, 1.72));
    for (const x of [-3.0, -1.7, -0.4, 0.9]) dark.push(along(arch.map(([a, b]) => [a * 1.02, b * 1.02] as [number, number]), 0.14, x, 1.7));
    dark.push(barrel(0.32, 0.32, 1.1, 0.95, 1.05, 1.05)); // fuel tank
    for (const x of [3.6, -1.5, -2.95]) for (const z of [-1.2, 1.2]) wheelSet(0.66, 0.5, x, 0.66, z, body, dark);
  }
  return { body: mergeGeometries(body.map(clean))!, dark: mergeGeometries(dark.map(clean))! };
}

// ---------------------------------------------------------------------------------------------
// the whole world

export function buildWorld(): World {
  const t = buildTerrain();
  const heightAt = makeHeightAt(t.heights);
  const terrain = terrainGeometry(t.heights, t.river, t.zone, t.curv, t.chan);
  const water = waterGeometry();

  const ground = (x: number, z: number) => heightAt(x, z);
  const roads: RoadMesh[] = [];
  let bridge: BridgeMesh | null = null;
  for (const def of ROADS) {
    const line = densify(def.ctrl, 3);
    let yAt = (_i: number, x: number, z: number) => ground(x, z) + 0.35;
    if (def.id === 'main') {
      // the bridge: rows over the river valley, at a level that clears the water
      const over: boolean[] = [];
      for (let i = 0; i < line.count; i++) over.push(distanceTo(RIVER, line.x[i], line.z[i]) < channelHalf(line.z[i]) + 26);
      let first = over.indexOf(true);
      let last = over.lastIndexOf(true);
      if (first > 0 && last > first) {
        first = Math.max(0, first - 4);
        last = Math.min(line.count - 1, last + 4);
        const ya = ground(line.x[first], line.z[first]) + 0.35;
        const yb = ground(line.x[last], line.z[last]) + 0.35;
        const sa = line.s[first];
        const span = line.s[last] - sa;
        const deck = (i: number) => {
          const u = (line.s[i] - sa) / span;
          return Math.max(ya + (yb - ya) * u + 2.2 * Math.sin(Math.PI * u), ground(line.x[i], line.z[i]) + 0.35);
        };
        yAt = (i, x, z) => (i >= first && i <= last ? deck(i) : ground(x, z) + 0.35);
        bridge = bridgeFor(line, def.width, deck, first, last);
      }
    }
    const geometry = ribbon(line, def.width, yAt);
    roads.push({ def, line, geometry, rows: line.count - 1, perRow: ROAD_COLS * 6 });
  }

  const pipeLine = densify(PIPELINE.ctrl, 4);
  // the pipe runs straight over the dunes and small channels: its height is the ground's, averaged
  // over ±40 m along the route, never closer than 2 m to the ground under it
  const pipeY = (() => {
    const g = Array.from({ length: pipeLine.count }, (_, i) => ground(pipeLine.x[i], pipeLine.z[i]));
    return g.map((h, i) => {
      let sum = 0;
      let n = 0;
      for (let k = Math.max(0, i - 10); k <= Math.min(g.length - 1, i + 10); k++) {
        sum += g[k];
        n++;
      }
      return Math.max(sum / n + PIPE_LIFT, h + 2);
    });
  })();
  const pipeAt = (x: number, z: number) => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < pipeLine.count; i++) {
      const d = (pipeLine.x[i] - x) ** 2 + (pipeLine.z[i] - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return pipeY[best];
  };
  const pipe = tubeAlong(pipeLine, pipeAt, PIPE_RADIUS, 8);
  const supGeo = new THREE.BoxGeometry(1.5, 1, 1.5).translate(0, 0.5, 0);
  const supMatrices: THREE.Matrix4[] = [];
  const supAt: number[] = [];
  for (let s = 10; s < pipeLine.length; s += 22) {
    let i = 0;
    while (i < pipeLine.count - 1 && pipeLine.s[i] < s) i++;
    const x = pipeLine.x[i];
    const z = pipeLine.z[i];
    const y0 = ground(x, z) - 0.5;
    supMatrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y0, z), new THREE.Quaternion(), new THREE.Vector3(1, pipeY[i] - y0, 1)));
    supAt.push(s / pipeLine.length);
  }

  const settled = buildSettlements(
    heightAt,
    roads.map((r) => r.line),
    VEHICLES.map((v) => v.to),
  );
  const fields = fieldsGeometry(settled.fields, heightAt);

  const borderLine = densify(BORDER_CTRL, 3);
  const borderGround = (x: number, z: number) => Math.max(ground(x, z), waterLevel(z)) + 0.5;
  // a low rounded band: flat top, soft shoulders
  const hw = BORDER_WIDTH / 2;
  const H = BORDER_HEIGHT;
  const border = bandAlong(
    borderLine,
    [
      [-hw, 0],
      [-hw * 0.9, H * 0.55],
      [-hw * 0.7, H * 0.9],
      [-hw * 0.35, H],
      [0, H],
      [hw * 0.35, H],
      [hw * 0.7, H * 0.9],
      [hw * 0.9, H * 0.55],
      [hw, 0],
    ],
    borderGround,
  );
  const gw = BORDER_GLOW_WIDTH / 2;
  const borderGlow = bandAlong(
    borderLine,
    Array.from({ length: 9 }, (_, i) => [-gw + (i * 2 * gw) / 8, 0.15] as [number, number]),
    borderGround,
  );

  return {
    heightAt,
    terrain,
    water,
    roads,
    bridge: bridge!,
    pipe,
    pipeSupports: { geometry: supGeo, matrices: supMatrices, at: supAt },
    buildings: settled.buildings,
    trees: settled.trees,
    rocks: riverRocks(heightAt),
    fields,
    border,
    borderGlow,
  };
}
