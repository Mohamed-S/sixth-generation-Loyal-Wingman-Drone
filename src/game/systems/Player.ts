import { Quaternion, Vector3, type Camera } from "three";
import { AIRCRAFT, WEAPONS } from "../config";
import { DEG, angleBetween, clamp, forwardOf, leadPoint, rand, rightOf } from "../core/math";
import { Aircraft, sameTarget, targetAlive, targetPosition, targetVelocity, type Target } from "../entities";
import { createFlightState, stepFlight, type FlightState } from "../logic/flight";
import { checkCone, stepLock, targetScore } from "../logic/targeting";
import { terrainHeight } from "../render/Islands";
import { createCockpit } from "../render/models/cockpit";
import { waveHeight } from "../render/Ocean";
import type { Action, InputFrame } from "../types";
import type { World } from "../World";

export interface StoreState {
  ammo: number;
  readonly max: number;
  readonly regen: number;
  readonly cooldownTime: number;
  timer: number;
  cooldown: number;
}

export type StoreId = "aam" | "asm" | "bomb" | "flare";

const store = (cfg: { ammo: number; regen: number; cooldown: number }): StoreState => ({
  ammo: cfg.ammo,
  max: cfg.ammo,
  regen: cfg.regen,
  cooldownTime: cfg.cooldown,
  timer: 0,
  cooldown: 0,
});

export const BOUNDARY = 11000;

export class Player {
  readonly plane: Aircraft;
  readonly flight: FlightState;
  readonly cockpit = createCockpit();
  readonly stores: Record<StoreId, StoreState> = {
    aam: store(WEAPONS.aam),
    asm: store(WEAPONS.asm),
    bomb: store(WEAPONS.bomb),
    flare: store(WEAPONS.flare),
  };
  gunAmmo = WEAPONS.cannon.ammo;
  target: Target | null = null;
  lock = 0;
  bayTimer = 0;
  outOfBounds = false;
  pullUp = false;
  private manual = false;
  private retarget = 0;
  private sinceHit = 0;
  private lastHp: number = AIRCRAFT.player.hp;
  private gunTimer = 0;
  private boundaryTime = 0;
  private trail = 0;
  private gunSide = 1;
  private readonly fwd = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly muzzle = new Vector3();

  constructor(private readonly world: World) {
    const cfg = AIRCRAFT.player;
    this.plane = new Aircraft(cfg.name, "friendly", cfg.radius, cfg.hp, world.options.aircraft.player());
    const isScan = world.options.mode === "mission" && world.level.objectives.some((o) => o.type === "scan");
    const isRadarStrike =
      world.options.mode === "mission" &&
      !world.level.fleet.includes("carrier") &&
      world.level.objectives.some((o) => o.type === "zone" && o.zone === "radar");
    const isEscortStrike =
      world.options.mode === "mission" &&
      world.level.objectives.some((o) => o.type === "sink" && !o.ships.includes("carrier"));
    const isDeckStrike =
      world.options.mode === "mission" &&
      world.level.objectives.some((o) => o.type === "zone" && o.zone === "deck");
    const isCrippleStrike =
      world.options.mode === "mission" &&
      world.level.objectives.some((o) => o.type === "zone" && o.zone === "hangar") &&
      world.level.objectives.some((o) => o.type === "zone" && o.zone === "engines");
    const isCarrierSink =
      world.options.mode === "mission" &&
      world.level.objectives.some((o) => o.type === "sink" && o.ships.includes("carrier"));
    const isAiBattle = !!world.level.aiBattle;
    const start =
      world.options.mode === "attract"
        ? new Vector3(1500, 240, 900)
        : isAiBattle
          ? new Vector3(0, 420, 2600)
          : isScan
            ? new Vector3(0, 260, 2400)
            : isRadarStrike
              ? new Vector3(0, 480, 3200)
              : isEscortStrike
                ? new Vector3(0, 420, 3800)
                : isDeckStrike
                  ? new Vector3(0, 520, 4100)
                  : isCrippleStrike
                    ? new Vector3(0, 320, 4400)
                    : isCarrierSink
                      ? new Vector3(0, 560, 4700)
                      : new Vector3(0, 650, 6800);
    this.plane.position.copy(start);
    this.plane.quaternion.identity();
    this.flight = createFlightState(
      this.plane.position,
      this.plane.quaternion,
      this.plane.velocity,
      isScan ? 205 : isCrippleStrike ? 210 : isAiBattle ? 265 : 235,
      isScan ? 0.6 : isCrippleStrike ? 0.62 : isAiBattle ? 0.9 : 0.75,
    );
    this.plane.savePrevious();
    this.plane.model.group.add(this.cockpit.group);
    world.root.add(this.plane.model.group);
  }

  setCockpit(active: boolean) {
    this.cockpit.group.visible = active;
    this.plane.model.canopy.visible = !active;
  }

  /** Damage control: after a quiet spell the hull recovers, up to half strength. */
  private repair(dt: number) {
    const { plane } = this;
    this.sinceHit = plane.hp < this.lastHp ? 0 : this.sinceHit + dt;
    if (this.sinceHit > 8 && plane.hp < plane.maxHp * 0.5) plane.hp = Math.min(plane.maxHp * 0.5, plane.hp + 3 * dt);
    this.lastHp = plane.hp;
  }

  update(dt: number, input: InputFrame, actions: Action[]) {
    if (!this.plane.alive) return;
    this.repair(dt);
    const effective = this.world.level.aiBattle ? this.aiAutopilot(dt) : input;
    this.fly(dt, effective);
    if (!this.plane.alive) return;
    this.updateStores(dt);
    this.updateTargeting(dt);
    this.updateGun(dt, effective.gun);

    if (this.world.level.aiBattle) return;
    for (const action of actions) {
      if (action === "missile") this.fireMissile();
      else if (action === "bomb") this.dropBomb();
      else if (action === "flare") this.releaseFlares();
      else if (action === "target") this.cycleTarget();
      else if (action === "cmdAttack") this.world.wingmen.command("attack");
      else if (action === "cmdCover") this.world.wingmen.command("cover");
      else if (action === "cmdBreak") this.world.wingmen.command("break");
      else if (action === "cmdRegroup") this.world.wingmen.command("regroup");
    }
  }

  private fly(dt: number, input: InputFrame) {
    const { world, flight, plane } = this;
    const p = plane.position;
    const controls = {
      pitch: input.pitch,
      roll: input.roll,
      yaw: input.yaw,
      throttleDelta: input.throttleDelta,
      afterburner: input.afterburner,
      brake: input.brake,
    };

    if (world.options.mode === "attract") {
      // Lazy orbit around the fleet for the menu backdrop.
      const desired = Math.atan2(p.x, -p.z) + Math.PI / 2 + clamp((Math.hypot(p.x, p.z) - 1800) / 1500, -0.5, 0.8);
      forwardOf(plane.quaternion, this.fwd);
      let error = desired - Math.atan2(this.fwd.x, -this.fwd.z);
      error = Math.atan2(Math.sin(error), Math.cos(error));
      controls.roll = clamp(error, -0.55, 0.55);
      controls.pitch = clamp((240 - p.y) * 0.004 - flight.velocity.y * 0.02, -0.4, 0.4);
    }

    this.outOfBounds = Math.hypot(p.x, p.z) > BOUNDARY;
    this.boundaryTime = this.outOfBounds ? this.boundaryTime + dt : 0;
    if (this.boundaryTime > 5) {
      forwardOf(plane.quaternion, this.fwd);
      let error = Math.atan2(-p.x, p.z) - Math.atan2(this.fwd.x, -this.fwd.z);
      error = Math.atan2(Math.sin(error), Math.cos(error));
      if (Math.abs(error) > 0.25) controls.roll = clamp(error * 1.5, -1, 1);
    }

    const terrain = terrainHeight(p.x, p.z);
    const ground = Math.max(0, terrain);
    const attract = world.options.mode === "attract" || !!world.level.aiBattle;
    const assists = { autoLevel: world.options.assist || attract, autoGcas: world.options.autoGcas || attract };
    stepFlight(flight, controls, AIRCRAFT.player, dt, assists, ground);
    this.pullUp = flight.velocity.y < -18 && (p.y - ground) / -flight.velocity.y < 3.6;

    // Sea, terrain and ship collisions.
    const floor = Math.max(waveHeight(p.x, p.z, world.time) + 1.2, terrain + 2);
    let crashed = p.y < floor;
    for (const ship of world.ships) {
      if (crashed) break;
      if (p.distanceToSquared(ship.position) > 200 * 200) continue;
      ship.toLocal(p, this.tmp);
      crashed = ship.cls.boxes.some((b) => [0, 1, 2].every((i) => Math.abs(this.tmp.getComponent(i) - b.c[i]) < b.s[i] / 2 + 1.5));
    }
    if (crashed) {
      if (world.mission.state === "active" && world.options.mode === "mission") world.damagePlane(plane, 10000, null);
      else {
        p.y = Math.max(p.y, floor) + 30;
        plane.quaternion.setFromAxisAngle(this.tmp.set(0, 1, 0), -Math.atan2(flight.velocity.x, -flight.velocity.z));
      }
    }

    const boost = input.afterburner ? 6.5 : flight.throttle > 0.35 ? flight.throttle * 1.9 : 0;
    plane.setExhaust(boost);

    const [left, right] = plane.model.elevons;
    if (left && right) {
      left.rotation.x += (-(input.pitch * 0.32 - input.roll * 0.34) - left.rotation.x) * Math.min(1, dt * 12);
      right.rotation.x += (-(input.pitch * 0.32 + input.roll * 0.34) - right.rotation.x) * Math.min(1, dt * 12);
    }

    // Wingtip vapour in hard turns or at altitude.
    const vapour = flight.gLoad > 4.2 ? 0.4 : p.y > 1500 ? 0.16 : 0;
    this.trail -= dt;
    if (vapour && this.trail <= 0) {
      this.trail = 0.012;
      rightOf(plane.quaternion, this.tmp2);
      forwardOf(plane.quaternion, this.fwd);
      for (const side of [-8.2, 8.2]) {
        this.tmp.copy(p).addScaledVector(this.tmp2, side).addScaledVector(this.fwd, -4.4);
        world.vfx.contrail(this.tmp, vapour);
      }
    }
  }

  private updateStores(dt: number) {
    for (const s of Object.values(this.stores)) {
      s.cooldown = Math.max(0, s.cooldown - dt);
      if (s.ammo >= s.max) {
        s.timer = 0;
        continue;
      }
      s.timer += dt;
      if (s.timer >= s.regen) {
        s.timer = 0;
        s.ammo++;
      }
    }
    this.bayTimer = Math.max(0, this.bayTimer - dt);
  }

  /** All lockable things, best first. */
  private candidates() {
    const origin = this.plane.position;
    forwardOf(this.plane.quaternion, this.fwd);
    const list: { target: Target; score: number }[] = [];
    const consider = (target: Target) => {
      const c = checkCone(origin, this.fwd, targetPosition(target), 180, Infinity);
      if (c.distance > 14000) return;
      list.push({ target, score: targetScore(c.angle, c.distance, this.world.mission.priority(target, c.distance)) });
    };
    for (const plane of this.world.hostiles) if (plane.alive) consider({ kind: "air", plane });
    for (const ship of this.world.ships) {
      if (ship.sunk) continue;
      for (const zone of ship.zones) if (zone.state.hp > 0) consider({ kind: "zone", ship, zone });
    }
    if (this.world.level.aiBattle && this.target?.kind === "zone") {
      // Keep the 6th-gen autopilot focused strictly on the 10 carrier-launched 5th-gen fighters.
      const air = list.find((c) => c.target.kind === "air");
      if (air) return [air, ...list.filter((c) => c !== air)];
    }
    return list.sort((a, b) => a.score - b.score);
  }

  /** Autonomous dogfight brain for the 6th-gen XF-63 Wraith during Mission 8 AI Fleet Battle. */
  private aiAutopilot(dt: number): InputFrame {
    const { world, plane, flight } = this;
    const p = plane.position;
    const fwd = forwardOf(plane.quaternion, this.fwd);
    const frame: InputFrame = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, brake: false, gun: false };

    // Always prefer nearest living enemy 5th-gen fighter.
    const enemies = world.hostiles.filter((h) => h.alive);
    if (enemies.length) {
      enemies.sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p));
      if (!this.target || this.target.kind !== "air" || !this.target.plane.alive) {
        this.setTarget({ kind: "air", plane: enemies[0] });
      }
      // Periodically command the 5 Ghost Bat drones onto live fighters.
      if (world.wingmen.planes.some((w) => w.alive && w.state === "escort" && !w.assigned) && dt > 0) {
        if (Math.random() < dt * 0.6) world.wingmen.command("attack");
      }
    }

    // Missile defense: flare + hard break turn.
    const incoming = world.weapons.nearestIncoming(plane);
    if (incoming < 900 && this.stores.flare.ammo > 0 && this.stores.flare.cooldown <= 0) {
      this.releaseFlares();
    }

    const goal = this.tmp;
    const carrier = world.ships[0];
    if (incoming < 850) {
      // Dramatic high-G break weave away from incoming missile.
      goal.set(-fwd.z, 0.25, fwd.x).normalize().multiplyScalar(800).add(p);
      frame.afterburner = true;
    } else if (this.target?.kind === "air" && this.target.plane.alive) {
      const e = this.target.plane;
      const dist = p.distanceTo(e.position);
      const relative = this.tmp2.copy(e.velocity).sub(plane.velocity);
      leadPoint(p, e.position, relative, WEAPONS.cannon.speed, goal);
      const angle = angleBetween(fwd, this.tmp2.subVectors(goal, p));
      frame.afterburner = dist > 950;
      frame.brake = dist < 240 && angle > 35 * DEG;
      if (dist < 1050 && angle < 9 * DEG && this.gunAmmo > 10) frame.gun = true;
      if (this.lock >= 1 && this.stores.aam.ammo > 0 && this.stores.aam.cooldown <= 0 && dist > 320 && dist < 3100) {
        this.fireMissile();
      }
    } else {
      // Orbit overhead the carrier waiting for the next catapult launch.
      const center = carrier?.position ?? this.tmp2.set(0, 0, -1900);
      const angle = world.time * 0.28;
      goal.set(center.x + Math.cos(angle) * 1400, 620, center.z + Math.sin(angle) * 1400);
    }

    // Keep safely over the sea and within the battle box around the fleet.
    const to = this.tmp2.subVectors(goal, p);
    const flatDist = Math.hypot(to.x, to.z) || 1;
    const desiredHeading = Math.atan2(to.x, -to.z);
    const curHeading = Math.atan2(fwd.x, -fwd.z);
    let headingErr = desiredHeading - curHeading;
    headingErr = Math.atan2(Math.sin(headingErr), Math.cos(headingErr));
    frame.roll = clamp(headingErr * 2.2, -1, 1);
    frame.yaw = clamp(headingErr * 0.6, -1, 1);

    const desiredPitch = p.y < 180 ? 0.45 : clamp(Math.atan2(to.y, flatDist) - Math.asin(clamp(fwd.y, -1, 1)), -0.9, 0.9);
    frame.pitch = clamp(desiredPitch * 2.0, -1, 1);
    if (flight.speed < 190) frame.afterburner = true;
    return frame;
  }

  private setTarget(target: Target | null) {
    if (!sameTarget(this.target, target)) this.lock = 0;
    this.target = target;
  }

  private cycleTarget() {
    const list = this.candidates();
    if (!list.length) return;
    const index = list.findIndex((c) => sameTarget(c.target, this.target));
    this.setTarget(list[(index + 1) % list.length].target);
    this.manual = true;
    this.world.events.emit("sfx", { name: "ui", gain: 0.5 });
  }

  /** Tap-to-target: pick whatever is drawn closest to a screen point. */
  selectAt(x: number, y: number, camera: Camera, width: number, height: number) {
    let best: Target | null = null;
    let distance = 48;
    for (const { target } of this.candidates()) {
      const p = this.tmp.copy(targetPosition(target)).project(camera);
      if (p.z > 1) continue;
      const d = Math.hypot((p.x * 0.5 + 0.5) * width - x, (0.5 - p.y * 0.5) * height - y);
      if (d < distance) {
        best = target;
        distance = d;
      }
    }
    if (!best) return;
    this.setTarget(best);
    this.manual = true;
    this.world.events.emit("sfx", { name: "ui", gain: 0.5 });
  }

  private updateTargeting(dt: number) {
    this.retarget -= dt;
    if (this.target && !targetAlive(this.target)) {
      this.target = null;
      this.lock = 0;
      this.manual = false;
      this.retarget = 0;
    }
    if (this.retarget <= 0 && (!this.target || (!this.manual && this.lock === 0))) {
      this.retarget = 0.45;
      this.setTarget(this.candidates()[0]?.target ?? null);
    }
    if (!this.target) return;
    const weapon = this.target.kind === "air" ? WEAPONS.aam : WEAPONS.asm;
    forwardOf(this.plane.quaternion, this.fwd);
    const cone = checkCone(this.plane.position, this.fwd, targetPosition(this.target), weapon.lockCone, weapon.range);
    this.lock = stepLock(this.lock, cone.inside, weapon.lockTime, dt);
  }

  private updateGun(dt: number, held: boolean) {
    const cfg = WEAPONS.cannon;
    this.gunTimer = Math.max(this.gunTimer - dt, held ? -dt : 0);
    if (!held) {
      this.gunAmmo = Math.min(cfg.ammo, this.gunAmmo + cfg.regen * dt);
      return;
    }
    while (this.gunTimer <= 0 && this.gunAmmo >= 1) {
      this.gunTimer += 1 / cfg.rate;
      this.gunAmmo -= 1;
      this.shoot();
    }
  }

  private shoot() {
    const cfg = WEAPONS.cannon;
    const { plane, world } = this;
    this.gunSide *= -1;
    this.muzzle.set(this.gunSide * 1.15, -0.35, -8.5).applyQuaternion(plane.quaternion).add(plane.position);
    forwardOf(plane.quaternion, this.fwd);
    const dir = this.tmp.copy(this.fwd);
    if (world.options.assist && this.target) {
      // Gentle aim assist: snap to the lead solution when it is already close.
      const relative = this.tmp2.copy(targetVelocity(this.target)).sub(plane.velocity);
      const aim = leadPoint(this.muzzle, targetPosition(this.target), relative, cfg.speed).sub(this.muzzle);
      if (aim.length() < 2200 && angleBetween(this.fwd, aim) < cfg.assistDeg * DEG) dir.copy(aim).normalize();
    }
    dir.x += rand(-cfg.spread, cfg.spread);
    dir.y += rand(-cfg.spread, cfg.spread);
    dir.z += rand(-cfg.spread, cfg.spread);
    const velocity = dir.normalize().multiplyScalar(cfg.speed).add(plane.velocity);
    world.weapons.fireBullet(this.muzzle, velocity, cfg.life, cfg.damage, "friendly", plane);
    world.vfx.muzzle(this.muzzle, plane.velocity);
    world.events.emit("sfx", { name: "gun" });
    world.events.emit("shake", { amount: 0.09 });
    this.bayTimer = Math.max(this.bayTimer, 0.4);
  }

  private denied(text: string) {
    this.world.events.emit("notice", { text, tone: "warn" });
    this.world.events.emit("sfx", { name: "denied" });
  }

  private launchPoint() {
    this.gunSide *= -1;
    return new Vector3(this.gunSide * 1.4, -1.6, -3).applyQuaternion(this.plane.quaternion).add(this.plane.position);
  }

  private fireMissile() {
    const target = this.target;
    if (!target) return this.denied("NO TARGET");
    const kind = target.kind === "air" ? "aam" : "asm";
    const s = this.stores[kind];
    if (s.ammo <= 0) return this.denied(`${kind.toUpperCase()} REARMING`);
    if (s.cooldown > 0) return;
    if (this.lock < 1) return this.denied("NO LOCK");
    const launched = this.world.weapons.launch({
      kind,
      side: "friendly",
      owner: this.plane,
      position: this.launchPoint(),
      direction: forwardOf(this.plane.quaternion),
      speed: this.flight.speed + 30,
      target,
    });
    if (!launched) return;
    s.ammo--;
    s.cooldown = s.cooldownTime;
    this.bayTimer = 2.5;
    this.world.mission.missilesFired++;
    this.world.events.emit("sfx", { name: "missile" });
    this.world.events.emit("shake", { amount: 0.45 });
    this.world.events.emit("radio", { from: "WRAITH", text: kind === "aam" ? "Fox two!" : "Missile away, anti-ship!" });
  }

  private dropBomb() {
    const s = this.stores.bomb;
    let target = this.target?.kind === "zone" ? this.target : null;
    if (!target) {
      const best = this.candidates().find((c) => c.target.kind === "zone")?.target;
      target = best?.kind === "zone" ? best : null;
    }
    if (!target) return this.denied("NO SHIP TARGET");
    if (s.ammo <= 0) return this.denied("BOMB REARMING");
    if (s.cooldown > 0) return;
    const p = this.plane.position;
    const to = this.tmp.subVectors(target.zone.world, p);
    const flat = Math.hypot(to.x, to.z);
    forwardOf(this.plane.quaternion, this.fwd);
    if (p.y < WEAPONS.bomb.minAltitude) return this.denied(`CLIMB ABOVE ${Math.round(WEAPONS.bomb.minAltitude * 3.281)} FT TO BOMB`);
    if (flat > WEAPONS.bomb.range) return this.denied("BOMB OUT OF RANGE");
    if (flat < p.y * 0.35) return this.denied("TOO CLOSE TO BOMB");
    const headingOff = Math.abs(Math.atan2(to.x * this.fwd.z - to.z * this.fwd.x, to.x * this.fwd.x + to.z * this.fwd.z));
    if (headingOff > 50 * DEG) return this.denied("TURN TOWARD TARGET");
    const launched = this.world.weapons.launch({
      kind: "bomb",
      side: "friendly",
      owner: this.plane,
      position: this.launchPoint(),
      direction: this.fwd,
      speed: this.flight.speed,
      target,
    });
    if (!launched) return;
    s.ammo--;
    s.cooldown = s.cooldownTime;
    this.bayTimer = 2.5;
    this.world.mission.missilesFired++;
    this.world.events.emit("sfx", { name: "bomb" });
    this.world.events.emit("radio", { from: "WRAITH", text: "Bomb away!" });
  }

  private releaseFlares() {
    const s = this.stores.flare;
    if (s.cooldown > 0) return;
    if (s.ammo <= 0) return this.denied("OUT OF FLARES");
    s.ammo--;
    s.cooldown = s.cooldownTime;
    const decoyed = this.world.weapons.dropFlares(this.plane, WEAPONS.flare.burst);
    this.world.events.emit("sfx", { name: "flare" });
    if (decoyed) this.world.mission.onDecoy(decoyed);
  }

  /** Orientation the wing flies formation on: follows heading and pitch, only some of the roll. */
  formationFrame(out: Quaternion) {
    return out.copy(this.plane.quaternion);
  }

  dispose() {
    this.cockpit.dispose();
  }
}
