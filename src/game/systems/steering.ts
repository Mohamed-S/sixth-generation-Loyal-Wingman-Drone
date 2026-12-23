import { Quaternion, Vector3 } from "three";
import { clamp, damp, lookQuat, rotateTowards } from "../core/math";
import type { AIPlane } from "../entities";
import { terrainHeight } from "../render/Islands";
import type { World } from "../World";

const Z = new Vector3(0, 0, 1);
const _previous = new Vector3();
const _roll = new Quaternion();

/** Turn-rate limited flight toward `desired`, banking into the turn. */
export function fly(p: AIPlane, desired: Vector3, speed: number, turnRate: number, accel: number, dt: number) {
  _previous.copy(p.heading);
  rotateTowards(p.heading, desired, turnRate * dt);
  p.speed += clamp(speed - p.speed, -accel * dt, accel * dt);
  p.velocity.copy(p.heading).multiplyScalar(p.speed);
  p.position.addScaledVector(p.velocity, dt);
  const yawRate = (_previous.z * p.heading.x - _previous.x * p.heading.z) / dt;
  p.bank = damp(p.bank, clamp((yawRate * p.speed) / 9.81 / 6, -1.35, 1.35), 3.5, dt);
  lookQuat(p.heading, p.quaternion).multiply(_roll.setFromAxisAngle(Z, p.bank));
}

/** Bend `desired` away from the sea, islands and ships that lie ahead. */
export function avoid(world: World, p: AIPlane, desired: Vector3) {
  desired.normalize();
  const ax = p.position.x + p.velocity.x * 2.2;
  const ay = p.position.y + p.velocity.y * 2.2;
  const az = p.position.z + p.velocity.z * 2.2;
  const floor = Math.max(0, terrainHeight(ax, az), terrainHeight(p.position.x, p.position.z)) + 55;
  if (ay < floor || p.position.y < floor) {
    desired.y = Math.max(desired.y, clamp((floor - Math.min(ay, p.position.y)) / 80, 0.25, 1.2));
  }
  for (const ship of world.ships) {
    const radius = ship.cls.length / 2 + 50;
    const dx = ax - ship.position.x;
    const dz = az - ship.position.z;
    if (dx * dx + dz * dz < radius * radius && Math.min(ay, p.position.y) < 125) {
      desired.y = Math.max(desired.y, 0.9);
    }
  }
  return desired.normalize();
}
