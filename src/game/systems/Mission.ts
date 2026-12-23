import { Vector3 } from "three";
import { forwardOf } from "../core/math";
import { ZONE_LABEL, type Ship, type Target } from "../entities";
import { POINTS, award, createScore, finalizeScore, tickCombo, type Rank, type ScoreLine } from "../logic/scoring";
import { checkCone } from "../logic/targeting";
import type { Objective, ZoneType } from "../types";
import type { World } from "../World";

export interface MissionResult {
  success: boolean;
  level: number;
  name: string;
  total: number;
  rank: Rank;
  lines: ScoreLine[];
  stats: { time: number; airKills: number; shipsSunk: number; zones: number; wingmen: number };
}

export interface ObjectiveState {
  def: Objective;
  progress: number;
}

export const SCAN_RANGE = 1800;

/** Objectives, scoring and win/lose conditions. */
export class Mission {
  readonly objectives: ObjectiveState[];
  readonly score = createScore();
  state: "active" | "success" | "failed" = "active";
  elapsed = 0;
  endTimer = 0;
  airKills = 0;
  shipsSunk = 0;
  zonesDestroyed = 0;
  missilesFired = 0;
  scanning: Ship | null = null;
  private readonly fwd = new Vector3();

  constructor(private readonly world: World) {
    this.objectives = world.level.objectives.map((def) => ({ def, progress: 0 }));
  }

  isDone({ def, progress }: ObjectiveState) {
    if (progress >= def.count) return true;
    // "Shoot down N" also completes if the enemy has nothing left to send up.
    return def.type === "air" && this.world.interceptors.exhausted && this.world.interceptors.aliveCount === 0;
  }

  private addScore(label: string, base: number, byPlayer: boolean, chain = true) {
    if (this.world.options.mode !== "mission" || this.state !== "active" || base <= 0) return;
    const points = award(this.score, base, byPlayer ? 1 : 0.5, chain);
    this.world.events.emit("score", { label: byPlayer ? label : `${label} (ASSIST)`, points });
    this.world.events.emit("sfx", { name: "score" });
  }

  onAirKill(byPlayer: boolean) {
    this.airKills++;
    for (const o of this.objectives) if (o.def.type === "air") o.progress++;
    this.addScore("FIGHTER DOWN", POINTS.interceptor, byPlayer);
    const airObj = this.objectives.find((o) => o.def.type === "air");
    const deckObj = this.objectives.find((o) => o.def.type === "zone" && o.def.zone === "deck");
    if (airObj && deckObj && this.isDone(airObj) && !this.isDone(deckObj) && airObj.progress === airObj.def.count) {
      this.world.events.emit("radio", { from: "OVERLORD", text: "Fighters down! Crater the carrier deck to finish this.", tone: "good" });
    }
  }

  private countZone(ship: Ship, zone: ZoneType) {
    for (const o of this.objectives) {
      if (o.def.type === "zone" && o.def.zone === zone && (!o.def.ship || o.def.ship === ship.classId)) o.progress++;
    }
  }

  get isRadarMission() {
    return this.objectives.some((o) => o.def.type === "zone" && o.def.zone === "radar");
  }

  get isDeckStrikeMission() {
    return this.objectives.some((o) => o.def.type === "zone" && o.def.zone === "deck");
  }

  get isCrippleMission() {
    return (
      this.objectives.some((o) => o.def.type === "zone" && o.def.zone === "hangar") &&
      this.objectives.some((o) => o.def.type === "zone" && o.def.zone === "engines")
    );
  }

  get isCarrierSinkMission() {
    return this.objectives.some((o) => o.def.type === "sink" && o.def.ships.includes("carrier"));
  }

  onZoneDestroyed(ship: Ship, zone: ZoneType, byPlayer: boolean) {
    this.zonesDestroyed++;
    this.countZone(ship, zone);
    this.addScore(`${ZONE_LABEL[zone]} DESTROYED`, POINTS[zone], byPlayer);
    if (this.isCrippleMission && ship.classId === "carrier" && (zone === "radar" || zone === "hangar" || zone === "engines")) {
      const remaining = this.objectives.filter((o) => !this.isDone(o)).length;
      const effect =
        zone === "radar"
          ? "radar dark — network degraded"
          : zone === "hangar"
            ? "hangar gutted — fires on board"
            : "engines knocked out — she's adrift";
      this.world.events.emit("notice", { text: `${ZONE_LABEL[zone]} OUT · ${ship.name}`, tone: "good" });
      this.world.events.emit("radio", {
        from: "OVERLORD",
        text: remaining === 0 ? `${ship.name} ${effect}! All targets crippled.` : `${ship.name} ${effect}. ${remaining} subsystem${remaining === 1 ? "" : "s"} left.`,
        tone: "good",
      });
    } else if (this.isCarrierSinkMission && ship.classId === "carrier" && (zone === "deck" || zone === "radar" || zone === "ciws" || zone === "engines")) {
      const effect =
        zone === "deck"
          ? "deck cratered — no more launches"
          : zone === "radar"
            ? "radar out — network weakened"
            : zone === "ciws"
              ? "point defense down"
              : "engines dead — she cannot maneuver";
      this.world.events.emit("notice", { text: `${ZONE_LABEL[zone]} OUT · ${ship.name}`, tone: "good" });
      this.world.events.emit("radio", { from: "OVERLORD", text: `${ship.name} ${effect}. Keep hammering her!`, tone: "good" });
    } else if (zone === "radar" && this.isRadarMission) {
      const obj = this.objectives.find((o) => o.def.type === "zone" && o.def.zone === "radar");
      const remaining = obj ? Math.max(0, obj.def.count - obj.progress) : 0;
      const callout =
        remaining === 0
          ? `${ship.name} radar dark! Picket line blinded — great strike.`
          : `${ship.name} radar is out! ${remaining} mast${remaining === 1 ? "" : "s"} left.`;
      this.world.events.emit("notice", { text: `RADAR DARK · ${ship.name}`, tone: "good" });
      this.world.events.emit("radio", { from: "OVERLORD", text: callout, tone: "good" });
    } else if (zone === "deck" && this.isDeckStrikeMission) {
      const airObj = this.objectives.find((o) => o.def.type === "air");
      const left = airObj && !this.isDone(airObj) ? Math.max(0, airObj.def.count - airObj.progress) : 0;
      this.world.events.emit("notice", { text: `DECK CRATERED · ${ship.name}`, tone: "good" });
      const callout =
        left > 0
          ? `${ship.name} flight deck cratered — launches halted! Splash ${left} more fighter${left === 1 ? "" : "s"}.`
          : `${ship.name} flight deck cratered and skies cleared!`;
      this.world.events.emit("radio", { from: "OVERLORD", text: callout, tone: "good" });
    }
  }

  get isEscortSinkMission() {
    return this.objectives.some((o) => o.def.type === "sink" && !o.def.ships.includes("carrier"));
  }

  onShipSunk(ship: Ship, byPlayer: boolean) {
    this.shipsSunk++;
    // Systems that go down with the ship still count toward objectives.
    for (const z of ship.zones) if (z.state.type !== "hull" && z.state.hp > 0) this.countZone(ship, z.state.type);
    for (const o of this.objectives) {
      if (o.def.type === "sink" && o.def.ships.includes(ship.classId)) o.progress++;
      if (o.def.type === "scan" && !ship.scanned) o.progress++;
    }
    this.addScore(`${ship.name} SUNK`, POINTS[ship.classId], byPlayer);
    if (this.isCarrierSinkMission && ship.classId === "carrier") {
      this.world.events.emit("notice", { text: `CARRIER SUNK · ${ship.name}`, tone: "good" });
      this.world.events.emit("radio", {
        from: "OVERLORD",
        text: `${ship.name} is breaking apart! Strike group defeated — outstanding flying, Wraith!`,
        tone: "good",
      });
      return;
    }
    const escortObj = this.objectives.find((o) => o.def.type === "sink" && !o.def.ships.includes("carrier") && o.def.ships.includes(ship.classId));
    if (escortObj && escortObj.def.type === "sink") {
      const remaining = Math.max(0, escortObj.def.count - escortObj.progress);
      this.world.events.emit("notice", { text: `ESCORT SUNK · ${ship.name}`, tone: "good" });
      const callout =
        remaining === 0
          ? `${ship.name} down! Carrier screen broken — corridor is open.`
          : `${ship.name} is sinking! ${remaining} escort${remaining === 1 ? "" : "s"} left — press the salvo.`;
      this.world.events.emit("radio", { from: "OVERLORD", text: callout, tone: "good" });
    }
  }

  onDecoy(count: number) {
    this.addScore("MISSILE DEFEATED", POINTS.decoy * count, true, false);
  }

  fail() {
    if (this.state === "active") this.state = "failed";
  }

  update(dt: number) {
    if (this.state !== "active") {
      this.endTimer += dt;
      return;
    }
    this.elapsed += dt;
    tickCombo(this.score, dt);
    this.updateScan(dt);
    if (this.objectives.length && this.objectives.every((o) => this.isDone(o))) {
      this.state = "success";
      this.world.events.emit("radio", { from: "OVERLORD", text: "Objectives complete. Outstanding work, Wraith.", tone: "good" });
    }
  }

  get isScanMission() {
    return this.objectives.some((o) => o.def.type === "scan");
  }

  private updateScan(dt: number) {
    this.scanning = null;
    if (!this.isScanMission) return;
    const player = this.world.player.plane;
    if (!player.alive) return;
    forwardOf(player.quaternion, this.fwd);
    let best: Ship | null = null;
    let angle = Infinity;
    for (const ship of this.world.ships) {
      if (ship.scanned || ship.sunk) continue;
      const c = checkCone(player.position, this.fwd, ship.position, 24, SCAN_RANGE);
      if (c.inside && c.angle < angle) {
        best = ship;
        angle = c.angle;
      }
    }
    for (const ship of this.world.ships) {
      if (ship !== best && !ship.scanned) ship.scan = Math.max(0, ship.scan - dt * 0.12);
    }
    if (!best) return;
    this.scanning = best;
    best.scan = Math.min(1, best.scan + dt / 4);
    if (best.scan >= 1) {
      best.scanned = true;
      for (const o of this.objectives) if (o.def.type === "scan") o.progress++;
      const scanObj = this.objectives.find((o) => o.def.type === "scan");
      const remaining = scanObj ? Math.max(0, scanObj.def.count - scanObj.progress) : 0;
      const ghost = !this.world.defense.everTracked;
      this.addScore(`${best.name} SCANNED`, POINTS.scan, true, false);
      this.world.events.emit("notice", { text: ghost ? `SILENT SCAN · ${best.name}` : `SCAN COMPLETE · ${best.name}`, tone: "good" });
      const callout =
        remaining === 0
          ? ghost
            ? `Clean sweep on ${best.name}. Ghost package complete!`
            : `Full imagery captured on ${best.name}. Disengage now!`
          : remaining === 1
            ? `${best.name} logged. One hull left — hold steady.`
            : `Good imagery on ${best.name}. ${remaining} hulls remaining.`;
      this.world.events.emit("radio", { from: "OVERLORD", text: callout, tone: "good" });
    }
  }

  /** How strongly auto-targeting should favour this target. */
  priority(target: Target, distance: number) {
    let p = 0;
    for (const o of this.objectives) {
      if (this.isDone(o)) continue;
      const def = o.def;
      if (target.kind === "air") {
        if (def.type === "air") p = Math.max(p, 0.7);
        continue;
      }
      const type = target.zone.state.type;
      if (def.type === "zone" && def.zone === type && (!def.ship || def.ship === target.ship.classId)) p = 1;
      if (def.type === "sink" && def.ships.includes(target.ship.classId)) p = Math.max(p, type === "hull" ? 0.75 : 0.6);
      if (def.type === "scan" && type === "hull" && !target.ship.scanned) p = Math.max(p, 0.8);
    }
    if (target.kind === "zone" && p === 0) p = target.zone.state.type === "hull" ? -0.7 : -0.35;
    if (target.kind === "air" && distance < 2600) p += 0.55;
    return p;
  }

  result(): MissionResult {
    const { world } = this;
    const level = world.level;
    const success = this.state === "success";
    const player = world.player.plane;
    const wingmen = world.wingmen.aliveCount;
    const final = finalizeScore({
      success,
      combat: this.score.total,
      level: world.options.levelNumber,
      time: this.elapsed,
      parTime: level.parTime,
      par: level.par,
      hull: Math.max(0, player.hp / player.maxHp),
      wingmen,
      ghost: level.fleet.length > 0 && !world.defense.everTracked,
      difficulty: world.options.scoreMultiplier,
    });
    return {
      success,
      level: world.options.levelNumber,
      name: level.name,
      ...final,
      stats: { time: this.elapsed, airKills: this.airKills, shipsSunk: this.shipsSunk, zones: this.zonesDestroyed, wingmen },
    };
  }
}
