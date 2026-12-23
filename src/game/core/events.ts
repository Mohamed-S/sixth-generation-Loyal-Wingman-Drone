import type { Vector3 } from "three";

export type Tone = "info" | "good" | "warn";

export type SfxName =
  | "gun"
  | "enemyGun"
  | "missile"
  | "sam"
  | "bomb"
  | "flare"
  | "explosion"
  | "bigExplosion"
  | "hit"
  | "splash"
  | "radio"
  | "ui"
  | "score"
  | "catapult"
  | "denied"
  | "ciws"
  | "laser"
  | "sonar";

export interface EventMap {
  sfx: { name: SfxName; position?: Vector3; gain?: number };
  radio: { from: string; text: string; tone?: Tone };
  score: { label: string; points: number };
  notice: { text: string; tone?: Tone };
  shake: { amount: number };
  damage: { amount: number };
}

/** Decouples the simulation from audio, HUD and camera effects. */
export class EventBus {
  private handlers = new Map<keyof EventMap, Set<(payload: never) => void>>();

  on<K extends keyof EventMap>(type: K, handler: (payload: EventMap[K]) => void) {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler as (payload: never) => void);
  }

  emit<K extends keyof EventMap>(type: K, payload: EventMap[K]) {
    this.handlers.get(type)?.forEach((h) => (h as (p: EventMap[K]) => void)(payload));
  }

  clear() {
    this.handlers.clear();
  }
}
