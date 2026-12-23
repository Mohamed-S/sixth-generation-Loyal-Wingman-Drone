import { Quaternion, Vector3 } from "three";
import { AIRCRAFT, WEAPONS } from "../config";
import { DEG, angleBetween, clamp, forwardOf, leadPoint, lookQuat, rand } from "../core/math";
import { AIPlane, targetAlive, targetPosition, targetVelocity, type Target } from "../entities";
import type { WingOrder } from "../types";
import type { World } from "../World";
import { avoid, fly } from "./steering";

/** Formation slots relative to the leader: [right, up, back]. */
const SLOTS = [
  [-23, -1, -5],
  [23, -1, -5],
  [-46, 3, 12],
  [46, 3, 12],
  [0, 14, 36],
];

export class Wingmen {
  readonly planes: AIPlane[] = [];
  order: WingOrder = "cover";
  private readonly frame = new Quaternion();
  private readonly slot = new Vector3();
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  private readonly fwd = new Vector3();
  private readonly look = new Quaternion();

  constructor(private readonly world: World) {
    const cfg = AIRCRAFT.wingman;
    const leader = world.player.plane;
    for (let i = 0; i < cfg.count; i++) {
      const w = new AIPlane(`${cfg.name} ${i + 1}`, "friendly", cfg.radius, cfg.hp, world.options.aircraft.wingman());
      const [x, y, z] = SLOTS[i];
      w.position.set(x, y, z).add(leader.position);
      w.speed = 235;
      w.velocity.copy(w.heading).multiplyScalar(w.speed);
      w.state = "escort";
      w.aam = cfg.aam;
      w.asm = cfg.asm;
      w.savePrevious();
      world.root.add(w.model.group);
      this.planes.push(w);
    }
    world.player.formationFrame(this.frame);
  }

  get aliveCount() {
    return this.planes.filter((w) => w.alive).length;
  }

  command(order: WingOrder) {
    const { world } = this;
    const active = this.planes.filter((w) => w.alive && w.state !== "return");
    if (!active.length) {
      world.events.emit("notice", { text: "NO WINGMEN AVAILABLE", tone: "warn" });
      return;
    }
    const target = world.player.target;
    if (order === "attack" && !target) {
      world.events.emit("notice", { text: "NO TARGET FOR WINGMEN", tone: "warn" });
      return;
    }
    this.order = order;
    for (const w of active) {
      w.breakTime = 0;
      w.engaged = 0;
      if (order === "attack") {
        w.state = "attack";
        w.assigned = target;
      } else if (order === "break") {
        this.startEvade(w, 3.2);
        w.resume = "formup";
      } else {
        w.state = order === "cover" ? "escort" : "formup";
        w.assigned = null;
      }
    }
    const call = { attack: "Engaging your target.", cover: "Covering you.", break: "Breaking!", regroup: "Rejoining formation." }[order];
    world.events.emit("radio", { from: active[0].name, text: call, tone: "good" });
  }

  private startEvade(w: AIPlane, seconds: number) {
    if (w.state !== "evade") w.resume = w.state;
    w.state = "evade";
    w.stateTime = seconds;
    w.evadeDir.set(-w.heading.z, rand(-0.25, 0.35), w.heading.x).multiplyScalar(Math.random() < 0.5 ? -1 : 1).normalize();
  }

  update(dt: number) {
    const { world } = this;
    const cfg = AIRCRAFT.wingman;
    const leader = world.player.plane;

    // The formation turns smoothly with the leader instead of snapping with every roll.
    forwardOf(leader.quaternion, this.fwd);
    lookQuat(this.fwd, this.look).slerp(leader.quaternion, 0.3);
    this.frame.slerp(this.look, 1 - Math.exp(-3 * dt));

    this.planes.forEach((w, index) => {
      if (!w.alive) return;
      w.missileCooldown -= dt;
      w.gunCooldown -= dt;
      w.stateTime -= dt;
      w.breakTime -= dt;
      w.reload += dt;
      if (w.reload > cfg.reload) {
        w.reload = 0;
        w.aam = Math.min(cfg.aam, w.aam + 1);
        w.asm = Math.min(cfg.asm, w.asm + 1);
      }

      if (w.state !== "evade" && world.weapons.nearestIncoming(w) < 750) {
        this.startEvade(w, 2.4);
        world.weapons.dropFlares(w, 5);
        world.events.emit("radio", { from: w.name, text: "Defending!" });
      }
      if (w.hp < w.maxHp * 0.36 && w.state !== "return" && w.state !== "evade") {
        w.state = "return";
        world.events.emit("radio", { from: w.name, text: "Damaged. Falling back.", tone: "warn" });
      }

      let target: Target | null = null;
      if (w.state === "evade") {
        this.desired.copy(w.evadeDir);
        fly(w, avoid(world, w, this.desired), cfg.maxSpeed, cfg.turnRate * 1.5, cfg.accel, dt);
        if (w.stateTime <= 0) w.state = w.resume === "evade" ? "escort" : w.resume;
      } else {
        if (w.state === "attack") {
          target = this.attackTarget(w);
          if (target?.kind === "zone" && w.asm <= 0) {
            // Guns barely scratch a warship: rejoin instead of loitering over its defences.
            world.events.emit("radio", { from: w.name, text: "Winchester. Rejoining." });
            target = null;
          }
          if (!target) w.state = "escort";
        }
        if (w.state === "escort") target = this.nearbyThreat(index, world.level.aiBattle ? 6500 : 2600);
        if (target) this.engage(w, target, dt);
        else {
          w.engaged = 0;
          this.follow(w, index, dt);
          // Formation still allows opportunity shots at anything in front.
          if (w.state !== "return") this.opportunityShot(w);
        }
      }

      this.separate(w, dt);
      if (w.position.y < 6) w.position.y = 6;
      w.setExhaust(w.speed > 250 ? 4.5 : 1.6);
    });
  }

  private attackTarget(w: AIPlane): Target | null {
    const t = w.assigned;
    if (t && targetAlive(t)) return t;
    if (!t) return null;
    if (t.kind === "zone" && !t.ship.sunk) {
      const zone = t.ship.zones.find((z) => z.state.hp > 0);
      if (zone) return (w.assigned = { kind: "zone", ship: t.ship, zone });
    }
    if (t.kind === "air") {
      const next = this.world.hostiles.find((h) => h.alive);
      if (next) return (w.assigned = { kind: "air", plane: next });
    }
    w.assigned = null;
    return null;
  }

  /** Spread wingmen across the threats around the leader so they do not all chase one. */
  private nearbyThreat(index: number, range: number): Target | null {
    const leader = this.world.player.plane.position;
    const threats = this.world.hostiles.filter((h) => h.alive && h.position.distanceTo(leader) < range);
    return threats.length ? { kind: "air", plane: threats[index % threats.length] } : null;
  }

  private engage(w: AIPlane, target: Target, dt: number) {
    const { world } = this;
    const cfg = AIRCRAFT.wingman;
    const at = targetPosition(target);
    const distance = w.position.distanceTo(at);
    const air = target.kind === "air";
    w.engaged += dt;
    let speed: number;

    if (w.breakTime > 0) {
      this.desired.subVectors(w.position, at);
      this.desired.y = Math.abs(this.desired.y) + distance * 0.45;
      speed = 320;
    } else {
      if (air) {
        leadPoint(w.position, at, targetVelocity(target), 800, this.desired).sub(w.position);
        speed = clamp(targetVelocity(target).length() + (distance - 260) * 0.35, cfg.minSpeed, cfg.maxSpeed);
      } else {
        this.desired.copy(at);
        if (distance > 1100) this.desired.y = 240;
        this.desired.sub(w.position);
        speed = 265;
      }
      if (distance < (air ? 110 : 650)) w.breakTime = air ? 1.8 : 3.5;
    }
    fly(w, avoid(world, w, this.desired), speed, cfg.turnRate, cfg.accel, dt);
    if (w.breakTime > 0 || w.engaged < cfg.fireDelay) return;

    const off = angleBetween(w.heading, this.tmp.subVectors(at, w.position));
    if (w.missileCooldown <= 0 && off < 24 * DEG) {
      const ready = air ? w.aam > 0 && distance > 220 && distance < 2200 : w.asm > 0 && distance > 800 && distance < 4200;
      if (ready) {
        world.weapons.launch({
          kind: air ? "aam" : "asm",
          side: "friendly",
          owner: w,
          position: this.tmp.copy(w.position).setY(w.position.y - 1.5),
          direction: w.heading,
          speed: w.speed + 30,
          target,
          damage: air ? cfg.aamDamage : cfg.asmDamage,
        });
        if (air) w.aam--;
        else w.asm--;
        w.missileCooldown = cfg.fireCooldown * rand(0.85, 1.3);
        world.events.emit("sfx", { name: "missile", position: w.position });
        world.events.emit("radio", { from: w.name, text: air ? "Fox two." : "Weapon away." });
      }
    }
    if (off < 4 * DEG && distance < (air ? 750 : 950)) this.strafe(w);
  }

  private strafe(w: AIPlane) {
    if (w.gunCooldown > 0) return;
    w.gunCooldown = 0.14;
    const velocity = w.heading.clone();
    velocity.x += rand(-0.012, 0.012);
    velocity.y += rand(-0.012, 0.012);
    velocity.normalize().multiplyScalar(WEAPONS.cannon.speed);
    const muzzle = this.tmp.copy(w.position).addScaledVector(w.heading, 8);
    this.world.weapons.fireBullet(muzzle, velocity, WEAPONS.cannon.life, 2.5, "friendly", w);
    this.world.events.emit("sfx", { name: "enemyGun", position: w.position, gain: 0.5 });
  }

  private opportunityShot(w: AIPlane) {
    const cfg = AIRCRAFT.wingman;
    if (w.missileCooldown > 0 || w.aam <= 0) return;
    const enemy = this.world.hostiles.find(
      (h) =>
        h.alive &&
        h.position.distanceTo(w.position) < 1400 &&
        angleBetween(w.heading, this.tmp.subVectors(h.position, w.position)) < 18 * DEG,
    );
    if (!enemy) return;
    this.world.weapons.launch({
      kind: "aam", side: "friendly", owner: w, position: w.position, direction: w.heading, speed: w.speed + 30,
      target: { kind: "air", plane: enemy }, damage: cfg.aamDamage,
    });
    w.aam--;
    w.missileCooldown = cfg.fireCooldown * rand(1, 1.5);
    this.world.events.emit("sfx", { name: "missile", position: w.position });
  }

  private follow(w: AIPlane, index: number, dt: number) {
    const { world } = this;
    const cfg = AIRCRAFT.wingman;
    const leader = world.player.plane;
    const [x, y, z] = SLOTS[index];
    this.slot.set(x, y, z);
    if (w.state === "return") this.slot.set(x * 0.7, y + 12, z + 90);
    this.slot.applyQuaternion(this.frame).add(leader.position);
    this.slot.y = Math.max(this.slot.y, 14);
    const error = this.desired.subVectors(this.slot, w.position);
    const distance = error.length();
    const leaderSpeed = leader.velocity.length();

    if (leader.alive && distance < 170) {
      // Close in: match the leader's velocity and correct the remaining offset.
      error.multiplyScalar(1.6).clampLength(0, 95).add(leader.velocity);
      w.velocity.lerp(error, 1 - Math.exp(-3.2 * dt));
      w.position.addScaledVector(w.velocity, dt);
      w.speed = w.velocity.length();
      if (w.speed > 1) w.heading.copy(w.velocity).divideScalar(w.speed);
      lookQuat(w.heading, this.look).slerp(leader.quaternion, 0.85);
      w.quaternion.slerp(this.look, 1 - Math.exp(-7 * dt));
      w.bank = 0;
    } else {
      this.desired.addScaledVector(leader.velocity, clamp(distance / 300, 0.4, 1.6));
      const speed = clamp(leaderSpeed + distance * 0.32, cfg.minSpeed, cfg.maxSpeed);
      fly(w, avoid(world, w, this.desired), speed, cfg.turnRate * 1.25, cfg.accel * 1.4, dt);
    }
  }

  private separate(w: AIPlane, dt: number) {
    for (const other of this.world.friendlies) {
      if (other === w || !other.alive) continue;
      const d = this.tmp.subVectors(w.position, other.position);
      const length = d.length();
      if (length < 19 && length > 0.01) w.position.addScaledVector(d, ((19 - length) / length) * Math.min(1, 4 * dt));
    }
  }
}
