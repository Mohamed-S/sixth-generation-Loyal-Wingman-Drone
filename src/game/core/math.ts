import { Matrix4, Quaternion, Vector3 } from "three";

export const DEG = Math.PI / 180;
export const UP = new Vector3(0, 1, 0);

export const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const damp = (a: number, b: number, lambda: number, dt: number) => a + (b - a) * (1 - Math.exp(-lambda * dt));
export function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
export const rand = (min = 0, max = 1) => min + Math.random() * (max - min);

/** Small seeded PRNG so procedural content is identical on every run. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const forwardOf = (q: Quaternion, out = new Vector3()) => out.set(0, 0, -1).applyQuaternion(q);
export const upOf = (q: Quaternion, out = new Vector3()) => out.set(0, 1, 0).applyQuaternion(q);
export const rightOf = (q: Quaternion, out = new Vector3()) => out.set(1, 0, 0).applyQuaternion(q);

/** Compass heading in degrees: 0 = north (-Z), 90 = east (+X). */
export const headingDeg = (f: Vector3) => (Math.atan2(f.x, -f.z) / DEG + 360) % 360;

export function angleBetween(a: Vector3, b: Vector3) {
  const d = Math.sqrt(a.lengthSq() * b.lengthSq());
  return d === 0 ? 0 : Math.acos(clamp(a.dot(b) / d, -1, 1));
}

const _axis = new Vector3();
/** Rotate unit vector `dir` toward `target` by at most `maxAngle` radians (in place). */
export function rotateTowards(dir: Vector3, target: Vector3, maxAngle: number) {
  if (target.lengthSq() < 1e-10) return dir;
  if (angleBetween(dir, target) <= maxAngle) return dir.copy(target).normalize();
  _axis.crossVectors(dir, target);
  if (_axis.lengthSq() < 1e-10) _axis.set(-dir.z, 0, dir.x);
  if (_axis.lengthSq() < 1e-10) _axis.set(1, 0, 0);
  return dir.applyAxisAngle(_axis.normalize(), maxAngle).normalize();
}

const _m = new Matrix4();
const _origin = new Vector3();
/** Quaternion whose local -Z points along `dir`, keeping world up. */
export function lookQuat(dir: Vector3, out: Quaternion) {
  _m.lookAt(_origin, dir, UP);
  return out.setFromRotationMatrix(_m);
}

/** Where to aim so a projectile of `speed` meets a target moving at `targetVel`. */
export function leadPoint(from: Vector3, targetPos: Vector3, targetVel: Vector3, speed: number, out = new Vector3()) {
  const rx = targetPos.x - from.x;
  const ry = targetPos.y - from.y;
  const rz = targetPos.z - from.z;
  const a = targetVel.lengthSq() - speed * speed;
  const b = 2 * (rx * targetVel.x + ry * targetVel.y + rz * targetVel.z);
  const c = rx * rx + ry * ry + rz * rz;
  let t = Math.sqrt(c) / speed;
  if (Math.abs(a) > 1e-3) {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / (2 * a);
      const t2 = (-b + sq) / (2 * a);
      const best = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
      if (best < Infinity) t = best;
    }
  }
  return out.copy(targetPos).addScaledVector(targetVel, Math.min(t, 6));
}

const _d = new Vector3();
const _w = new Vector3();
export function segmentSphere(p0: Vector3, p1: Vector3, center: Vector3, radius: number) {
  _d.subVectors(p1, p0);
  _w.subVectors(center, p0);
  const len2 = _d.lengthSq();
  const t = len2 > 0 ? clamp01(_w.dot(_d) / len2) : 0;
  return _w.addScaledVector(_d, -t).lengthSq() <= radius * radius;
}

/** Slab test of a segment against an axis-aligned box given by center and size. */
export function segmentBox(p0: Vector3, p1: Vector3, center: number[], size: number[]) {
  let tmin = 0;
  let tmax = 1;
  for (let i = 0; i < 3; i++) {
    const a = p0.getComponent(i);
    const d = p1.getComponent(i) - a;
    const lo = center[i] - size[i] / 2;
    const hi = center[i] + size[i] / 2;
    if (Math.abs(d) < 1e-6) {
      if (a < lo || a > hi) return false;
      continue;
    }
    let t1 = (lo - a) / d;
    let t2 = (hi - a) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }
  return true;
}
