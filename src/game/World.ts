import { Group, type Color, type Scene, type Texture, type Vector3 } from "three";
import type { EventBus } from "./core/events";
import type { Aircraft, Ship } from "./entities";
import { applyShipDamage } from "./logic/damage";
import type { AircraftFactory } from "./render/models/aircraft";
import type { ShipFactory } from "./render/models/ships";
import { Defense } from "./systems/Defense";
import { Interceptors } from "./systems/Interceptors";
import { Mission } from "./systems/Mission";
import { Naval } from "./systems/Naval";
import { PhantomTideDirector } from "./systems/PhantomTide";
import { Player } from "./systems/Player";
import { Vfx } from "./systems/Vfx";
import { Weapons } from "./systems/Weapons";
import { Wingmen } from "./systems/Wingmen";
import type { Action, InputFrame, LevelConfig, WorldMode } from "./types";

export interface WorldOptions {
  level: LevelConfig;
  levelNumber: number;
  mode: WorldMode;
  scoreMultiplier: number;
  assist: boolean;
  autoGcas: boolean;
  events: EventBus;
  aircraft: AircraftFactory;
  ships: ShipFactory;
  noise: Texture;
}

/**
 * The whole simulation for one mission. It builds Three.js objects but never
 * touches a renderer, so it can also run headless in tests.
 */
export class World {
  readonly root = new Group();
  readonly level: LevelConfig;
  readonly events: EventBus;
  readonly vfx: Vfx;
  readonly weapons: Weapons;
  readonly naval: Naval;
  readonly player: Player;
  readonly wingmen: Wingmen;
  readonly interceptors: Interceptors;
  readonly defense: Defense;
  readonly mission: Mission;
  readonly phantom: PhantomTideDirector | null;
  readonly friendlies: Aircraft[];
  /** Set once the fleet knows it is under attack. */
  alerted = false;
  time = 0;
  private queued: Action[] = [];

  constructor(scene: Scene, readonly options: WorldOptions) {
    this.level = options.level;
    this.events = options.events;
    scene.add(this.root);
    this.vfx = new Vfx(options.noise);
    this.root.add(this.vfx.root);
    this.weapons = new Weapons(this);
    this.naval = new Naval(this);
    this.player = new Player(this);
    this.wingmen = new Wingmen(this);
    this.friendlies = [this.player.plane, ...this.wingmen.planes];
    this.interceptors = new Interceptors(this);
    this.defense = new Defense(this);
    this.mission = new Mission(this);
    this.phantom = this.level.phantomTide ? new PhantomTideDirector(this) : null;
  }

  get ships() {
    return this.naval.ships;
  }

  get hostiles() {
    return this.interceptors.planes;
  }

  queue(actions: Action[]) {
    this.queued.push(...actions);
  }

  setFog(color: Color, density: number) {
    this.vfx.setFog(color, density);
    this.naval.setFog(color, density);
  }

  update(dt: number, input: InputFrame) {
    this.time += dt;
    for (const p of this.friendlies) p.savePrevious();
    for (const p of this.hostiles) p.savePrevious();
    for (const s of this.ships) s.savePrevious();
    const actions = this.queued;
    this.queued = [];

    this.naval.update(dt);
    if (this.phantom) {
      this.phantom.update(dt);
      this.weapons.update(dt * this.phantom.timeScale * this.phantom.speedMultiplier);
      this.vfx.update(dt * this.phantom.timeScale * this.phantom.speedMultiplier);
      return;
    }
    this.player.update(dt, input, actions);
    this.wingmen.update(dt);
    this.interceptors.update(dt);
    if (this.options.mode === "mission") this.defense.update(dt);
    this.weapons.update(dt);
    this.mission.update(dt);
    this.damageSmoke(dt);
    this.vfx.update(dt);
  }

  /** Push interpolated simulation state to the scene graph. */
  sync(alpha: number, eye?: Vector3) {
    for (const p of this.friendlies) p.syncVisual(alpha);
    for (const p of this.hostiles) p.syncVisual(alpha);
    for (const s of this.ships) s.syncVisual(alpha);
    this.weapons.sync(alpha, eye);
    this.vfx.sync(0);
  }

  private damageSmoke(dt: number) {
    for (const list of [this.friendlies, this.hostiles]) {
      for (const p of list) {
        if (!p.alive || p.hp > p.maxHp * 0.45) continue;
        p.smokeTimer -= dt;
        if (p.smokeTimer > 0) continue;
        p.smokeTimer = 0.07;
        this.vfx.smoke(p.position, 0.45, p.hp < p.maxHp * 0.2 && Math.random() < 0.5);
      }
    }
  }

  damagePlane(plane: Aircraft, amount: number, attacker: Aircraft | null) {
    if (!plane.alive || amount <= 0) return;
    const isPlayer = plane === this.player.plane;
    if (isPlayer) {
      // Invulnerable once the mission is decided, and outside missions.
      if (this.mission.state !== "active" || this.options.mode !== "mission") return;
      this.events.emit("damage", { amount });
      this.events.emit("shake", { amount: Math.min(1.6, 0.25 + amount * 0.05) });
      this.events.emit("sfx", { name: "hit" });
    }
    plane.hp -= amount;
    if (plane.hp > 0) return;

    plane.hp = 0;
    plane.alive = false;
    plane.model.group.visible = false;
    this.weapons.forget(plane);
    this.vfx.explosion(plane.position, 1.5);
    this.events.emit("sfx", { name: "bigExplosion", position: plane.position });
    if (plane.side === "enemy") {
      this.mission.onAirKill(attacker === this.player.plane);
      if (attacker && attacker !== this.player.plane) {
        this.events.emit("radio", { from: attacker.name, text: "Splash one!", tone: "good" });
      }
    } else if (isPlayer) {
      if (!this.level.aiBattle || this.wingmen.aliveCount === 0) {
        this.mission.fail();
        this.events.emit("radio", { from: "OVERLORD", text: "Wraith is down!", tone: "warn" });
      } else {
        this.events.emit("radio", { from: "OVERLORD", text: "Wraith is down — Ghost Bat drones fighting on!", tone: "warn" });
      }
    } else {
      this.events.emit("radio", { from: "OVERLORD", text: `${plane.name} is down.`, tone: "warn" });
      if (this.level.aiBattle && !this.player.plane.alive && this.wingmen.aliveCount === 0) {
        this.mission.fail();
      }
    }
  }

  hitShip(ship: Ship, zoneId: string, damage: number, byPlayer: boolean, at: Vector3) {
    if (ship.sunk) return;
    this.alerted = true;
    const result = applyShipDamage(ship.health, zoneId, damage);
    if (damage > 50) {
      this.vfx.explosion(at, damage > 300 ? 2.6 : 1.8);
      this.events.emit("sfx", { name: "bigExplosion", position: at, gain: 1.4 });
      this.events.emit("shake", { amount: Math.max(0, 1.1 - at.distanceTo(this.player.plane.position) / 1600) });
    } else if (Math.random() < 0.5) {
      this.vfx.spark(at);
    }
    const zone = ship.zones.find((z) => z.state === result.destroyed);
    if (result.destroyed && zone) {
      this.mission.onZoneDestroyed(ship, result.destroyed.type, byPlayer);
      this.vfx.explosion(zone.world, 2.8);
    }
    ship.updateZones();
    if (result.sunk) {
      this.mission.onShipSunk(ship, byPlayer);
      for (const offset of [-0.3, 0, 0.3]) {
        this.vfx.explosion(ship.toWorld([0, ship.cls.deck, ship.cls.length * offset], at.clone()), 3.6);
      }
      this.events.emit("sfx", { name: "bigExplosion", position: ship.position, gain: 3 });
      this.events.emit("radio", { from: "OVERLORD", text: `${ship.name} is going down!`, tone: "good" });
    }
  }

  dispose() {
    this.phantom?.dispose();
    this.weapons.dispose();
    this.naval.dispose();
    this.player.dispose();
    this.vfx.dispose();
    this.root.removeFromParent();
  }
}
