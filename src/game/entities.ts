import { Quaternion, Vector3 } from "three";
import type { ShipHealth, ZoneState } from "./logic/damage";
import type { PlaneModel } from "./render/models/aircraft";
import type { ShipModel } from "./render/models/ships";
import type { Wake } from "./render/Wakes";
import type { ShipClassConfig, ShipClassId, WingMode, ZoneType } from "./types";

export type AIState = WingMode | "launch" | "patrol" | "break";

export class Aircraft {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  private readonly prevPosition = new Vector3();
  private readonly prevQuaternion = new Quaternion();
  hp: number;
  alive = true;
  smokeTimer = 0;

  constructor(
    public name: string,
    readonly side: "friendly" | "enemy",
    readonly radius: number,
    readonly maxHp: number,
    readonly model: PlaneModel,
  ) {
    this.hp = maxHp;
  }

  /** Remember the last simulation state so rendering can interpolate. */
  savePrevious() {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
  }

  syncVisual(alpha: number) {
    this.model.group.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.model.group.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
  }

  setExhaust(length: number) {
    const flames = this.model.flames;
    flames.visible = length > 0.1;
    flames.scale.z = length * (0.9 + Math.random() * 0.2);
  }
}

export class AIPlane extends Aircraft {
  readonly heading = new Vector3(0, 0, -1);
  readonly evadeDir = new Vector3();
  speed = 220;
  bank = 0;
  state: AIState = "formup";
  resume: AIState = "formup";
  stateTime = 0;
  engaged = 0;
  breakTime = 0;
  missileCooldown = 0;
  gunCooldown = 0;
  burstLeft = 0;
  retarget = 0;
  aam = 0;
  asm = 0;
  flares = 0;
  reload = 0;
  target: Aircraft | null = null;
  assigned: Target | null = null;
}

export interface Zone {
  state: ZoneState;
  local: Vector3;
  world: Vector3;
  radius: number;
}

export class Ship {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  private readonly prevPosition = new Vector3();
  private readonly prevQuaternion = new Quaternion();
  private readonly inverse = new Quaternion();
  heading = 0;
  speed = 0;
  sinkTime = -1;
  samCooldown = 4;
  ciwsTime = 0;
  ciwsShot = 0;
  scan = 0;
  scanned = false;
  smokeTimer = 0;
  customRoll: number | null = null;
  customHeave: number | null = null;

  constructor(
    readonly classId: ShipClassId,
    readonly name: string,
    readonly cls: ShipClassConfig,
    readonly health: ShipHealth,
    readonly zones: Zone[],
    readonly model: ShipModel,
    readonly wake: Wake,
  ) {}

  get sunk() {
    return this.health.hull <= 0;
  }

  savePrevious() {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
  }

  syncVisual(alpha: number) {
    this.model.group.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.model.group.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
  }

  updateZones() {
    for (const z of this.zones) {
      z.world.copy(z.local).applyQuaternion(this.quaternion).add(this.position);
      if (z.state.type === "hull") z.state.hp = this.health.hull;
    }
  }

  toLocal(world: Vector3, out: Vector3) {
    return out.copy(world).sub(this.position).applyQuaternion(this.inverse.copy(this.quaternion).invert());
  }

  toWorld(local: number[], out: Vector3) {
    return out.set(local[0], local[1], local[2]).applyQuaternion(this.quaternion).add(this.position);
  }
}

export type Target = { kind: "air"; plane: Aircraft } | { kind: "zone"; ship: Ship; zone: Zone };

export const ZONE_LABEL: Record<ZoneType, string> = {
  radar: "RADAR",
  deck: "FLIGHT DECK",
  hangar: "HANGAR",
  engines: "ENGINES",
  ciws: "CIWS",
  vls: "MISSILE CELLS",
  hull: "HULL",
};

export const targetPosition = (t: Target) => (t.kind === "air" ? t.plane.position : t.zone.world);
export const targetVelocity = (t: Target) => (t.kind === "air" ? t.plane.velocity : t.ship.velocity);
export const targetAlive = (t: Target) => (t.kind === "air" ? t.plane.alive : t.zone.state.hp > 0 && !t.ship.sunk);
export const sameTarget = (a: Target | null, b: Target | null) =>
  !!a && !!b && (a.kind === "air" ? b.kind === "air" && a.plane === b.plane : b.kind === "zone" && a.zone === b.zone);
export const targetLabel = (t: Target) => (t.kind === "air" ? t.plane.name : `${t.ship.name} ${ZONE_LABEL[t.zone.state.type]}`);
export const targetHealth = (t: Target) =>
  t.kind === "air" ? t.plane.hp / t.plane.maxHp : t.zone.state.hp / t.zone.state.maxHp;
