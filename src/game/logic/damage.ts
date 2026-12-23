import type { ZoneType } from "../types";

export interface ZoneState {
  id: string;
  type: ZoneType;
  hp: number;
  maxHp: number;
}

export interface ShipHealth {
  hull: number;
  maxHull: number;
  zones: ZoneState[];
}

export function createShipHealth(hull: number, zones: { id: string; type: ZoneType; hp: number }[]): ShipHealth {
  return { hull, maxHull: hull, zones: zones.map((z) => ({ id: z.id, type: z.type, hp: z.hp, maxHp: z.hp })) };
}

export interface DamageResult {
  destroyed: ZoneState | null;
  sunk: boolean;
}

/** Component damage: zone hits also hurt the hull; a destroyed zone causes secondary damage. */
export function applyShipDamage(health: ShipHealth, zoneId: string | null, damage: number): DamageResult {
  if (health.hull <= 0) return { destroyed: null, sunk: false };
  const zone = health.zones.find((z) => z.id === zoneId);
  let destroyed: ZoneState | null = null;
  if (zone && zone.hp > 0) {
    zone.hp = Math.max(0, zone.hp - damage);
    health.hull -= damage * 0.55;
    if (zone.hp === 0) {
      destroyed = zone;
      health.hull -= zone.maxHp * 0.35;
    }
  } else {
    health.hull -= damage * 0.8;
  }
  health.hull = Math.max(0, health.hull);
  return { destroyed, sunk: health.hull === 0 };
}

/** A system is online while at least one of its zones survives (or the ship has none of that type). */
export function isOnline(health: ShipHealth, type: ZoneType) {
  let exists = false;
  for (const z of health.zones) {
    if (z.type !== type) continue;
    if (z.hp > 0) return true;
    exists = true;
  }
  return !exists;
}
