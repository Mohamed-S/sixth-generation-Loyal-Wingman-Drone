import { Euler, Quaternion, Vector3, type Color } from "three";
import { SHIPS } from "../config";
import { UP, clamp, damp, rand, segmentBox, segmentSphere } from "../core/math";
import { Ship, type Zone } from "../entities";
import { createShipHealth, isOnline } from "../logic/damage";
import { Wake, createWakeMaterial } from "../render/Wakes";
import type { ShipClassId } from "../types";
import type { World } from "../World";

const WAYPOINTS = [[0, -1900], [1800, -400], [200, 1000], [-1700, -500]];
/** Escort stations relative to the lead ship: [right, back]. */
const STATIONS = [[-540, -160], [540, -40], [60, -740], [-80, 720]];
const NAMES: Record<ShipClassId, string[]> = {
  carrier: ["TIANLONG"],
  destroyer: ["HAILANG", "LEIYU"],
  frigate: ["BAIHE", "XUEYAN"],
};

/** Carrier group: waypoint sailing, station keeping, sinking, wakes and hit tests. */
export class Naval {
  readonly ships: Ship[] = [];
  private readonly wakeMaterial;
  private waypoint = 1;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly attitude = new Quaternion();
  private readonly euler = new Euler();

  constructor(private readonly world: World) {
    this.wakeMaterial = createWakeMaterial(world.options.noise);
    const [start, next] = WAYPOINTS;
    const heading = Math.atan2(next[0] - start[0], -(next[1] - start[1]));
    const used: Partial<Record<ShipClassId, number>> = {};

    world.level.fleet.forEach((classId, index) => {
      const cls = SHIPS[classId];
      const n = used[classId] ?? 0;
      used[classId] = n + 1;
      const health = createShipHealth(cls.hull, cls.zones);
      const zones: Zone[] = health.zones.map((state, i) => ({
        state,
        local: new Vector3().fromArray(cls.zones[i].pos),
        world: new Vector3(),
        radius: cls.zones[i].radius,
      }));
      zones.push({
        state: { id: "hull", type: "hull", hp: cls.hull, maxHp: cls.hull },
        local: new Vector3(0, cls.deck * 0.65, 0),
        world: new Vector3(),
        radius: cls.beam,
      });
      const model = world.options.ships.create(classId);
      const time = world.options.levelNumber;
      model.lights.visible = time > 0 && (world.level.timeOfDay === "night" || world.level.timeOfDay === "dusk");
      const wake = new Wake(this.wakeMaterial, cls.beam);
      const namePool = world.level.phantomTide
        ? { carrier: ["HAI FENG"], destroyer: ["ESCORT 1", "ESCORT 2"], frigate: ["ESCORT 3", "ESCORT 4"] }
        : NAMES;
      const ship = new Ship(classId, namePool[classId][n % namePool[classId].length], cls, health, zones, model, wake);
      ship.heading = heading;
      ship.speed = cls.speed;
      ship.samCooldown = rand(2, 7);
      ship.position.set(start[0], 0, start[1]);
      if (index > 0) this.station(ship.position, heading, STATIONS[(index - 1) % STATIONS.length]);
      world.root.add(model.group, wake.mesh);
      this.ships.push(ship);
    });
    // Settle transforms and lay down an initial wake.
    this.update(0);
    for (const ship of this.ships) {
      ship.savePrevious();
      ship.syncVisual(1);
    }
  }

  setFog(color: Color, density: number) {
    this.wakeMaterial.uniforms.uFogColor.value.copy(color);
    this.wakeMaterial.uniforms.uFogDensity.value = density;
  }

  private station(out: Vector3, heading: number, [right, back]: number[]) {
    const s = Math.sin(heading);
    const c = Math.cos(heading);
    out.x += c * right - s * back;
    out.z += s * right + c * back;
    return out;
  }

  update(dt: number) {
    const lead = this.ships[0];
    const { time } = this.world;
    this.ships.forEach((ship, i) => {
      const engines = isOnline(ship.health, "engines") && !ship.sunk;
      let desired = ship.heading;
      let speed = engines ? ship.cls.speed : 0;
      if (i === 0) {
        const [wx, wz] = WAYPOINTS[this.waypoint];
        if (Math.hypot(wx - ship.position.x, wz - ship.position.z) < 260) this.waypoint = (this.waypoint + 1) % WAYPOINTS.length;
        desired = Math.atan2(wx - ship.position.x, -(wz - ship.position.z));
      } else {
        const slot = this.station(this.tmp.copy(lead.position), lead.heading, STATIONS[(i - 1) % STATIONS.length]);
        const dx = slot.x - ship.position.x;
        const dz = slot.z - ship.position.z;
        desired = Math.atan2(dx + Math.sin(lead.heading) * 280, -(dz - Math.cos(lead.heading) * 280));
        const behind = dx * Math.sin(ship.heading) - dz * Math.cos(ship.heading);
        if (engines) speed = clamp(lead.speed + behind * 0.04, 5, ship.cls.speed * 1.5);
      }
      if (engines) {
        const turn = Math.atan2(Math.sin(desired - ship.heading), Math.cos(desired - ship.heading));
        const rate = ship.classId === "carrier" ? 0.022 : 0.05;
        ship.heading += clamp(turn, -rate * dt, rate * dt);
        if (dt > 0) ship.speed = damp(ship.speed, speed, 0.2, dt);
      } else {
        ship.speed = damp(ship.speed, 0, 0.12, dt);
      }
      ship.velocity.set(Math.sin(ship.heading) * ship.speed, 0, -Math.cos(ship.heading) * ship.speed);
      ship.position.addScaledVector(ship.velocity, dt);

      let roll = Math.sin(time * 0.5 + i * 2) * 0.006;
      let pitch = 0;
      let heave = Math.sin(time * 0.65 + i) * 0.25;
      if (ship.sunk) {
        ship.sinkTime = Math.max(0, ship.sinkTime) + dt;
        const s = ship.sinkTime;
        roll += Math.min(0.55, s * 0.022) * (i % 2 ? -1 : 1);
        pitch = Math.min(0.15, s * 0.006);
        heave -= Math.pow(s, 1.35) * 0.36;
        if (s > 34) {
          ship.model.group.visible = false;
          ship.wake.mesh.visible = false;
        }
      }
      if (ship.customRoll !== null) roll = ship.customRoll;
      if (ship.customHeave !== null) heave = ship.customHeave;
      ship.position.y = heave;
      ship.quaternion.setFromAxisAngle(UP, -ship.heading).multiply(this.attitude.setFromEuler(this.euler.set(pitch, 0, roll)));
      ship.updateZones();

      if (!ship.sunk && isOnline(ship.health, "radar")) ship.model.radar.rotation.y += dt * 1.9;
      this.tmp.set(-Math.sin(ship.heading), 0, Math.cos(ship.heading)).multiplyScalar(ship.cls.length * 0.47).add(ship.position);
      this.tmp2.set(Math.cos(ship.heading), 0, Math.sin(ship.heading));
      ship.wake.update(dt, time, this.tmp, this.tmp2, ship.speed);
      this.smoke(ship, dt);
    });
  }

  private smoke(ship: Ship, dt: number) {
    ship.smokeTimer -= dt;
    if (ship.smokeTimer > 0 || dt <= 0) return;
    ship.smokeTimer = 0.17;
    const { vfx } = this.world;
    const big = ship.classId === "carrier" ? 2 : 1.25;
    if (ship.sunk) {
      if (ship.sinkTime > 30) return;
      for (let i = 0; i < 2; i++) {
        ship.toWorld([rand(-6, 6), ship.cls.deck, rand(-0.4, 0.4) * ship.cls.length], this.a);
        this.a.y = Math.max(this.a.y, 2);
        vfx.smoke(this.a, big * 1.2, Math.random() < 0.6);
      }
      return;
    }
    for (const z of ship.zones) {
      if (z.state.type === "hull" || z.state.hp > 0) continue;
      this.a.copy(z.world);
      this.a.y = Math.max(this.a.y, ship.cls.deck + 1);
      vfx.smoke(this.a, big, Math.random() < 0.7);
    }
    if (ship.health.hull < ship.health.maxHull * 0.55) {
      ship.toWorld([0, ship.cls.deck + 1, ship.cls.length * 0.12], this.a);
      vfx.smoke(this.a, big, ship.health.hull < ship.health.maxHull * 0.25);
    }
  }

  /** Id of the zone (or "hull") the segment p0->p1 passes through, else null. */
  raycast(ship: Ship, p0: Vector3, p1: Vector3): string | null {
    const reach = ship.cls.length * 0.5 + 60;
    if (p1.y > 100 || Math.abs(p1.x - ship.position.x) > reach || Math.abs(p1.z - ship.position.z) > reach) return null;
    ship.toLocal(p0, this.a);
    ship.toLocal(p1, this.b);
    for (const z of ship.zones) {
      if (z.state.type !== "hull" && z.state.hp > 0 && segmentSphere(this.a, this.b, z.local, z.radius * 0.7)) return z.state.id;
    }
    return ship.cls.boxes.some((box) => segmentBox(this.a, this.b, box.c, box.s)) ? "hull" : null;
  }

  dispose() {
    this.ships.forEach((s) => s.wake.dispose());
    this.wakeMaterial.dispose();
  }
}
