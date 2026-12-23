import { Vector3 } from "three";
import { WEAPONS } from "../config";
import { UP, forwardOf, leadPoint, rand } from "../core/math";
import type { Aircraft, Ship } from "../entities";
import { isOnline } from "../logic/damage";
import { computeSignature, isTracked, statusFor, stepDetection } from "../logic/detection";
import { bankAngle } from "../logic/flight";
import type { DetectionStatus } from "../types";
import type { World } from "../World";
import type { Missile } from "./Weapons";

/** Fleet radar network, surface-to-air missiles and close-in weapon systems. */
export class Defense {
  detection = 0;
  tracked = false;
  everTracked = false;
  status: DetectionStatus = "hidden";
  signature = 0;
  private lastPaintCall = -99;
  private readonly fwd = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(private readonly world: World) {}

  update(dt: number) {
    this.radar(dt);
    this.surfaceToAir(dt);
    this.pointDefense(dt);
  }

  private radar(dt: number) {
    const { world } = this;
    const player = world.player;
    const range = world.level.radarRange;
    if (!player.plane.alive || range <= 0) {
      this.detection = 0;
      this.tracked = false;
      this.status = "hidden";
      return;
    }
    const forward = forwardOf(player.plane.quaternion, this.fwd);
    const banked = Math.abs(bankAngle(player.plane.quaternion)) > 0.8 ? 0.25 : 0;
    const carrier = world.ships.find((s) => s.classId === "carrier");
    // The carrier is the hub of the radar network.
    const network = carrier && (carrier.sunk || !isOnline(carrier.health, "radar")) ? 0.68 : 1;
    const signature = (aspect: number) =>
      computeSignature({
        throttle: player.flight.throttle,
        afterburner: player.flight.afterburner,
        bayOpen: player.bayTimer > 0,
        altitude: player.plane.position.y,
        aspect,
      });

    let margin = -Infinity;
    let distance = Infinity;
    let effective = 0;
    this.signature = signature(0.5);
    for (const ship of world.ships) {
      if (ship.sunk || !isOnline(ship.health, "radar")) continue;
      const to = this.tmp.subVectors(player.plane.position, ship.position);
      const d = to.length();
      const s = signature(1 - Math.abs(to.dot(forward)) / (d || 1) + banked);
      const r = range * s * network;
      if (r - d > margin) {
        margin = r - d;
        distance = d;
        effective = r;
        this.signature = s;
      }
    }

    this.detection = stepDetection(this.detection, distance, effective, dt);
    const wasTracked = this.tracked;
    const wasStatus = this.status;
    this.tracked = isTracked(this.detection, this.tracked);
    this.status = statusFor(this.detection, this.tracked);
    if (this.tracked && !wasTracked) {
      this.everTracked = true;
      world.events.emit("radio", { from: "OVERLORD", text: "They have you. Expect missiles!", tone: "warn" });
    } else if (wasTracked && !this.tracked) {
      world.events.emit("radio", { from: "OVERLORD", text: "Their radar lost you. Stay low.", tone: "good" });
    } else if (wasStatus === "hidden" && this.status === "painted" && world.time - this.lastPaintCall > 20) {
      this.lastPaintCall = world.time;
      world.events.emit("radio", { from: "OVERLORD", text: "You're being painted." });
    }
  }

  private surfaceToAir(dt: number) {
    const { world } = this;
    const level = world.level;
    if (level.samInterval <= 0) return;
    if (!world.ships.some((s) => !s.sunk && isOnline(s.health, "radar"))) return;
    let active = world.weapons.count("sam");
    for (const ship of world.ships) {
      if (ship.sunk || !isOnline(ship.health, "vls")) continue;
      ship.samCooldown -= dt;
      if (ship.samCooldown > 0 || active >= level.maxSams || !this.tracked) continue;
      const target = this.samTarget(ship);
      if (!target) continue;
      const position = ship.toWorld(ship.cls.sam, new Vector3());
      position.y += 2;
      world.weapons.launch({ kind: "sam", side: "enemy", owner: null, position, direction: UP, speed: 75, target: { kind: "air", plane: target } });
      ship.samCooldown = level.samInterval * rand(0.9, 1.7);
      active++;
      world.events.emit("sfx", { name: "sam", position });
      if (target === world.player.plane) {
        world.events.emit("radio", { from: "OVERLORD", text: `SAM launch from ${ship.name}!`, tone: "warn" });
      }
    }
  }

  private samTarget(ship: Ship): Aircraft | null {
    const { world } = this;
    const reach = world.level.radarRange * 1.4;
    const inRange = (p: Aircraft) => {
      const d = p.position.distanceTo(ship.position);
      return p.alive && d > 450 && d < reach;
    };
    const player = world.player.plane;
    const wingmen = world.wingmen.planes.filter(inRange);
    if (inRange(player) && (Math.random() < 0.75 || !wingmen.length)) return player;
    return wingmen[Math.floor(Math.random() * wingmen.length)] ?? null;
  }

  private pointDefense(dt: number) {
    const { world } = this;
    const accuracy = world.level.ciwsAccuracy;
    if (accuracy <= 0) return;
    const cfg = WEAPONS.ciws;
    for (const ship of world.ships) {
      if (ship.sunk) continue;
      const gun = ship.zones.find((z) => z.state.type === "ciws" && z.state.hp > 0);
      if (!gun) continue;

      // Incoming weapons take priority over aircraft, which is why salvos get through.
      let missile: Missile | null = null;
      let plane: Aircraft | null = null;
      let best: number = cfg.range;
      for (const m of world.weapons.missiles) {
        if (!m.active || m.side !== "friendly" || (m.kind !== "asm" && m.kind !== "bomb")) continue;
        const d = m.position.distanceTo(ship.position);
        if (d < best) {
          best = d;
          missile = m;
        }
      }
      if (!missile) {
        for (const p of world.friendlies) {
          if (!p.alive) continue;
          const d = p.position.distanceTo(ship.position);
          if (d < best) {
            best = d;
            plane = p;
          }
        }
      }
      if (!missile && !plane) {
        ship.ciwsTime = 0;
        continue;
      }
      ship.ciwsTime += dt;
      if (ship.ciwsTime % (cfg.burst + cfg.pause) > cfg.burst) continue;
      if (missile && Math.random() < accuracy * 0.55 * dt) {
        if (missile.owner === world.player.plane) world.events.emit("notice", { text: "WEAPON INTERCEPTED", tone: "warn" });
        world.weapons.detonate(missile, 0.8);
        continue;
      }
      ship.ciwsShot -= dt;
      if (ship.ciwsShot > 0) continue;
      ship.ciwsShot = 1 / cfg.rate;

      const at = missile ? missile.position : plane!.position;
      const velocity = missile ? this.tmp2.copy(missile.dir).multiplyScalar(missile.speed) : plane!.velocity;
      const aim = leadPoint(gun.world, at, velocity, cfg.speed, this.tmp).sub(gun.world).normalize();
      aim.x += rand(-0.018, 0.018);
      aim.y += rand(-0.018, 0.018);
      aim.z += rand(-0.018, 0.018);
      aim.normalize().multiplyScalar(cfg.speed);
      world.weapons.fireBullet(gun.world, aim, (cfg.range / cfg.speed) * 1.2, 0, "enemy", null, true);
      world.events.emit("sfx", { name: "ciws", position: gun.world });

      if (plane) {
        const flight = world.player.flight;
        const jinking = plane === world.player.plane && Math.abs(flight.rates.x) + Math.abs(flight.rates.z) > 0.7;
        const chance = accuracy * (1 - (0.6 * best) / cfg.range) * (jinking ? 0.5 : 1);
        if (Math.random() < chance) {
          world.vfx.spark(plane.position);
          world.damagePlane(plane, cfg.damage * world.level.enemyDamage, null);
        } else if (Math.random() < 0.12) {
          this.tmp.copy(plane.position);
          this.tmp.x += rand(-28, 28);
          this.tmp.y += rand(-18, 18);
          this.tmp.z += rand(-28, 28);
          world.vfx.flak(this.tmp);
        }
      }
    }
  }
}
