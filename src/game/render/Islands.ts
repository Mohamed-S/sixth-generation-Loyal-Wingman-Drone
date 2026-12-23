import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, type Scene } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp01, smoothstep } from "../core/math";

interface IslandDef {
  x: number;
  z: number;
  r: number;
  h: number;
  seed: number;
}

export const ISLANDS: IslandDef[] = [
  { x: -6800, z: -2400, r: 950, h: 280, seed: 3 },
  { x: -7700, z: -900, r: 430, h: 130, seed: 9 },
  { x: 7600, z: -5200, r: 1350, h: 360, seed: 5 },
  { x: 6100, z: 3900, r: 640, h: 180, seed: 11 },
  { x: -4900, z: 7400, r: 820, h: 220, seed: 17 },
  { x: 1400, z: -9600, r: 1150, h: 290, seed: 23 },
  { x: -2600, z: -8800, r: 380, h: 110, seed: 29 },
];

function hash(x: number, y: number, seed: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function noise(x: number, y: number, seed: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed) + (hash(x0 + 1, y0, seed) - hash(x0, y0, seed)) * sx;
  const b = hash(x0, y0 + 1, seed) + (hash(x0 + 1, y0 + 1, seed) - hash(x0, y0 + 1, seed)) * sx;
  return a + (b - a) * sy;
}

const fbm = (x: number, y: number, seed: number) =>
  noise(x, y, seed) * 0.55 + noise(x * 2.1, y * 2.1, seed + 1) * 0.3 + noise(x * 4.7, y * 4.7, seed + 2) * 0.15;

function heightOn(i: IslandDef, x: number, z: number) {
  const dx = x - i.x;
  const dz = z - i.z;
  const angle = Math.atan2(dz, dx);
  const coast = i.r * (0.75 + 0.45 * noise(Math.cos(angle) * 1.8 + 7, Math.sin(angle) * 1.8 + 7, i.seed));
  const t = Math.hypot(dx, dz) / coast;
  if (t >= 1) return -8;
  const n = fbm(x * 0.0065, z * 0.0065, i.seed);
  return Math.pow(1 - t * t, 1.35) * i.h * (0.25 + 1.3 * n) + 3 - t * t * 8;
}

/** Terrain height at a world position, used for collisions. Negative over open sea. */
export function terrainHeight(x: number, z: number) {
  let h = -20;
  for (const i of ISLANDS) {
    if (Math.abs(x - i.x) < i.r * 1.25 && Math.abs(z - i.z) < i.r * 1.25) h = Math.max(h, heightOn(i, x, z));
  }
  return h;
}

function islandGeometry(def: IslandDef) {
  const segments = 72;
  const rings = 24;
  const verts: number[] = [];
  const point = (ring: number, seg: number) => {
    const a = ((seg % segments) / segments) * Math.PI * 2;
    const radius = (ring / rings) * def.r * 1.2;
    const x = def.x + Math.cos(a) * radius;
    const z = def.z + Math.sin(a) * radius;
    return [x, heightOn(def, x, z), z];
  };
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = point(r, s);
      const b = point(r, s + 1);
      const c = point(r + 1, s);
      const d = point(r + 1, s + 1);
      for (const tri of [[a, b, c], [b, d, c]]) {
        if (tri.every((p) => p[1] <= -7.9)) continue;
        verts.push(...tri[0], ...tri[1], ...tri[2]);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(verts), 3));
  geometry.computeVertexNormals();

  const normals = geometry.getAttribute("normal");
  const colors = new Float32Array(verts.length);
  const sand = new Color(0xbfae84);
  const forest = new Color(0x26452a);
  const scrub = new Color(0x4d5f34);
  const rock = new Color(0x6e655a);
  const c = new Color();
  for (let v = 0; v < verts.length / 3; v += 3) {
    const x = (verts[v * 3] + verts[v * 3 + 3] + verts[v * 3 + 6]) / 3;
    const y = (verts[v * 3 + 1] + verts[v * 3 + 4] + verts[v * 3 + 7]) / 3;
    const z = (verts[v * 3 + 2] + verts[v * 3 + 5] + verts[v * 3 + 8]) / 3;
    const steep = 1 - normals.getY(v);
    c.copy(forest).lerp(scrub, noise(x * 0.02, z * 0.02, def.seed + 5));
    c.lerp(rock, clamp01(smoothstep(0.28, 0.5, steep) + smoothstep(def.h * 0.55, def.h * 0.85, y)));
    if (y < 7) c.copy(sand);
    c.multiplyScalar(0.85 + hash(x, z, 1) * 0.3);
    for (let k = 0; k < 3; k++) c.toArray(colors, (v + k) * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

export function createIslands(scene: Scene) {
  const parts = ISLANDS.map(islandGeometry);
  const geometry = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.3 });
  const mesh = new Mesh(geometry, material);
  scene.add(mesh);
  return {
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
