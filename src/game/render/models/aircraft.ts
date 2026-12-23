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

/** MQ-28 Ghost Bat / Loyal Wingman procedural airframe: orange nose, cheek intakes, straight-taper wings, twin V-tails, single exhaust. */
function loyalWingmanBody() {
  const ORANGE = 0xeb5223;
  const ORANGE_DARK = 0xc93f17;
  const GREY_TOP = 0x5c6673;
  const GREY_MID = 0x4c5562;
  const GREY_LOW = 0x3b434f;
  const DARK = 0x10141a;
  const HATCH = 0x2a313b;
  const WHITE = 0xe2e8f0;

  const b = new TriBuilder();
  const quadSym = (a: V3, c: V3, d: V3, e: V3, color: number, out: V3) => {
    b.quad(a, c, d, e, color, out);
    b.quad(
      [-a[0], a[1], a[2]],
      [-c[0], c[1], c[2]],
      [-d[0], d[1], d[2]],
      [-e[0], e[1], e[2]],
      color,
      [-out[0], out[1], out[2]],
    );
  };
  const triSym = (a: V3, c: V3, d: V3, color: number, out: V3) => {
    b.tri(a, c, d, color, out);
    b.tri([-a[0], a[1], a[2]], [-c[0], c[1], c[2]], [-d[0], d[1], d[2]], color, [-out[0], out[1], out[2]]);
  };

  // Fuselage cross-section stations [spineY, shldrX, shldrY, chineX, chineY, bellyX, bellyY, keelY, z]
  type Station = { s: V3; u: V3; c: V3; l: V3; k: V3 };
  const st = (sY: number, uX: number, uY: number, cX: number, cY: number, lX: number, lY: number, kY: number, z: number): Station => ({
    s: [0, sY, z],
    u: [uX, uY, z],
    c: [cX, cY, z],
    l: [lX, lY, z],
    k: [0, kY, z],
  });

  const N: V3 = [0, -0.06, -8.8];
  const s1 = st(0.74, 0.76, 0.52, 1.24, -0.04, 0.70, -0.52, -0.60, -6.05); // orange nose seam
  const s2 = st(1.06, 1.24, 0.78, 1.80, 0.08, 1.18, -0.64, -0.76, -4.15); // intake shoulder
  const s3 = st(1.12, 1.60, 0.76, 2.24, 0.14, 1.52, -0.66, -0.78, -1.25); // wing root widest
  const s4 = st(0.94, 1.34, 0.60, 1.88, 0.16, 1.22, -0.52, -0.60, 2.25); // aft body / tail root
  const s5 = st(0.70, 0.82, 0.44, 1.20, 0.14, 0.76, -0.34, -0.40, 5.45); // aft shoulder taper
  const s6 = st(0.56, 0.58, 0.36, 0.76, 0.14, 0.52, -0.18, -0.24, 6.45); // single exhaust shroud

  // Pointed high-visibility orange nose cone
  triSym(N, s1.s, s1.u, ORANGE, [0.4, 0.85, -0.3]);
  triSym(N, s1.u, s1.c, ORANGE, [0.9, 0.35, -0.3]);
  triSym(N, s1.c, s1.l, ORANGE_DARK, [0.85, -0.45, -0.3]);
  triSym(N, s1.l, s1.k, ORANGE_DARK, [0.3, -0.92, -0.25]);

  // Chined blended grey fuselage rings
  const ring = (a: Station, d: Station, topCol: number, sideCol: number, lowCol: number) => {
    quadSym(a.s, a.u, d.u, d.s, topCol, [0.3, 0.95, 0]);
    quadSym(a.u, a.c, d.c, d.u, sideCol, [0.85, 0.5, 0]);
    quadSym(a.c, a.l, d.l, d.c, lowCol, [0.82, -0.55, 0]);
    quadSym(a.l, a.k, d.k, d.l, lowCol, [0.3, -0.95, 0]);
  };
  ring(s1, s2, GREY_TOP, GREY_MID, GREY_LOW);
  ring(s2, s3, GREY_TOP, GREY_MID, GREY_LOW);
  ring(s3, s4, GREY_TOP, GREY_MID, GREY_LOW);
  ring(s4, s5, GREY_TOP, GREY_MID, GREY_LOW);
  ring(s5, s6, GREY_MID, GREY_MID, GREY_LOW);

  // Dark recessed single engine nozzle cap
  const exCenter: V3 = [0, 0.16, 6.22];
  triSym(s6.s, s6.u, exCenter, DARK, [0, 0, 1]);
  triSym(s6.u, s6.c, exCenter, DARK, [0, 0, 1]);
  triSym(s6.c, s6.l, exCenter, DARK, [0, 0, 1]);
  triSym(s6.l, s6.k, exCenter, DARK, [0, 0, 1]);

  // Angled cheek air intakes with iconic orange lip cowls and recessed dark ducts
  for (const side of [-1, 1]) {
    const lipOutTop: V3 = [side * 1.48, 0.58, -5.25];
    const lipOutBot: V3 = [side * 1.56, -0.44, -4.90];
    const lipInTop: V3 = [side * 1.04, 0.54, -5.45];
    const lipInBot: V3 = [side * 1.06, -0.40, -5.18];
    const backTop: V3 = [side * 1.62, 0.62, -4.05];
    const backBot: V3 = [side * 1.66, -0.46, -3.95];
    const ductTop: V3 = [side * 1.18, 0.48, -4.18];
    const ductBot: V3 = [side * 1.18, -0.36, -4.10];

    // Orange outer cowl flank & top/bottom lip
    b.quad(lipOutTop, backTop, backBot, lipOutBot, ORANGE, [side, 0.1, -0.15]);
    b.quad(lipInTop, lipOutTop, backTop, ductTop, ORANGE, [0, 1, -0.1]);
    b.quad(lipInBot, ductBot, backBot, lipOutBot, ORANGE_DARK, [0, -1, -0.1]);
    // Thin bright orange forward lip strip (clearly visible from front)
    const fLipTop: V3 = [side * 1.38, 0.57, -5.32];
    const fLipBot: V3 = [side * 1.44, -0.43, -4.98];
    b.quad(lipOutTop, fLipTop, fLipBot, lipOutBot, ORANGE, [side * 0.4, 0, -0.9]);
    // Dark recessed intake mouth facing forward
    b.quad(lipInTop, fLipTop, fLipBot, lipInBot, DARK, [side * 0.18, 0, -0.98]);
    b.quad(ductTop, backTop, backBot, ductBot, DARK, [0, 0, -1]);
  }

  // Helper to build a solid thick trapezoid airfoil slab with optional orange leading-edge/tip bands
  const slab = (le0: V3, te0: V3, le1: V3, te1: V3, h0: number, h1: number, topCol: number, botCol: number, edgeCol: number, leBand = 0.18, tipBand = 0.08) => {
    const up = (p: V3, h: number): V3 => [p[0], p[1] + h, p[2]];
    const dn = (p: V3, h: number): V3 => [p[0], p[1] - h, p[2]];
    const lerpV = (a: V3, c: V3, t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];

    const lm0 = lerpV(le0, te0, leBand);
    const lm1 = lerpV(le1, te1, leBand);
    const tLe0 = lerpV(le0, le1, 1 - tipBand);
    const tLm0 = lerpV(lm0, lm1, 1 - tipBand);
    const tTe0 = lerpV(te0, te1, 1 - tipBand);

    for (const s of [1, -1]) {
      const m = (v: V3): V3 => [s * v[0], v[1], v[2]];
      // Upper face: orange leading edge + grey main chord + orange wingtip
      b.quad(m(up(le0, h0 * 0.7)), m(up(lm0, h0)), m(up(tLm0, h1)), m(up(tLe0, h1 * 0.7)), edgeCol, [0, 1, 0]);
      b.quad(m(up(lm0, h0)), m(up(te0, h0 * 0.35)), m(up(tTe0, h1 * 0.35)), m(up(tLm0, h1)), topCol, [0, 1, 0]);
      b.quad(m(up(tLe0, h1 * 0.7)), m(up(tTe0, h1 * 0.35)), m(up(te1, h1 * 0.35)), m(up(le1, h1 * 0.7)), edgeCol, [0, 1, 0]);
      // Lower face: matching orange leading edge + dark grey underside + orange tip
      b.quad(m(dn(le0, h0 * 0.7)), m(dn(tLe0, h1 * 0.7)), m(dn(tLm0, h1)), m(dn(lm0, h0)), edgeCol, [0, -1, 0]);
      b.quad(m(dn(lm0, h0)), m(dn(tLm0, h1)), m(dn(tTe0, h1 * 0.35)), m(dn(te0, h0 * 0.35)), botCol, [0, -1, 0]);
      b.quad(m(dn(tLe0, h1 * 0.7)), m(dn(le1, h1 * 0.7)), m(dn(te1, h1 * 0.35)), m(dn(tTe0, h1 * 0.35)), edgeCol, [0, -1, 0]);
      // Outer wingtip & leading/trailing caps
      b.quad(m(up(le1, h1 * 0.7)), m(dn(le1, h1 * 0.7)), m(dn(te1, h1 * 0.35)), m(up(te1, h1 * 0.35)), edgeCol, [s, 0, 0]);
      b.quad(m(up(le0, h0 * 0.7)), m(up(le1, h1 * 0.7)), m(dn(le1, h1 * 0.7)), m(dn(le0, h0 * 0.7)), edgeCol, [0, 0, -1]);
      b.quad(m(up(te0, h0 * 0.35)), m(dn(te0, h0 * 0.35)), m(dn(te1, h1 * 0.35)), m(up(te1, h1 * 0.35)), botCol, [0, 0, 1]);
    }
  };

  // High-aspect-ratio trapezoidal mid-wings (MQ-28 signature planform)
  slab([1.72, 0.22, -0.95], [1.56, 0.20, 2.15], [6.20, 0.32, 0.65], [6.10, 0.32, 1.98], 0.14, 0.08, GREY_MID, GREY_LOW, ORANGE, 0.16, 0.06);

  // Twin outward-canted V-tail stabilizers with orange leading edges & top tips
  for (const s of [1, -1]) {
    const rLE: V3 = [s * 0.88, 0.44, 2.95];
    const rTE: V3 = [s * 0.78, 0.38, 5.95];
    const tLE: V3 = [s * 3.12, 2.74, 5.05];
    const tTE: V3 = [s * 3.04, 2.70, 6.26];
    const off: V3 = [s * -0.06, 0.05, 0]; // outward normal thickness (~38° cant)
    const add = (p: V3, d: V3, k: number): V3 => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
    const lerpV = (a: V3, c: V3, t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];

    const rMid = lerpV(rLE, rTE, 0.16);
    const tMid = lerpV(tLE, tTE, 0.16);
    const topLE = lerpV(rLE, tLE, 0.88);
    const topMid = lerpV(rMid, tMid, 0.88);
    const topTE = lerpV(rTE, tTE, 0.88);

    // Inner-facing surface (faces up-inward) & outer-facing surface (faces down-outward)
    for (const dir of [1, -1]) {
      const n: V3 = [s * -dir * 0.72, dir * 0.68, 0];
      b.quad(add(rLE, off, dir), add(rMid, off, dir), add(topMid, off, dir), add(topLE, off, dir), ORANGE, n);
      b.quad(add(rMid, off, dir), add(rTE, off, dir), add(topTE, off, dir), add(topMid, off, dir), GREY_MID, n);
      b.quad(add(topLE, off, dir), add(topTE, off, dir), add(tTE, off, dir), add(tLE, off, dir), ORANGE, n);
    }
    // Leading edge, tip cap, and trailing edge caps
    b.quad(add(rLE, off, 1), add(tLE, off, 1), add(tLE, off, -1), add(rLE, off, -1), ORANGE, [0, 0, -1]);
    b.quad(add(tLE, off, 1), add(tTE, off, 1), add(tTE, off, -1), add(tLE, off, -1), ORANGE, [s * 0.6, 0.8, 0]);
    b.quad(add(rTE, off, 1), add(rTE, off, -1), add(tTE, off, -1), add(tTE, off, 1), GREY_LOW, [0, 0, 1]);
  }

  // Secondary photo-authentic silhouette details (dorsal hatch, aft blade antenna, ventral fairings, nose pitot probe)
  const parts: BufferGeometry[] = [
    b.build(),
    // Flat rectangular dorsal sensor/SATCOM hatch on upper fuselage (photo 2)
    box(0.46, 0.06, 1.55, 0, 1.07, -3.55, DARK),
    box(0.32, 0.075, 1.38, 0, 1.075, -3.55, HATCH),
    // Subtle small nose sensor blade & aft white blade antenna (photos 1, 2, 4)
    box(0.05, 0.24, 0.28, 0, 0.88, -5.85, DARK),
    box(0.06, 0.42, 0.44, 0, 1.08, 2.35, WHITE),
    // Aft ventral keel fairings / retracted gear bay blisters (photos 1, 3, 4)
    box(0.42, 0.36, 1.85, -0.78, -0.62, 1.35, GREY_LOW),
    box(0.42, 0.36, 1.85, 0.78, -0.62, 1.35, GREY_LOW),
    // Flight-test nose air-data pitot boom (photos 3 & 4)
    box(0.08, 0.08, 1.55, 0, -0.06, -9.55, GREY_MID),
    box(0.11, 0.11, 0.22, 0, -0.06, -10.22, ORANGE),
  ];

  return merge(parts);
}

/** Exhaust cones with their base at z = 0 so scaling z lengthens the flame. */
function flameGeometry(offsetX: number) {
  const parts: BufferGeometry[] = [];
  const xs = offsetX === 0 ? [0] : [-offsetX, offsetX];
  const outerR = offsetX === 0 ? 0.48 : 0.42;
  const innerR = offsetX === 0 ? 0.24 : 0.2;
  for (const x of xs) {
    for (const [radius, length, color] of [[outerR, 1, 0xff6a1e], [innerR, 0.62, 0x5a96ff]]) {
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
  private readonly droneBody = new MeshStandardMaterial({ vertexColors: true, metalness: 0.28, roughness: 0.62, envMapIntensity: 1.05 });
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
    const droneBody = loyalWingmanBody();
    const droneEdges = new EdgesGeometry(droneBody, 22);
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
      canopy: new BufferGeometry(),
      flames: flameGeometry(0),
      lights: merge([
        box(0.26, 0.16, 0.42, -6.14, 0.32, 1.32, 0xff2222),
        box(0.26, 0.16, 0.42, 6.14, 0.32, 1.32, 0x22ff66),
        box(0.16, 0.14, 0.24, 0, 1.32, 2.35, 0xf8fafc),
      ]),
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
    const group = new Group();
    const flame = new Mesh(this.drone.flames, this.flame);
    flame.position.set(0, 0.16, 6.28);
    const canopy = new Mesh(this.drone.canopy, this.darkGlass);
    canopy.visible = false;
    group.add(
      new Mesh(this.drone.body, this.droneBody),
      new LineSegments(this.drone.edges, this.lines),
      canopy,
      flame,
      new Mesh(this.drone.lights, this.lamp),
    );
    group.scale.setScalar(0.88);
    return { group, flames: flame, canopy, elevons: [] };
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
    for (const m of [this.body, this.droneBody, this.glass, this.darkGlass, this.lines, this.lamp, this.flame]) m.dispose();
  }
}
