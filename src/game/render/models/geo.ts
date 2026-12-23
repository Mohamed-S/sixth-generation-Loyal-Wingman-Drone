import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, SphereGeometry } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type V3 = [number, number, number];

/** Normalise a geometry to position/normal/color so it can be merged into one draw call. */
export function paint(geometry: BufferGeometry, color: number) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute("uv");
  g.clearGroups();
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  const c = new Color(color);
  const count = g.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
  g.setAttribute("color", new BufferAttribute(colors, 3));
  return g;
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, rotY = 0) {
  const g = new BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return paint(g, color);
}

export function cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, color: number, segments = 10) {
  const g = new CylinderGeometry(rTop, rBottom, h, segments);
  g.translate(x, y, z);
  return paint(g, color);
}

export function dome(r: number, x: number, y: number, z: number, color: number) {
  const g = new SphereGeometry(r, 12, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  g.translate(x, y, z);
  return paint(g, color);
}

/** Box whose top face is narrower/shorter than its base (superstructures, masts). */
export function taper(wBase: number, wTop: number, h: number, lBase: number, lTop: number, x: number, y: number, z: number, color: number) {
  const g = new BoxGeometry(wBase, h, lBase);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * (wTop / wBase), p.getY(i), p.getZ(i) * (lTop / lBase));
  }
  g.computeVertexNormals();
  g.translate(x, y, z);
  return paint(g, color);
}

/** Flat-shaded triangles, each wound so its normal points along `outward`. */
export class TriBuilder {
  private positions: number[] = [];
  private colors: number[] = [];
  private readonly c = new Color();

  tri(a: V3, b: V3, d: V3, color: number, outward: V3) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    const dot = (uy * vz - uz * vy) * outward[0] + (uz * vx - ux * vz) * outward[1] + (ux * vy - uy * vx) * outward[2];
    this.c.setHex(color);
    for (const v of dot < 0 ? [a, d, b] : [a, b, d]) {
      this.positions.push(v[0], v[1], v[2]);
      this.colors.push(this.c.r, this.c.g, this.c.b);
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, color: number, outward: V3) {
    this.tri(a, b, c, color, outward);
    this.tri(a, c, d, color, outward);
  }

  build() {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute("color", new BufferAttribute(new Float32Array(this.colors), 3));
    g.computeVertexNormals();
    return g;
  }
}

export function merge(parts: BufferGeometry[]) {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error("Could not merge model geometry");
  return merged;
}
