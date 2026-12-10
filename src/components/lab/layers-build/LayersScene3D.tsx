'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { QualityCanvas } from '@/components/three/QualityCanvas';
import { LESSON_FIT_CANVAS_RESIZE } from '@/components/lesson/LessonViewportFit';
import { VEHICLES, VEHICLE_SCALE, clamp01, rng, smoothstep, type Tree } from './world';
import {
  UNIT_BOX,
  DUST_PER_VEHICLE,
  UNIT_CROWN,
  UNIT_ROCK,
  UNIT_PUFF,
  borderGlowMaterial,
  borderMaterial,
  dustMaterial,
  UNIT_GABLE,
  buildWorld,
  fieldsMaterial,
  roadMaterial,
  terrainMaterial,
  vehicleGeometry,
  wallMaterial,
  waterMaterial,
} from './layersMeshes';

/**
 * The code-built version of topic-02's "map as layers" frame video: one fixed oblique camera over
 * a generated desert valley, and each layer built on the ground in turn — roads drawn along their
 * routes, the village dropping into place, the border line drawn top to bottom, the vehicles
 * driving in. `step` 0..4 is the layer the accordion has reached; the scene tweens a continuous
 * stage value towards it (forwards builds, backwards takes apart), through every layer between.
 */

/** the video's backdrop: a flat light grey above the ridge */
const HAZE = '#dddddd';
const SKY = new THREE.Color('#e9eef4');
const GROUND = new THREE.Color('#a07e56');
type CamDef = { tx: number; ty: number; tz: number; elev: number; yaw: number; dist: number; fov: number };
const CAM: CamDef = { tx: 20, ty: 20, tz: -180, elev: 20, yaw: 6, dist: 1000, fov: 30 };
const TARGET = new THREE.Vector3(CAM.tx, CAM.ty, CAM.tz);
/** camera position: `elev` degrees below the horizon, `yaw` degrees round from due south */
function camPos(c: CamDef): [number, number, number] {
  const e = THREE.MathUtils.degToRad(c.elev);
  const y = THREE.MathUtils.degToRad(c.yaw);
  const h = c.dist * Math.cos(e);
  return [c.tx + h * Math.sin(y), c.ty + c.dist * Math.sin(e), c.tz + h * Math.cos(y)];
}
const CAMERA_POS = camPos(CAM);

const easeInOut = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const within = (p: number, [a, b]: [number, number]) => clamp01((p - a) / (b - a));

/** every jump takes the same time, however many layers it crosses (1→2 = 1→5 = 5→3),
 *  and a retarget mid-flight restarts the full jump from where the stage is now */
const JUMP_MS = 1800;

type SceneProps = {
  step: number;
  reduce: boolean;
  onAnimating: (on: boolean) => void;
  onReady?: () => void;
};

const World = memo(function World({ step, reduce, onAnimating, onReady }: SceneProps) {
  const invalidate = useThree((s) => s.invalidate);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;

  const world = useMemo(buildWorld, []);
  const reveal = useMemo(() => ({ value: 0 }), []);

  const mats = useMemo(() => {
    const srgb = (hex: string) => new THREE.Color(hex);
    return {
      terrain: terrainMaterial(),
      water: waterMaterial(),
      asphalt: roadMaterial('asphalt'),
      dirt: roadMaterial('dirt'),
      rail: roadMaterial('rail'),
      bridge: new THREE.MeshStandardMaterial({ color: srgb('#c4bdb1'), roughness: 0.85, side: THREE.DoubleSide }),
      pier: new THREE.MeshStandardMaterial({ color: srgb('#a9a296'), roughness: 0.9 }),
      pipe: new THREE.MeshStandardMaterial({ color: srgb('#9a958c'), roughness: 0.42, metalness: 0.3 }),
      wall: wallMaterial(),
      roof: new THREE.MeshStandardMaterial({ roughness: 0.8 }),
      tree: new THREE.MeshStandardMaterial({ roughness: 0.95 }),
      rock: new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }),
      fields: fieldsMaterial(reveal),
      border: borderMaterial(),
      borderGlow: borderGlowMaterial(),
      dust: dustMaterial(),
      own: new THREE.MeshStandardMaterial({ color: srgb('#5b80d0'), roughness: 0.46, metalness: 0.12 }),
      ownDark: new THREE.MeshStandardMaterial({ color: srgb('#2b3a5c'), roughness: 0.7 }),
      enemy: new THREE.MeshStandardMaterial({ color: srgb('#cc4a3e'), roughness: 0.46, metalness: 0.12 }),
      enemyDark: new THREE.MeshStandardMaterial({ color: srgb('#4f201b'), roughness: 0.7 }),
    };
  }, [reveal]);

  // ---- objects built once ------------------------------------------------------------------

  const roadMeshes = useMemo(
    () =>
      world.roads.map((r) => {
        const m = new THREE.Mesh(r.geometry, r.def.kind === 'rail' ? mats.rail : r.def.kind === 'dirt' ? mats.dirt : mats.asphalt);
        m.receiveShadow = true;
        m.renderOrder = 1;
        return m;
      }),
    [world, mats],
  );

  const bridge = useMemo(() => {
    const deck = new THREE.Mesh(world.bridge.geometry, mats.bridge);
    deck.castShadow = true;
    deck.receiveShadow = true;
    const piers = new THREE.InstancedMesh(world.bridge.piers.geometry, mats.pier, Math.max(1, world.bridge.piers.matrices.length));
    world.bridge.piers.matrices.forEach((m, i) => piers.setMatrixAt(i, m));
    piers.castShadow = true;
    piers.receiveShadow = true;
    return { deck, piers };
  }, [world, mats]);

  const pipe = useMemo(() => {
    const tube = new THREE.Mesh(world.pipe.geometry, mats.pipe);
    tube.castShadow = true;
    tube.receiveShadow = true;
    const sup = world.pipeSupports;
    const supports = new THREE.InstancedMesh(sup.geometry, mats.pipe, Math.max(1, sup.matrices.length));
    sup.matrices.forEach((m, i) => supports.setMatrixAt(i, m));
    supports.castShadow = true;
    return { tube, supports };
  }, [world, mats]);

  const village = useMemo(() => {
    const b = world.buildings;
    const flat = b.filter((x) => x.roof === 'flat');
    const pitched = b.filter((x) => x.roof === 'pitched');
    const walls = new THREE.InstancedMesh(UNIT_BOX, mats.wall, b.length);
    const flatRoofs = new THREE.InstancedMesh(UNIT_BOX, mats.roof, Math.max(1, flat.length));
    const gables = new THREE.InstancedMesh(UNIT_GABLE, mats.roof, Math.max(1, pitched.length));
    const c = new THREE.Color();
    b.forEach((x, i) => walls.setColorAt(i, c.setRGB(...x.wall, THREE.SRGBColorSpace)));
    flat.forEach((x, i) => flatRoofs.setColorAt(i, c.setRGB(...x.roofColor, THREE.SRGBColorSpace)));
    pitched.forEach((x, i) => gables.setColorAt(i, c.setRGB(...x.roofColor, THREE.SRGBColorSpace)));
    // rooftop solar water heaters (tank + panel) on the flat roofs, as in the region's villages
    const rnd = rng(31337);
    const bits: { b: number; lx: number; ly: number; lz: number; sx: number; sy: number; sz: number }[] = [];
    b.forEach((x, i) => {
      if (x.roof !== 'flat' || rnd() < 0.3) return;
      const lx = (rnd() - 0.5) * (x.w - 3.5);
      const lz = (rnd() - 0.5) * (x.d - 3.5);
      bits.push({ b: i, lx, ly: 0.55, lz, sx: 2.2, sy: 1.0, sz: 0.9 }); // tank
      bits.push({ b: i, lx, ly: 0.55, lz: lz + 1.3, sx: 2.2, sy: 0.35, sz: 1.6 }); // panel
    });
    const roofBits = new THREE.InstancedMesh(UNIT_BOX, mats.roof, Math.max(1, bits.length));
    bits.forEach((x, i) => roofBits.setColorAt(i, i % 2 ? c.setRGB(0.22, 0.26, 0.32, THREE.SRGBColorSpace) : c.setRGB(0.88, 0.87, 0.84, THREE.SRGBColorSpace)));
    // the village's yard trees fall in with the houses; the river's trees are part of the ground
    const yardTrees = world.trees.filter((t) => t.delay >= 0);
    const riverTrees = world.trees.filter((t) => t.delay < 0);
    const trees = new THREE.InstancedMesh(UNIT_CROWN, mats.tree, Math.max(1, yardTrees.length));
    const banks = new THREE.InstancedMesh(UNIT_CROWN, mats.tree, Math.max(1, riverTrees.length));
    const treeColor = (t: Tree) => c.setRGB(0.25 + 0.1 * t.tone, 0.31 + 0.08 * t.tone, 0.17 + 0.05 * t.tone, THREE.SRGBColorSpace);
    yardTrees.forEach((t, i) => trees.setColorAt(i, treeColor(t)));
    const o = new THREE.Object3D();
    riverTrees.forEach((t, i) => {
      banks.setColorAt(i, treeColor(t));
      o.position.set(t.x, t.y - 0.8, t.z);
      o.scale.set(t.r * 2, t.h, t.r * 2);
      o.updateMatrix();
      banks.setMatrixAt(i, o.matrix);
    });
    banks.castShadow = true;
    banks.receiveShadow = true;
    const rocks = new THREE.InstancedMesh(UNIT_ROCK, mats.rock, Math.max(1, world.rocks.length));
    world.rocks.forEach((r, i) => {
      rocks.setColorAt(i, c.setRGB(0.62 + 0.2 * r.tone, 0.6 + 0.19 * r.tone, 0.56 + 0.18 * r.tone, THREE.SRGBColorSpace));
      o.position.set(r.x, r.y - r.s * 0.15, r.z);
      o.rotation.set(0, r.rot, 0);
      o.scale.set(r.s * 1.3, r.s, r.s);
      o.updateMatrix();
      rocks.setMatrixAt(i, o.matrix);
    });
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    for (const m of [walls, flatRoofs, gables, roofBits, trees]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false; // instances move; the base geometry's bounds say nothing
    }
    return { walls, flatRoofs, gables, flat, pitched, roofBits, bits, trees, yardTrees, banks, rocks };
  }, [world, mats]);

  const fields = useMemo(() => {
    const m = new THREE.Mesh(world.fields, mats.fields);
    m.receiveShadow = true;
    m.renderOrder = 2;
    return m;
  }, [world, mats]);

  const border = useMemo(() => {
    const band = new THREE.Mesh(world.border.geometry, mats.border);
    band.castShadow = true;
    band.receiveShadow = true;
    const glow = new THREE.Mesh(world.borderGlow.geometry, mats.borderGlow);
    glow.renderOrder = 3;
    return { band, glow };
  }, [world, mats]);

  const dust = useMemo(() => {
    const n = VEHICLES.length * DUST_PER_VEHICLE;
    const m = new THREE.InstancedMesh(UNIT_PUFF, mats.dust, n);
    const alpha = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    alpha.setUsage(THREE.DynamicDrawUsage);
    m.geometry = UNIT_PUFF.clone();
    m.geometry.setAttribute('aAlpha', alpha);
    m.frustumCulled = false;
    m.renderOrder = 4;
    m.visible = false;
    // fixed per-puff scatter: sideways drift and how high it billows
    const rnd = rng(9090);
    const jitter = Float32Array.from({ length: n * 2 }, () => rnd() * 2 - 1);
    return { mesh: m, alpha, jitter };
  }, [mats]);

  const vehicles = useMemo(() => {
    const geo = {
      tank: vehicleGeometry('tank'),
      apc: vehicleGeometry('apc'),
      truck: vehicleGeometry('truck'),
    };
    const groups = VEHICLES.map((v) => {
      const g = new THREE.Group();
      const own = v.side === 'own';
      const body = new THREE.Mesh(geo[v.kind].body, own ? mats.own : mats.enemy);
      const dark = new THREE.Mesh(geo[v.kind].dark, own ? mats.ownDark : mats.enemyDark);
      for (const m of [body, dark]) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      g.add(body, dark);
      g.scale.setScalar(v.scale ?? VEHICLE_SCALE);
      g.visible = false;
      return g;
    });
    return { geo, groups };
  }, [mats]);

  // ---- the stage: every reveal from one number ---------------------------------------------

  const last = useRef<number[]>([]);
  const anim = useRef({ from: step, to: step, t0: 0, dur: 1, value: step, running: false });
  const scratch = useMemo(() => ({ o: new THREE.Object3D(), roofs: new THREE.Object3D() }), []);

  const apply = useMemo(() => {
    return (s: number) => {
      const p = [clamp01(s), clamp01(s - 1), clamp01(s - 2), clamp01(s - 3)];
      const prev = last.current;
      const changed = (k: number) => prev[k] !== p[k];

      // roads, railway, bridge, pipeline
      if (changed(0)) {
        world.roads.forEach((r, i) => {
          const q = easeInOut(within(p[0], r.def.window));
          const rows = Math.round(q * r.rows);
          r.geometry.setDrawRange(0, rows * r.perRow);
          roadMeshes[i].visible = rows > 0;
          if (r.def.id === 'main') {
            const br = world.bridge;
            const n = Math.min(br.rows, Math.max(0, rows - br.firstRow));
            br.geometry.setDrawRange(0, n * br.vertsPerRow);
            bridge.deck.visible = n > 0;
            const piers = br.piers.at.filter((at) => at <= rows).length;
            bridge.piers.count = piers;
            bridge.piers.visible = piers > 0;
          }
        });
        const qp = easeInOut(within(p[0], [0.4, 1]));
        const segs = Math.round(qp * world.pipe.segments);
        world.pipe.geometry.setDrawRange(0, segs * world.pipe.radial * 6);
        pipe.tube.visible = segs > 0;
        const sup = world.pipeSupports.at.filter((at) => at <= qp).length;
        pipe.supports.count = sup;
        pipe.supports.visible = sup > 0;
      }

      // settlements: each building falls into place, fields fade in
      if (changed(1)) {
        reveal.value = p[1];
        fields.visible = p[1] > 0;
        const { o } = scratch;
        let fi = 0;
        let pi = 0;
        world.buildings.forEach((b, i) => {
          const q = clamp01((p[1] - b.delay) / 0.32);
          const e = easeOut(q);
          const drop = (1 - e) * 110;
          const shown = q > 0 ? 1 : 0;
          const wallH = b.h + 1.2;
          o.position.set(b.x, b.base + drop, b.z);
          o.rotation.set(0, b.rot, 0);
          o.scale.set(b.w * shown, wallH * shown, b.d * shown);
          o.updateMatrix();
          village.walls.setMatrixAt(i, o.matrix);
          if (b.roof === 'flat') {
            o.position.y = b.base + drop + wallH;
            o.scale.set((b.w + 0.5) * shown, 0.55 * shown, (b.d + 0.5) * shown);
            o.updateMatrix();
            village.flatRoofs.setMatrixAt(fi++, o.matrix);
          } else {
            o.position.y = b.base + drop + wallH;
            o.scale.set((b.w + 0.8) * shown, b.d * 0.42 * shown, (b.d + 0.8) * shown);
            o.updateMatrix();
            village.gables.setMatrixAt(pi++, o.matrix);
          }
        });
        village.bits.forEach((bit, i) => {
          const b = world.buildings[bit.b];
          const q = clamp01((p[1] - b.delay) / 0.32);
          const shown = q > 0 ? 1 : 0;
          const drop = (1 - easeOut(q)) * 110;
          const cr = Math.cos(b.rot);
          const sr = Math.sin(b.rot);
          o.position.set(b.x + bit.lx * cr + bit.lz * sr, b.base + drop + b.h + 1.2 + bit.ly, b.z - bit.lx * sr + bit.lz * cr);
          o.rotation.set(0, b.rot, 0);
          o.scale.set(bit.sx * shown, bit.sy * shown, bit.sz * shown);
          o.updateMatrix();
          village.roofBits.setMatrixAt(i, o.matrix);
        });
        village.yardTrees.forEach((t, i) => {
          // trees grow up out of the ground (a small overshoot), they do not fall
          const q = clamp01((p[1] - t.delay) / 0.28);
          const g = q <= 0 ? 0 : 1 + 0.12 * Math.sin(Math.PI * q) * (1 - q) - (1 - easeOut(q));
          o.position.set(t.x, t.y - 0.8, t.z);
          o.rotation.set(0, 0, 0);
          o.scale.set(t.r * 2 * g, t.h * g, t.r * 2 * g);
          o.updateMatrix();
          village.trees.setMatrixAt(i, o.matrix);
        });
        village.walls.instanceMatrix.needsUpdate = true;
        village.flatRoofs.instanceMatrix.needsUpdate = true;
        village.gables.instanceMatrix.needsUpdate = true;
        village.roofBits.instanceMatrix.needsUpdate = true;
        village.trees.instanceMatrix.needsUpdate = true;
        const any = p[1] > 0;
        village.roofBits.visible = any && village.bits.length > 0;
        village.trees.visible = any && village.yardTrees.length > 0;
        village.walls.visible = any;
        village.flatRoofs.visible = any && village.flat.length > 0;
        village.gables.visible = any && village.pitched.length > 0;
      }

      // the border, drawn from the back of the frame to the front
      if (changed(2)) {
        const q = easeInOut(p[2]);
        const rows = Math.round(q * world.border.rows);
        world.border.geometry.setDrawRange(0, rows * world.border.perRow);
        world.borderGlow.geometry.setDrawRange(0, rows * world.borderGlow.perRow);
        border.band.visible = rows > 0;
        border.glow.visible = rows > 0;
      }

      // the vehicles drive in from the edges, raising dust while they move
      if (changed(3)) {
        const { o } = scratch;
        let dusty = false;
        VEHICLES.forEach((v, i) => {
          const g = vehicles.groups[i];
          const t = within(p[3], v.window);
          const q = easeOut(t);
          g.visible = q > 0;
          if (g.visible) {
            // quadratic Bézier from → via → to, heading along its tangent
            const u = 1 - q;
            const x = u * u * v.from[0] + 2 * u * q * v.via[0] + q * q * v.to[0];
            const z = u * u * v.from[1] + 2 * u * q * v.via[1] + q * q * v.to[1];
            const dx = 2 * u * (v.via[0] - v.from[0]) + 2 * q * (v.to[0] - v.via[0]);
            const dz = 2 * u * (v.via[1] - v.from[1]) + 2 * q * (v.to[1] - v.via[1]);
            g.position.set(x, world.heightAt(x, z) - 0.2, z);
            g.rotation.set(0, Math.atan2(-dz, dx), 0);
          }
          // the dust trail: puffs spread along the route behind the vehicle, the trail longer the
          // faster it drives, growing and thinning with age, and settling as it comes to a stop
          const speedNow = Math.min(1, 3 * (1 - t) * (1 - t));
          const settle = g.visible ? 1 - smoothstep(0.7, 1, t) : 0;
          const routeLen = Math.hypot(v.via[0] - v.from[0], v.via[1] - v.from[1]) + Math.hypot(v.to[0] - v.via[0], v.to[1] - v.via[1]);
          const spacing = (7 + 15 * speedNow) / routeLen;
          for (let j = 0; j < DUST_PER_VEHICLE; j++) {
            const k = i * DUST_PER_VEHICLE + j;
            // the first puff starts at the vehicle's tail (half its length behind the centre)
            const qe = q - (3.6 * (v.scale ?? VEHICLE_SCALE)) / routeLen - j * spacing;
            const age = j / DUST_PER_VEHICLE;
            const a = qe > 0 ? 0.95 * (1 - age) ** 1.05 * (0.4 + 0.6 * speedNow) * settle : 0;
            dust.alpha.setX(k, a);
            if (a <= 0.002) {
              o.scale.set(0, 0, 0);
            } else {
              dusty = true;
              const u = 1 - qe;
              const size = (38 + 130 * age) * (0.85 + 0.3 * Math.abs(dust.jitter[k * 2]));
              const x = u * u * v.from[0] + 2 * u * qe * v.via[0] + qe * qe * v.to[0];
              const z = u * u * v.from[1] + 2 * u * qe * v.via[1] + qe * qe * v.to[1] + dust.jitter[k * 2] * 10 * age;
              o.position.set(x, world.heightAt(x, z) + size * 0.3 + 18 * age * (0.6 + 0.4 * dust.jitter[k * 2 + 1]), z);
              o.quaternion.copy(camera.quaternion);
              o.scale.set(size, size * 0.7, 1);
            }
            o.updateMatrix();
            dust.mesh.setMatrixAt(k, o.matrix);
          }
        });
        dust.alpha.needsUpdate = true;
        dust.mesh.instanceMatrix.needsUpdate = true;
        dust.mesh.visible = dusty;
      }
      last.current = p;
    };
  }, [world, roadMeshes, bridge, pipe, village, fields, border, vehicles, dust, camera, reveal, scratch]);

  // ---- scene setup, first frame ------------------------------------------------------------

  useLayoutEffect(() => {
    camera.lookAt(TARGET);
    camera.updateProjectionMatrix();
    scene.background = new THREE.Color(HAZE);
    scene.fog = new THREE.Fog(new THREE.Color(HAZE), 1700, 4200);
    last.current = [];
    apply(anim.current.value);
    invalidate();
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => onReady?.());
    });
    return () => {
      cancelAnimationFrame(raf);
      scene.fog = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  useEffect(
    () => () => {
      // dispose what this scene created (geometries / materials); never shared caches
      world.terrain.dispose();
      world.water.dispose();
      world.roads.forEach((r) => r.geometry.dispose());
      world.bridge.geometry.dispose();
      world.bridge.piers.geometry.dispose();
      world.pipe.geometry.dispose();
      world.pipeSupports.geometry.dispose();
      world.fields.dispose();
      world.border.geometry.dispose();
      world.borderGlow.geometry.dispose();
      dust.mesh.geometry.dispose();
      dust.mesh.dispose();
      Object.values(vehicles.geo).forEach((g) => {
        g.body.dispose();
        g.dark.dispose();
      });
      Object.values(mats).forEach((m) => m.dispose());
      bridge.piers.dispose();
      pipe.supports.dispose();
      village.walls.dispose();
      village.flatRoofs.dispose();
      village.gables.dispose();
      village.roofBits.dispose();
      village.trees.dispose();
      village.banks.dispose();
      village.rocks.dispose();
    },
    [world, mats, vehicles, bridge, pipe, village, dust],
  );

  // ---- the tween ---------------------------------------------------------------------------

  useEffect(() => {
    const a = anim.current;
    if (a.to === step && (a.running || a.value === step)) return;
    if (reduce) {
      a.value = a.from = a.to = step;
      a.running = false;
      apply(step);
      onAnimating(false);
      invalidate();
      return;
    }
    a.from = a.value;
    a.to = step;
    a.t0 = performance.now();
    a.dur = JUMP_MS;
    a.running = true;
    onAnimating(true);
    invalidate();
  }, [step, reduce, apply, onAnimating, invalidate]);

  // QA (dev only): freeze the stage at any value, e.g. __labLayersStage(3.4) — mid-drive, dust up
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const w = window as unknown as {
      __labLayersStage?: (s: number) => void;
      __labLayersAnim?: () => { value: number; running: boolean; dur: number };
    };
    w.__labLayersAnim = () => ({ value: anim.current.value, running: anim.current.running, dur: anim.current.dur });
    // camera tuning: __labLayersCam({ elev: 26, yaw: -10 })
    (w as unknown as { __labLayersCam?: (c: Partial<CamDef>) => void }).__labLayersCam = (c) => {
      const d = { ...CAM, ...c };
      camera.position.set(...camPos(d));
      camera.fov = d.fov;
      camera.lookAt(d.tx, d.ty, d.tz);
      camera.updateProjectionMatrix();
      invalidate();
    };
    w.__labLayersStage = (s: number) => {
      anim.current.running = false;
      anim.current.value = anim.current.from = anim.current.to = s;
      apply(s);
      invalidate();
    };
    return () => {
      delete w.__labLayersStage;
      delete w.__labLayersAnim;
    };
  }, [apply, invalidate, camera]);

  useFrame(() => {
    const a = anim.current;
    if (!a.running) return;
    const t = clamp01((performance.now() - a.t0) / a.dur);
    a.value = a.from + (a.to - a.from) * easeInOut(t);
    apply(a.value);
    if (t >= 1) {
      a.value = a.to;
      a.running = false;
      onAnimating(false);
    }
  });

  // ---- lights ------------------------------------------------------------------------------

  const sun = useMemo(() => {
    const l = new THREE.DirectionalLight(new THREE.Color('#fff5e6'), 3.7);
    // high in the back right: shadows fall forwards and to the left, as in the video
    l.position.set(TARGET.x + 700, 560, TARGET.z - 420);
    l.target.position.copy(TARGET);
    l.castShadow = true;
    l.shadow.mapSize.set(4096, 4096);
    const c = l.shadow.camera;
    c.left = -860;
    c.right = 860;
    c.top = 860;
    c.bottom = -860;
    c.near = 100;
    c.far = 2600;
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.7;
    return l;
  }, []);
  useEffect(() => () => sun.dispose(), [sun]);

  return (
    <>
      <hemisphereLight args={[SKY, GROUND, 0.7]} />
      <primitive object={sun} />
      <primitive object={sun.target} />

      <mesh geometry={world.terrain} material={mats.terrain} receiveShadow castShadow />
      <mesh geometry={world.water} material={mats.water} receiveShadow />

      {roadMeshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      <primitive object={bridge.deck} />
      <primitive object={bridge.piers} />
      <primitive object={pipe.tube} />
      <primitive object={pipe.supports} />

      <primitive object={fields} />
      <primitive object={village.walls} />
      <primitive object={village.flatRoofs} />
      <primitive object={village.gables} />
      <primitive object={village.roofBits} />
      <primitive object={village.trees} />
      <primitive object={village.banks} />
      <primitive object={village.rocks} />

      <primitive object={border.glow} />
      <primitive object={border.band} />

      {vehicles.groups.map((g, i) => (
        <primitive key={i} object={g} />
      ))}
      <primitive object={dust.mesh} />
    </>
  );
});

export default function LayersScene3D({ step, reduce, onReady }: Omit<SceneProps, 'onAnimating'>) {
  const [animating, setAnimating] = useState(false);
  return (
    <QualityCanvas
      name="layers-build"
      profile="interactive"
      animating={animating}
      aria-hidden
      shadows="percentage"
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ fov: CAM.fov, near: 20, far: 6000, position: CAMERA_POS }}
      resize={LESSON_FIT_CANVAS_RESIZE}
      style={{ position: 'absolute', inset: 0 }}
    >
      <World step={step} reduce={reduce} onAnimating={setAnimating} onReady={onReady} />
    </QualityCanvas>
  );
}
