import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
} from "three";
import { TriBuilder, box, merge, paint, type V3 } from "./geo";

type Tri = [V3, V3, V3];

export interface PlaneModel {
  group: Group;
  flames: Mesh;
  canopy: Mesh;
  /** [left, right] trailing-edge control surfaces; empty for models without them. */
  elevons: Mesh[];
}

const mirror = (t: Tri) => t.map(([x, y, z]) => [-x, y, z] as V3) as Tri;

function skin(top: Tri[], bottom: Tri[], topColor: (i: number) => number, bottomColor: number) {
  const b = new TriBuilder();
  top.forEach((t, i) => {
    b.tri(...t, topColor(i), [0, 1, 0]);
    b.tri(...mirror(t), topColor(i), [0, 1, 0]);
  });
  bottom.forEach((t) => {
    b.tri(...t, bottomColor, [0, -1, 0]);
    b.tri(...mirror(t), bottomColor, [0, -1, 0]);
  });
  return b.build();
}

/** Tailless lambda-wing stealth airframe shared by the fighter and its drones. */
function stealthSkin(palette: number[], belly: number, accent: number) {
  const N: V3 = [0, 0.05, -10.8];
  const C: V3 = [1.25, 0, -6];
  const R: V3 = [2.3, 0, -2.2];
  const T1: V3 = [8.4, -0.05, 3.2];
  const T2: V3 = [8.0, -0.05, 4.7];
  const K: V3 = [4.7, 0, 3.2];
  const A: V3 = [3.4, 0, 6.4];
  const E: V3 = [1.7, 0.1, 5.1];
  const Z: V3 = [0, 0.1, 6.2];
  const S1: V3 = [0, 0.95, -6.2];
  const S2: V3 = [0, 1.25, -1.5];
  const S3: V3 = [0, 0.85, 3.5];
  const H1: V3 = [1.6, 0.75, -1];
  const H2: V3 = [1.8, 0.6, 3.6];
  const W: V3 = [4.6, 0.25, 2];
  const B1: V3 = [0, -0.65, -5.5];
  const B2: V3 = [0, -0.85, -0.5];
  const B3: V3 = [0, -0.55, 4];
  const L1: V3 = [2, -0.55, 0.5];
  const L2: V3 = [1.9, -0.45, 4.2];
  const top: Tri[] = [
    [N, C, S1], [C, R, S1], [S1, R, H1], [S1, H1, S2], [R, T1, W], [R, W, H1], [T1, T2, W], [T2, K, W],
    [W, K, H2], [W, H2, H1], [H1, H2, S3], [H1, S3, S2], [K, A, H2], [H2, A, E], [H2, E, S3], [E, Z, S3],
  ];
  const bottom: Tri[] = [
    [N, C, B1], [C, R, B1], [B1, R, L1], [B1, L1, B2], [R, T1, L1], [T1, T2, L1], [T2, K, L1], [L1, K, L2],
    [L1, L2, B3], [L1, B3, B2], [K, A, L2], [L2, A, E], [L2, E, B3], [E, Z, B3],
  ];
  return skin(top, bottom, (i) => (i === 6 ? accent : palette[i % palette.length]), belly);
}

function interceptorSkin() {
  const N: V3 = [0, 0, -9.5];
  const C: V3 = [1, 0, -5];
  const X: V3 = [1.45, 0, -1.8];
  const T1: V3 = [6.9, 0, 3];
  const T2: V3 = [6.7, 0, 4.3];
  const R: V3 = [2.1, 0, 3.9];
  const A: V3 = [1.75, 0, 5.9];
  const Z: V3 = [0, 0, 5.4];
  const S1: V3 = [0, 0.9, -5.5];
  const S2: V3 = [0, 1.1, 0];
  const S3: V3 = [0, 0.8, 4];
  const H: V3 = [1.6, 0.5, 0.4];
  const B1: V3 = [0, -0.7, -4];
  const B2: V3 = [0, -0.8, 1];
  const B3: V3 = [0, -0.5, 4.5];
  const L: V3 = [1.5, -0.5, 1.6];
  const canard: Tri = [[1.1, 0.12, -4.6], [3.4, 0.05, -2.8], [1.3, 0.12, -2.9]];
  const top: Tri[] = [
    [N, C, S1], [C, X, S1], [S1, X, H], [S1, H, S2], [X, T1, H], [T1, T2, H], [T2, R, H], [H, R, S3], [H, S3, S2], [R, A, S3], [A, Z, S3], canard,
  ];
  const bottom: Tri[] = [
    [N, C, B1], [C, X, B1], [B1, X, L], [B1, L, B2], [X, T1, L], [T1, T2, L], [T2, R, L], [L, R, B3], [L, B3, B2], [R, A, B3], [A, Z, B3], canard,
  ];
  const body = skin(top, bottom, (i) => (i === 5 ? 0xa3362c : i % 2 ? 0x76808f : 0x858e9c), 0x5d6573);

  const fins = new TriBuilder();
  for (const s of [1, -1]) {
    const p1: V3 = [s * 1.55, 0.55, 2.2];
    const p2: V3 = [s * 1.65, 0.55, 5.2];
    const p3: V3 = [s * 2.75, 2.9, 5.3];
    const p4: V3 = [s * 2.6, 2.9, 4.3];
    for (const side of [1, -1]) {
      fins.tri(p1, p2, p3, 0x6c7584, [side, 0, 0]);
      fins.tri(p1, p3, p4, 0xa3362c, [side, 0, 0]);
    }
  }
  return merge([body, fins.build()]);
}

function ellipsoid(sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  const g = new SphereGeometry(1, 18, 12);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

/** Exhaust cones with their base at z = 0 so scaling z lengthens the flame. */
function flameGeometry(offsetX: number) {
  const parts: BufferGeometry[] = [];
  for (const x of [-offsetX, offsetX]) {
    for (const [radius, length, color] of [[0.42, 1, 0xff6a1e], [0.2, 0.6, 0x5a96ff]]) {
      const cone = new ConeGeometry(radius, length, 12, 1, true);
      cone.rotateX(Math.PI / 2);
      cone.translate(x, 0, length / 2);
      parts.push(paint(cone, color));
    }
  }
  return merge(parts);
}

const navLights = (x: number, y: number, z: number) =>
  merge([box(0.3, 0.2, 0.5, -x, y, z, 0xff2222), box(0.3, 0.2, 0.5, x, y, z, 0x22ff66)]);

export class AircraftFactory {
  private readonly geometries: BufferGeometry[] = [];
  private readonly body = new MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.42, envMapIntensity: 1.5 });
  private readonly glass = new MeshStandardMaterial({ color: 0xa8843a, metalness: 1, roughness: 0.1, envMapIntensity: 2 });
  private readonly darkGlass = new MeshStandardMaterial({ color: 0x0c1420, metalness: 0.9, roughness: 0.12, envMapIntensity: 1.6 });
  private readonly lines = new LineBasicMaterial({ color: 0x9fb2c8, transparent: true, opacity: 0.22 });
  private readonly lamp = new MeshBasicMaterial({ vertexColors: true });
  private readonly flame = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, blending: AdditiveBlending, depthWrite: false });

  private readonly fighter;
  private readonly drone;
  private readonly enemy;

  constructor() {
    this.lamp.color.setScalar(1.9);
    this.flame.color.setScalar(1.5);

    const fighterSkin = stealthSkin([0x58616e, 0x4f5864, 0x626c79], 0x424a55, 0x7d8794);
    const fighterEdges = new EdgesGeometry(fighterSkin, 4);
    const fighterBody = merge([
      fighterSkin,
      box(1.5, 0.55, 1.2, -1.5, 0.08, 5.1, 0x15181d),
      box(1.5, 0.55, 1.2, 1.5, 0.08, 5.1, 0x15181d),
      box(0.95, 0.22, 1.3, -1.25, 0.96, -2.3, 0x1b1f26),
      box(0.95, 0.22, 1.3, 1.25, 0.96, -2.3, 0x1b1f26),
    ]);
    const droneSkin = stealthSkin([0x76818f, 0x6b7684, 0x808b99], 0x59626e, 0x2f8ea6);
    const droneEdges = new EdgesGeometry(droneSkin, 4);
    const droneBody = merge([
      droneSkin,
      box(1.5, 0.55, 1.2, -1.5, 0.08, 5.1, 0x15181d),
      box(1.5, 0.55, 1.2, 1.5, 0.08, 5.1, 0x15181d),
    ]);
    const elevon = new BoxGeometry(3.4, 0.09, 0.95);
    elevon.translate(0, 0, 0.42);

    this.fighter = {
      body: fighterBody,
      edges: fighterEdges,
      canopy: ellipsoid(0.6, 0.55, 2.1, 0, 0.8, -5.3),
      flames: flameGeometry(1.5),
      lights: navLights(8.25, -0.02, 3.95),
      elevon: paint(elevon, 0x3c434d),
    };
    this.drone = {
      body: droneBody,
      edges: droneEdges,
      canopy: ellipsoid(0.55, 0.35, 1.2, 0, 0.9, -5.6),
    };
    const enemyBody = interceptorSkin();
    this.enemy = {
      body: enemyBody,
      edges: new EdgesGeometry(enemyBody, 12),
      canopy: ellipsoid(0.52, 0.45, 1.6, 0, 0.82, -4.7),
      flames: flameGeometry(0.9),
      lights: merge([box(0.3, 0.3, 0.3, -2.7, 3, 4.9, 0xff1a1a), box(0.3, 0.3, 0.3, 2.7, 3, 4.9, 0xff1a1a)]),
    };
    for (const set of [this.fighter, this.drone, this.enemy]) this.geometries.push(...Object.values(set));
  }

  private assemble(
    set: { body: BufferGeometry; edges: BufferGeometry; canopy: BufferGeometry },
    canopyMaterial: MeshStandardMaterial,
    flames: BufferGeometry,
    flameZ: number,
    lights: BufferGeometry,
  ): PlaneModel {
    const group = new Group();
    const flame = new Mesh(flames, this.flame);
    flame.position.z = flameZ;
    const canopy = new Mesh(set.canopy, canopyMaterial);
    group.add(new Mesh(set.body, this.body), new LineSegments(set.edges, this.lines), canopy, flame, new Mesh(lights, this.lamp));
    return { group, flames: flame, canopy, elevons: [] };
  }

  player(): PlaneModel {
    const model = this.assemble(this.fighter, this.glass, this.fighter.flames, 5.65, this.fighter.lights);
    for (const side of [-1, 1]) {
      const pivot = new Group();
      pivot.position.set(side * 6.35, -0.02, 3.95);
      pivot.rotation.y = -side * 0.426;
      const surface = new Mesh(this.fighter.elevon, this.body);
      pivot.add(surface);
      model.group.add(pivot);
      model.elevons.push(surface);
    }
    return model;
  }

  wingman(): PlaneModel {
    const model = this.assemble(this.drone, this.darkGlass, this.fighter.flames, 5.65, this.fighter.lights);
    model.group.scale.setScalar(0.74);
    return model;
  }

  interceptor(): PlaneModel {
    return this.assemble(this.enemy, this.darkGlass, this.enemy.flames, 5.6, this.enemy.lights);
  }

  /** Copy of the enemy airframe for aircraft parked on the carrier deck. */
  parkedGeometry() {
    return this.enemy.body.clone();
  }

  dispose() {
    this.geometries.forEach((g) => g.dispose());
    for (const m of [this.body, this.glass, this.darkGlass, this.lines, this.lamp, this.flame]) m.dispose();
  }
}
