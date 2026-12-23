import type { Vector3 } from "three";
import { DEG, clamp, clamp01 } from "../core/math";

export interface ConeCheck {
  angle: number;
  distance: number;
  inside: boolean;
}

/** `forward` must be a unit vector. */
export function checkCone(origin: Vector3, forward: Vector3, target: Vector3, coneDeg: number, range: number): ConeCheck {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const dot = distance > 0 ? (dx * forward.x + dy * forward.y + dz * forward.z) / distance : 1;
  const angle = Math.acos(clamp(dot, -1, 1));
  return { angle, distance, inside: distance <= range && angle <= coneDeg * DEG };
}

export const stepLock = (progress: number, inside: boolean, lockTime: number, dt: number) =>
  clamp01(inside ? progress + dt / lockTime : progress - dt * 1.5);

/** Lower is better. `priority` (0..1) pulls objective targets to the front. */
export const targetScore = (angle: number, distance: number, priority: number) => angle * 1.6 + distance / 5000 - priority * 0.9;
