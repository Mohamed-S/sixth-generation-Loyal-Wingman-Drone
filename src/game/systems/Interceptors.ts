import { Vector3 } from "three";
import { AIRCRAFT, WEAPONS } from "../config";
import { DEG, angleBetween, clamp, forwardOf, leadPoint, lookQuat, rand } from "../core/math";
import { AIPlane, type Aircraft, type Ship } from "../entities";
import { isOnline } from "../logic/damage";
import type { World } from "../World";
import { avoid, fly } from "./steering";

/** No enemy missiles during the opening seconds of a mission. */
const GRACE = 9;

/** Enemy fighters: deck launches, patrol, pursuit, evasion. */
export class Interceptors {
  readonly planes: AIPlane[] = [];
  reserve: number;
  private launchTimer: number;
  private serial = 0;
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(private readonly world: World) {
    const level = world.level;
    this.reserve = level.reserve;
    this.launchTimer = level.aiBattle ? 0.7 : Math.min(12, level.launchInterval);
    const player = world.player.plane.position;
    const carrier = world.ships.find((s) => s.classId === "carrier") ?? world.ships[0];
    for (let i = 0; i < level.airborne; i++) {
      const offset = (i - (level.airborne - 1) / 2) * 280;
      const position = carrier
        ? new Vector3(carrier.position.x + offset * 2, 750 + i * 90, carrier.position.z + 700 + Math.abs(offset))
        : new Vector3(player.x + offset, player.y + (i % 2 ? 140 : -60), player.z - 3400 - Math.abs(offset));
      this.spawn(position, new Vector3(0, 0, 1), carrier ? "patrol" : "attack");
    }
  }

  get aliveCount() {
    let n = 0;
    for (const p of this.planes) if (p.alive) n++;
    return n;
  }

  /** Total fighters spawned so far in this mission. */
  get launchedCount() {
    return this.serial;
  }

  /** True once no more fighters can ever appear. */
  get exhausted() {
    return this.reserve <= 0;
  }

  private spawn(position: Vector3, heading: Vector3, state: AIPlane["state"]) {
    const cfg = AIRCRAFT.interceptor;
    // Reuse the slot of a destroyed fighter so long sessions do not accumulate objects.
    let plane = this.planes.find((p) => !p.alive);
    if (!plane) {
      plane = new AIPlane(cfg.name, "enemy", cfg.radius, cfg.hp, this.world.options.aircraft.interceptor());
      this.world.root.add(plane.model.group);
      this.planes.push(plane);
    }
    this.serial++;
    plane.name = `${cfg.name} ${this.serial}`;
    plane.alive = true;
    plane.hp = plane.maxHp;
    plane.model.group.visible = true;
    plane.position.copy(position);
    plane.heading.copy(heading).normalize();
    plane.speed = state === "launch" ? 25 : 215;
    plane.velocity.copy(plane.heading).multiplyScalar(plane.speed);
    lookQuat(plane.heading, plane.quaternion);
    plane.state = state;
    plane.stateTime = 0;
    plane.bank = 0;
    plane.target = null;
    plane.retarget = 0;
    plane.missileCooldown = rand(3, 7);
    plane.gunCooldown = 0;
    plane.burstLeft = 0;
    plane.flares = 2 + Math.round(this.world.level.aiSkill * 3);
    plane.savePrevious();
    return plane;
  }

  private launchSite(): Ship | null {
    return this.world.ships.find((s) => s.classId === "carrier" && !s.sunk && isOnline(s.health, "deck")) ?? null;
  }

  private updateLaunches(dt: number) {
    const { world } = this;
    const level = world.level;
    if (this.reserve <= 0) return;
    const hasCarrier = level.fleet.includes("carrier");
    const carrier = this.launchSite();
    if (hasCarrier && !carrier) {
      this.reserve = 0;
      world.events.emit("radio", { from: "OVERLORD", text: "Their deck is out. No more launches.", tone: "good" });
      return;
    }
    if (this.aliveCount >= level.maxAirborne) return;
    this.launchTimer -= dt;
    if (this.launchTimer > 0) return;
    this.launchTimer = level.launchInterval;
    this.reserve--;
    if (carrier) {
      const position = carrier.toWorld([-4, 23.6, -48], this.tmp).clone();
      const heading = new Vector3(Math.sin(carrier.heading), 0, -Math.cos(carrier.heading));
      this.spawn(position, heading, "launch");
      world.events.emit("sfx", { name: "catapult", position });
      if (level.aiBattle) {
        const total = level.airborne + level.reserve;
        if (this.serial === 1 || this.serial === 5 || this.serial === total) {
          world.events.emit("radio", {
            from: "OVERLORD",
            text: this.serial === total ? `Fighter ${this.serial}/${total} airborne — full carrier wing up!` : `TIANLONG catapulting fighter ${this.serial}/${total}.`,
            tone: "warn",
          });
        }
      } else {
        world.events.emit("radio", { from: "OVERLORD", text: "Fighter launching from the carrier.", tone: "warn" });
      }
    } else {
      const p = world.player.plane.position;
      this.spawn(new Vector3(p.x + rand(-1500, 1500), rand(600, 1200), p.z - 4200), new Vector3(0, 0, 1), "attack");
      world.events.emit("radio", { from: "OVERLORD", text: "New contact, twelve o'clock.", tone: "warn" });
    }
  }

  update(dt: number) {
    this.updateLaunches(dt);
    for (const p of this.planes) {
      if (p.alive) this.think(p, dt);
    }
  }

  private pickTarget(p: AIPlane): Aircraft | null {
    const { world } = this;
    const player = world.player.plane;
    const wingmen = world.wingmen.planes.filter((w) => w.alive);
    if (player.alive && (Math.random() < 0.62 || !wingmen.length)) return player;
    wingmen.sort((a, b) => a.position.distanceToSquared(p.position) - b.position.distanceToSquared(p.position));
    return wingmen[0] ?? null;
  }

  private think(p: AIPlane, dt: number) {
    const { world } = this;
    const cfg = AIRCRAFT.interceptor;
    const skill = world.level.aiSkill;
    const player = world.player.plane;
    p.stateTime -= dt;
    p.missileCooldown -= dt;
    p.gunCooldown -= dt;
    p.retarget -= dt;
    p.setExhaust(p.state === "launch" || p.speed > 240 ? 4.5 : 1.8);

    if (p.state === "launch") {
      const boost = world.level.aiBattle ? 68 : 52;
      p.speed = Math.min(245, p.speed + boost * dt);
      const climbing = p.speed > (world.level.aiBattle ? 85 : 105);
      if (climbing) p.heading.y = Math.min(0.45, p.heading.y + dt * 0.34);
      p.heading.normalize();
      p.velocity.copy(p.heading).multiplyScalar(p.speed);
      p.position.addScaledVector(p.velocity, dt);
      lookQuat(p.heading, p.quaternion);
      if (p.position.y > (world.level.aiBattle ? 140 : 170)) p.state = "attack";
      return;
    }

    if (p.state !== "evade" && world.weapons.nearestIncoming(p) < 420 + skill * 300) {
      p.state = "evade";
      p.stateTime = 1.6 + skill;
      p.evadeDir.set(-p.heading.z, rand(-0.3, 0.45), p.heading.x).multiplyScalar(Math.random() < 0.5 ? -1 : 1).normalize();
      if (p.flares > 0 && Math.random() < 0.2 + skill * 0.55) {
        p.flares--;
        world.weapons.dropFlares(p, 5);
      }
    }

    // Without a fleet they are vectored by their own early warning; otherwise they need to find us.
    const aware =
      !!world.level.aiBattle ||
      world.level.fleet.length === 0 ||
      world.alerted ||
      world.defense.status !== "hidden" ||
      p.position.distanceTo(player.position) < 1100;

    if (p.retarget <= 0 || (p.target && !p.target.alive)) {
      p.retarget = rand(3, 6);
      p.target = this.pickTarget(p);
    }

    let speed = 215;
    if (p.state === "attack" && !aware) p.state = "patrol";
    if (p.state === "patrol" && aware) p.state = "attack";

    if (p.state === "patrol") {
      const center = world.ships[0]?.position ?? this.tmp.set(0, 0, 0);
      const angle = Math.atan2(p.position.x - center.x, p.position.z - center.z) + 0.45;
      this.desired.set(center.x + Math.sin(angle) * 1500, 800, center.z + Math.cos(angle) * 1500).sub(p.position);
    } else if (p.state === "evade") {
      this.desired.copy(p.evadeDir);
      speed = cfg.maxSpeed;
      if (p.stateTime <= 0) p.state = "attack";
    } else if (p.state === "break" && p.target) {
      this.desired.subVectors(p.position, p.target.position);
      this.desired.y = Math.abs(this.desired.y) + 90;
      speed = cfg.maxSpeed;
      if (p.stateTime <= 0) p.state = "attack";
    } else if (p.target) {
      const target = p.target;
      const distance = p.position.distanceTo(target.position);
      leadPoint(p.position, target.position, target.velocity, 750, this.desired).sub(p.position);
      speed = clamp(target.velocity.length() + (distance - 320) * 0.3, cfg.minSpeed, cfg.maxSpeed);
      if (distance < 170) {
        p.state = "break";
        p.stateTime = rand(2, 3.5);
      }
      if (aware) this.attack(p, target, distance);
    } else {
      this.desired.copy(p.heading);
    }

    if (Math.hypot(p.position.x, p.position.z) > 9500) this.desired.set(-p.position.x, 700 - p.position.y, -p.position.z);
    if (p.position.y > 2600) this.desired.y = Math.min(this.desired.y, -100);
    fly(p, avoid(world, p, this.desired), speed, cfg.turnRate * (0.72 + skill * 0.55), cfg.accel, dt);
  }

  private attack(p: AIPlane, target: Aircraft, distance: number) {
    const { world } = this;
    const skill = world.level.aiSkill;
    const off = angleBetween(p.heading, this.tmp.subVectors(target.position, p.position));
    const isPlayer = target === world.player.plane;

    if (p.missileCooldown <= 0 && world.time > GRACE && off < 24 * DEG && distance > 380 && distance < 1900) {
      const incoming = world.weapons.missiles.filter((m) => m.active && m.plane === target).length;
      if (incoming < (skill > 0.55 ? 2 : 1)) {
        world.weapons.launch({
          kind: "eaam", side: "enemy", owner: p, position: this.tmp.copy(p.position).setY(p.position.y - 1.6),
          direction: p.heading, speed: p.speed + 40, target: { kind: "air", plane: target },
        });
        p.missileCooldown = world.level.missileCooldown * rand(0.85, 1.35);
        world.events.emit("sfx", { name: "missile", position: p.position, gain: 0.8 });
        if (isPlayer) world.events.emit("radio", { from: "WRAITH", text: "Missile inbound! Flares!", tone: "warn" });
      }
    }

    // Cannon: short bursts with a pause between them.
    if (p.burstLeft <= 0 && p.gunCooldown <= 0 && off < 6 * DEG && distance < 600) p.burstLeft = 4 + Math.round(skill * 4);
    if (p.burstLeft > 0 && p.gunCooldown <= 0) {
      const gun = WEAPONS.enemyGun;
      p.burstLeft--;
      p.gunCooldown = p.burstLeft > 0 ? 1 / gun.rate : rand(2.6, 4.4) - skill;
      const aim = leadPoint(p.position, target.position, this.tmp2.copy(target.velocity).sub(p.velocity), gun.speed, this.tmp).sub(p.position).normalize();
      const forward = forwardOf(p.quaternion);
      if (angleBetween(forward, aim) > 10 * DEG) aim.copy(forward);
      const spread = gun.spread * (1.6 - skill);
      aim.x += rand(-spread, spread);
      aim.y += rand(-spread, spread);
      aim.z += rand(-spread, spread);
      const velocity = aim.normalize().multiplyScalar(gun.speed).add(p.velocity);
      const muzzle = this.tmp2.copy(p.position).addScaledVector(p.heading, 11);
      world.weapons.fireBullet(muzzle, velocity, gun.life, gun.damage * world.level.enemyDamage, "enemy", p);
      world.events.emit("sfx", { name: "enemyGun", position: p.position });
    }
  }
}
