import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";
import { WEAPONS } from "../config";
import { rand, rotateTowards, segmentSphere } from "../core/math";
import type { Aircraft, Ship, Target, Zone } from "../entities";
import { box, merge, paint } from "../render/models/geo";
import { waveHeight } from "../render/Ocean";
import type { World } from "../World";

export type MissileKind = "aam" | "asm" | "bomb" | "sam" | "eaam";

export interface Flare {
  active: boolean;
  readonly position: Vector3;
  readonly velocity: Vector3;
  ttl: number;
}

export interface Missile {
  active: boolean;
  kind: MissileKind;
  side: "friendly" | "enemy";
  owner: Aircraft | null;
  readonly position: Vector3;
  readonly prev: Vector3;
  readonly dir: Vector3;
  speed: number;
  life: number;
  age: number;
  damage: number;
  trail: number;
  plane: Aircraft | null;
  strike: { ship: Ship; zone: Zone } | null;
  flare: Flare | null;
  readonly mesh: Mesh;
}

interface Bullet {
  active: boolean;
  readonly position: Vector3;
  readonly prev: Vector3;
  readonly velocity: Vector3;
  ttl: number;
  damage: number;
  side: "friendly" | "enemy";
  owner: Aircraft | null;
  /** Visual-only tracers (CIWS) never collide; their damage is rolled separately. */
  visual: boolean;
}

export interface LaunchOptions {
  kind: MissileKind;
  side: "friendly" | "enemy";
  owner: Aircraft | null;
  position: Vector3;
  direction: Vector3;
  speed: number;
  target: Target | null;
  damage?: number;
}

const CONFIG = { aam: WEAPONS.aam, asm: WEAPONS.asm, bomb: WEAPONS.bomb, sam: WEAPONS.sam, eaam: WEAPONS.enemyAam };
const MESH_SCALE: Record<MissileKind, number> = { aam: 1, asm: 1.7, bomb: 1, sam: 1.9, eaam: 1 };
const BULLETS = 500;
const MISSILES = 48;
const FLARES = 96;
const FORWARD = new Vector3(0, 0, 1);

/** Pooled bullets, missiles, bombs and countermeasures. */
export class Weapons {
  readonly missiles: Missile[] = [];
  private readonly bullets: Bullet[] = [];
  private readonly flares: Flare[] = [];
  private nextBullet = 0;
  private nextFlare = 0;

  private readonly tracerGeometry = new BoxGeometry(0.2, 0.2, 10);
  private readonly friendlyTracers: InstancedMesh;
  private readonly enemyTracers: InstancedMesh;
  private readonly missileGeometry;
  private readonly bombGeometry;
  private readonly missileMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.45 });

  private readonly aim = new Vector3();
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  private readonly quat = new Quaternion();
  private readonly matrix = new Matrix4();
  private readonly unit = new Vector3(1, 1, 1);

  constructor(private readonly world: World) {
    const tracer = (color: Color) => {
      const mesh = new InstancedMesh(this.tracerGeometry, new MeshBasicMaterial({ color }), BULLETS);
      mesh.frustumCulled = false;
      mesh.count = 0;
      world.root.add(mesh);
      return mesh;
    };
    this.friendlyTracers = tracer(new Color(5, 3.3, 1));
    this.enemyTracers = tracer(new Color(4.6, 1.1, 0.5));

    const tube = (radius: number, length: number, color: number) => {
      const g = new CylinderGeometry(radius, radius, length, 8);
      g.rotateX(Math.PI / 2);
      return paint(g, color);
    };
    const nose = new CylinderGeometry(0, 0.22, 0.7, 8);
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 0, 1.95);
    this.missileGeometry = merge([
      tube(0.22, 3.2, 0xdfe3e6),
      paint(nose, 0x8a3b30),
      box(1.3, 0.06, 0.6, 0, 0, -1.3, 0x3a4047),
      box(0.06, 1.3, 0.6, 0, 0, -1.3, 0x3a4047),
    ]);
    this.bombGeometry = merge([tube(0.45, 2.8, 0x3d4a3a), box(1.9, 0.08, 0.8, 0, 0, -1.2, 0x2a3026), box(0.08, 1.2, 0.8, 0, 0, -1.2, 0x2a3026)]);

    for (let i = 0; i < BULLETS; i++) {
      this.bullets.push({ active: false, position: new Vector3(), prev: new Vector3(), velocity: new Vector3(), ttl: 0, damage: 0, side: "friendly", owner: null, visual: false });
    }
    for (let i = 0; i < MISSILES; i++) {
      const mesh = new Mesh(this.missileGeometry, this.missileMaterial);
      mesh.visible = false;
      world.root.add(mesh);
      this.missiles.push({
        active: false, kind: "aam", side: "friendly", owner: null, position: new Vector3(), prev: new Vector3(), dir: new Vector3(),
        speed: 0, life: 0, age: 0, damage: 0, trail: 0, plane: null, strike: null, flare: null, mesh,
      });
    }
    for (let i = 0; i < FLARES; i++) this.flares.push({ active: false, position: new Vector3(), velocity: new Vector3(), ttl: 0 });
  }

  fireBullet(position: Vector3, velocity: Vector3, life: number, damage: number, side: "friendly" | "enemy", owner: Aircraft | null, visual = false) {
    const b = this.bullets[this.nextBullet];
    this.nextBullet = (this.nextBullet + 1) % BULLETS;
    b.active = true;
    b.position.copy(position);
    b.prev.copy(position);
    b.velocity.copy(velocity);
    b.ttl = life;
    b.damage = damage;
    b.side = side;
    b.owner = owner;
    b.visual = visual;
  }

  launch(o: LaunchOptions) {
    const m = this.missiles.find((x) => !x.active);
    if (!m) return null;
    const cfg = CONFIG[o.kind];
    m.active = true;
    m.kind = o.kind;
    m.side = o.side;
    m.owner = o.owner;
    m.position.copy(o.position);
    m.prev.copy(o.position);
    m.dir.copy(o.direction).normalize();
    m.speed = o.speed;
    m.life = cfg.life;
    m.age = 0;
    m.trail = 0;
    m.damage = o.damage ?? cfg.damage;
    m.plane = o.target?.kind === "air" ? o.target.plane : null;
    m.strike = o.target?.kind === "zone" ? { ship: o.target.ship, zone: o.target.zone } : null;
    m.flare = null;
    m.mesh.geometry = o.kind === "bomb" ? this.bombGeometry : this.missileGeometry;
    m.mesh.scale.setScalar(MESH_SCALE[o.kind]);
    m.mesh.position.copy(o.position);
    m.mesh.quaternion.setFromUnitVectors(FORWARD, m.dir);
    m.mesh.visible = true;
    return m;
  }

  /** Drop every guidance reference to a destroyed aircraft (enemy slots are reused). */
  forget(plane: Aircraft) {
    for (const m of this.missiles) if (m.plane === plane) m.plane = null;
  }

  count(kind: MissileKind) {
    let n = 0;
    for (const m of this.missiles) if (m.active && m.kind === kind) n++;
    return n;
  }

  /** Distance to the closest missile homing on `plane`, or Infinity. */
  nearestIncoming(plane: Aircraft) {
    let best = Infinity;
    for (const m of this.missiles) {
      if (m.active && m.plane === plane) best = Math.min(best, m.position.distanceTo(plane.position));
    }
    return best;
  }

  /** Release countermeasures; each homing missile nearby may be lured away. */
  dropFlares(owner: Aircraft, count: number) {
    const dropped: Flare[] = [];
    for (let i = 0; i < count; i++) {
      const f = this.flares[this.nextFlare];
      this.nextFlare = (this.nextFlare + 1) % FLARES;
      f.active = true;
      f.ttl = rand(2.4, 3.4);
      f.position.copy(owner.position);
      f.velocity.copy(owner.velocity).multiplyScalar(0.55);
      f.velocity.x += rand(-45, 45);
      f.velocity.y += rand(-30, 6);
      f.velocity.z += rand(-45, 45);
      dropped.push(f);
    }
    let decoyed = 0;
    for (const m of this.missiles) {
      if (!m.active || m.plane !== owner || m.position.distanceTo(owner.position) > 1700) continue;
      const chance = WEAPONS.flare.decoyChance * (m.kind === "sam" ? 0.9 : 1);
      if (Math.random() < chance) {
        m.plane = null;
        m.flare = dropped[Math.floor(Math.random() * dropped.length)];
        decoyed++;
      }
    }
    return decoyed;
  }

  /** Remove a missile with a small air burst (CIWS kill, timeout). */
  detonate(m: Missile, scale = 0.5) {
    m.active = false;
    m.mesh.visible = false;
    this.world.vfx.explosion(m.position, scale);
    this.world.events.emit("sfx", { name: "explosion", position: m.position, gain: 0.6 });
  }

  update(dt: number) {
    this.updateBullets(dt);
    this.updateMissiles(dt);
    for (const f of this.flares) {
      if (!f.active) continue;
      f.ttl -= dt;
      f.velocity.multiplyScalar(Math.exp(-0.9 * dt));
      f.velocity.y -= 14 * dt;
      f.position.addScaledVector(f.velocity, dt);
      if (f.ttl <= 0 || f.position.y < 0) f.active = false;
      else if (Math.random() < 0.55) this.world.vfx.flare(f.position);
    }
  }

  private updateBullets(dt: number) {
    const world = this.world;
    for (const b of this.bullets) {
      if (!b.active) continue;
      b.prev.copy(b.position);
      b.position.addScaledVector(b.velocity, dt);
      b.ttl -= dt;
      if (b.ttl <= 0) {
        b.active = false;
        continue;
      }
      if (b.position.y < 0) {
        b.active = false;
        if (Math.random() < 0.3) world.vfx.splash(this.tmp.set(b.position.x, 0, b.position.z), 0.35);
        continue;
      }
      if (b.visual) continue;
      const planes = b.side === "friendly" ? world.hostiles : world.friendlies;
      for (const p of planes) {
        if (!p.alive || !segmentSphere(b.prev, b.position, p.position, p.radius)) continue;
        world.vfx.spark(b.position);
        world.damagePlane(p, b.damage, b.owner);
        b.active = false;
        break;
      }
      if (!b.active || b.side !== "friendly") continue;
      for (const ship of world.ships) {
        if (ship.sunk) continue;
        const zone = world.naval.raycast(ship, b.prev, b.position);
        if (zone === null) continue;
        // Armour: cannon rounds are only a fraction as effective against ships.
        world.hitShip(ship, zone, b.damage * 0.4, b.owner === world.player.plane, b.position);
        b.active = false;
        break;
      }
    }
  }

  private updateMissiles(dt: number) {
    const world = this.world;
    for (const m of this.missiles) {
      if (!m.active) continue;
      const cfg = CONFIG[m.kind];
      m.age += dt;
      m.life -= dt;
      m.prev.copy(m.position);

      let aim: Vector3 | null = null;
      if (m.flare) {
        if (m.flare.active) aim = this.aim.copy(m.flare.position);
        else m.flare = null;
      } else if (m.plane) {
        if (!m.plane.alive) m.plane = null;
        else {
          const t = Math.min(2, m.position.distanceTo(m.plane.position) / Math.max(m.speed, 100));
          aim = this.aim.copy(m.plane.position).addScaledVector(m.plane.velocity, t * 0.85);
        }
      } else if (m.strike && !m.strike.ship.sunk) {
        const t = m.position.distanceTo(m.strike.zone.world) / Math.max(m.speed, 100);
        aim = this.aim.copy(m.strike.zone.world).addScaledVector(m.strike.ship.velocity, t);
      }

      // A surface-to-air missile loses guidance if the radar loses the player.
      if (m.kind === "sam" && m.plane === world.player.plane && m.age > 2.5 && world.defense.detection < 0.3) m.plane = null;

      if (m.kind === "bomb") m.speed = Math.min(cfg.speed, m.speed + Math.max(0, -m.dir.y) * 26 * dt);
      else m.speed = Math.min(cfg.speed, m.speed + cfg.accel * dt);

      const delay = m.kind === "sam" ? 0.6 : 0.22;
      if (aim && m.age > delay) {
        this.desired.subVectors(aim, m.position);
        const distance = this.desired.length();
        if (m.kind === "asm") {
          const flat = Math.hypot(this.desired.x, this.desired.z);
          if (flat > 600) {
            const step = 260 / flat;
            this.desired.set(this.desired.x * step, Math.max(WEAPONS.asm.skimAltitude - m.position.y, -110), this.desired.z * step);
          }
        }
        this.desired.normalize();
        // Air-to-air weapons that have flown past their target give up.
        if ((m.plane || m.flare) && distance < 160 && this.desired.dot(m.dir) < 0) {
          m.plane = null;
          m.flare = null;
          m.life = Math.min(m.life, 0.5);
        } else {
          rotateTowards(m.dir, this.desired, cfg.turnRate * dt);
        }
      } else if (!aim && m.kind === "bomb") {
        m.dir.y -= dt * 0.6;
        m.dir.normalize();
      }
      m.position.addScaledVector(m.dir, m.speed * dt);

      if (m.kind !== "bomb") {
        this.tmp.copy(m.prev).addScaledVector(m.dir, -2.2 * MESH_SCALE[m.kind]);
        world.vfx.exhaust(this.tmp, MESH_SCALE[m.kind]);
        m.trail += m.speed * dt;
        while (m.trail > 9) {
          m.trail -= 9;
          this.tmp.lerpVectors(m.position, m.prev, m.trail / Math.max(1, m.speed * dt)).addScaledVector(m.dir, -3);
          world.vfx.trail(this.tmp, m.kind === "sam" ? 1.5 : 1);
        }
      }

      this.collide(m);
      if (!m.active) continue;
      if (m.position.y <= waveHeight(m.position.x, m.position.z, world.time) * 0.5) {
        m.active = false;
        m.mesh.visible = false;
        world.vfx.splash(this.tmp.set(m.position.x, 0, m.position.z), m.kind === "aam" || m.kind === "eaam" ? 1 : 2);
        world.events.emit("sfx", { name: "splash", position: m.position });
      } else if (m.life <= 0) {
        this.detonate(m);
      }
    }
  }

  private collide(m: Missile) {
    const world = this.world;
    const cfg = CONFIG[m.kind];
    if (m.flare && m.flare.active && m.position.distanceTo(m.flare.position) < 16) {
      this.detonate(m);
      return;
    }
    if (m.side === "enemy" || m.kind === "aam") {
      const planes = m.side === "friendly" ? world.hostiles : world.friendlies;
      for (const p of planes) {
        if (!p.alive || !segmentSphere(m.prev, m.position, p.position, cfg.proximity)) continue;
        const damage = m.side === "enemy" ? m.damage * world.level.enemyDamage : m.damage;
        this.detonate(m, 0.9);
        world.damagePlane(p, damage, m.owner);
        return;
      }
      return;
    }
    const byPlayer = m.owner === world.player.plane;
    const strike = m.strike;
    const nearZone = strike ? m.position.distanceTo(strike.zone.world) : Infinity;
    if (strike && !strike.ship.sunk && strike.zone.state.type !== "hull" && nearZone < strike.zone.radius * 0.5 + 4) {
      this.strikeShip(m, strike.ship, strike.zone.state.id, byPlayer);
      return;
    }
    for (const ship of world.ships) {
      if (ship.sunk) continue;
      let zone = world.naval.raycast(ship, m.prev, m.position);
      if (zone === null) continue;
      // Guided weapons that reach the hull next to their aim point count as a hit on it.
      if (strike?.ship === ship && nearZone < strike.zone.radius + 22) zone = strike.zone.state.id;
      this.strikeShip(m, ship, zone, byPlayer);
      return;
    }
  }

  private strikeShip(m: Missile, ship: Ship, zone: string, byPlayer: boolean) {
    m.active = false;
    m.mesh.visible = false;
    this.world.hitShip(ship, zone, m.damage, byPlayer, m.position);
  }

  /** `eye` is the camera position: rounds passing right by it are not drawn. */
  sync(alpha: number, eye?: Vector3) {
    let friendly = 0;
    let enemy = 0;
    for (const b of this.bullets) {
      if (!b.active) continue;
      this.tmp.lerpVectors(b.prev, b.position, alpha);
      if (eye && this.tmp.distanceToSquared(eye) < 18 * 18) continue;
      this.quat.setFromUnitVectors(FORWARD, this.desired.copy(b.velocity).normalize());
      this.matrix.compose(this.tmp, this.quat, this.unit);
      if (b.side === "friendly") this.friendlyTracers.setMatrixAt(friendly++, this.matrix);
      else this.enemyTracers.setMatrixAt(enemy++, this.matrix);
    }
    this.friendlyTracers.count = friendly;
    this.enemyTracers.count = enemy;
    this.friendlyTracers.instanceMatrix.needsUpdate = true;
    this.enemyTracers.instanceMatrix.needsUpdate = true;
    for (const m of this.missiles) {
      if (!m.active) continue;
      m.mesh.position.lerpVectors(m.prev, m.position, alpha);
      m.mesh.quaternion.setFromUnitVectors(FORWARD, m.dir);
    }
  }

  dispose() {
    for (const mesh of [this.friendlyTracers, this.enemyTracers]) {
      (mesh.material as MeshBasicMaterial).dispose();
      mesh.dispose();
    }
    this.tracerGeometry.dispose();
    this.missileGeometry.dispose();
    this.bombGeometry.dispose();
    this.missileMaterial.dispose();
  }
}
