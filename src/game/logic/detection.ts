import { clamp01, lerp, smoothstep } from "../core/math";
import type { DetectionStatus } from "../types";

export interface SignatureInput {
  throttle: number;
  afterburner: boolean;
  /** Weapon bays open (recently fired). */
  bayOpen: boolean;
  altitude: number;
  /** 0 = nose/tail on to the radar, 1 = broadside or belly. */
  aspect: number;
}

/** Relative radar/IR signature. Around 0.3 when sneaking, above 2 with afterburner. */
export function computeSignature(i: SignatureInput) {
  let s = 0.6 + 0.55 * clamp01(i.throttle);
  if (i.afterburner) s *= 2.2;
  if (i.bayOpen) s *= 1.7;
  s *= lerp(0.4, 1, smoothstep(60, 450, i.altitude));
  s *= lerp(1, 1.15, smoothstep(1200, 2600, i.altitude));
  s *= lerp(0.75, 1.3, clamp01(i.aspect));
  return s;
}

export function stepDetection(level: number, distance: number, range: number, dt: number) {
  if (range > 0 && distance < range) return clamp01(level + (0.22 + 0.9 * (1 - distance / range)) * dt);
  return clamp01(level - 0.2 * dt);
}

/** Hysteresis: once tracked, the lock holds until the meter falls well below full. */
export const isTracked = (level: number, wasTracked: boolean) => level >= 1 || (wasTracked && level > 0.55);

export const statusFor = (level: number, tracked: boolean): DetectionStatus =>
  tracked ? "tracked" : level > 0.08 ? "painted" : "hidden";
