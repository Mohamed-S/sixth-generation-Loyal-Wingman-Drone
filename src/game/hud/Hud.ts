import { Vector3, type PerspectiveCamera } from "three";
import { WEAPONS } from "../config";
import type { Tone } from "../core/events";
import { DEG, clamp, forwardOf, headingDeg, leadPoint } from "../core/math";
import { targetHealth, targetLabel, targetPosition, targetVelocity, type Ship, type Target } from "../entities";
import { ISLANDS } from "../render/Islands";
import { SCAN_RANGE } from "../systems/Mission";
import type { World } from "../World";

export interface HudOptions {
  color: "green" | "amber" | "cyan";
  scale: number;
  touch: boolean;
  /** Cockpit view: keep bottom-centre readouts above the instrument panel. */
  cockpit: boolean;
  dt: number;
}

const COLORS = { green: "#8dffc8", amber: "#ffd583", cyan: "#9aeaff" };
const RED = "#ff5c6e";
const AMBER = "#ffc23d";
const BLUE = "#63cfff";
const WHITE = "#eef6ff";
const RADAR_RANGE = 6000;

const km = (m: number) => `${(m / 1000).toFixed(1)}km`;
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Everything that changes every frame is drawn here on a 2D canvas, not in React. */
export class Hud {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private s = 1;
  private color = COLORS.green;
  private time = 0;
  private popups: { text: string; age: number }[] = [];
  private messages: { from: string; text: string; tone: Tone; age: number }[] = [];
  private note: { text: string; tone: Tone; age: number } | null = null;
  private readonly v = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly fwd = new Vector3();
  /** Screen positions of labels drawn this frame, used to avoid overlaps. */
  private labels: { x: number; y: number }[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
  }

  resize(width: number, height: number, dpr: number) {
    this.w = width;
    this.h = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  reset() {
    this.popups = [];
    this.messages = [];
    this.note = null;
  }

  score(label: string, points: number) {
    this.popups.unshift({ text: `+${points}  ${label}`, age: 0 });
    this.popups.length = Math.min(this.popups.length, 4);
  }

  radio(from: string, text: string, tone: Tone = "info") {
    if (this.messages.some((m) => m.text === text && m.from === from)) return;
    this.messages.push({ from, text, tone, age: 0 });
    if (this.messages.length > 3) this.messages.shift();
  }

  notice(text: string, tone: Tone = "info") {
    this.note = { text, tone, age: 0 };
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private font(size: number, weight = 600) {
    this.ctx.font = `${weight} ${Math.round(size * this.s)}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  }

  private text(value: string, x: number, y: number, color: string, align: CanvasTextAlign = "left", size = 13, weight = 600) {
    const { ctx } = this;
    this.font(size, weight);
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(2,10,20,0.55)";
    ctx.strokeText(value, x, y);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  private line(points: number[], color: string, width = 1.5) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  private circle(x: number, y: number, r: number, color: string, width = 1.5, end = Math.PI * 2) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + end);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  private bar(x: number, y: number, w: number, h: number, value: number, color: string) {
    const { ctx } = this;
    ctx.fillStyle = "rgba(2,12,22,0.55)";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * clamp(value, 0, 1), h);
  }

  private panel(x: number, y: number, w: number, h: number) {
    this.ctx.fillStyle = "rgba(3,14,26,0.38)";
    this.ctx.fillRect(x, y, w, h);
  }

  private project(p: Vector3, camera: PerspectiveCamera) {
    this.v.copy(p).applyMatrix4(camera.matrixWorldInverse);
    const behind = this.v.z > -1;
    const cx = this.v.x;
    const cy = this.v.y;
    this.v.applyMatrix4(camera.projectionMatrix);
    const x = (this.v.x * 0.5 + 0.5) * this.w;
    const y = (0.5 - this.v.y * 0.5) * this.h;
    return { x, y, behind, cx, cy, on: !behind && x > 0 && x < this.w && y > 0 && y < this.h };
  }

  draw(world: World, camera: PerspectiveCamera, o: HudOptions) {
    const { ctx } = this;
    this.clear();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.time += o.dt;
    this.s = clamp(Math.min(this.w, this.h) / 760, 0.66, 1.3) * o.scale;
    this.color = COLORS[o.color];
    ctx.lineCap = "round";
    camera.updateMatrixWorld();

    const playing = world.player.plane.alive && world.mission.state === "active";
    if (playing) {
      this.pitchLadder(world, camera);
      this.boresight(world, camera);
      this.contacts(world, camera);
      this.headingTape(world, o);
      this.flightData(world);
      this.threats(world, camera, o);
      if (world.level.radarRange > 0) this.stealth(world, o);
      if (world.mission.scanning) this.scanBar(world.mission.scanning);
    }
    this.scoreBlock(world);
    this.radar(world, o);
    this.status(world, o);
    this.wingmen(world, camera, o);
    this.feed(o);
    this.banner(world);
  }

  private scoreBlock(world: World) {
    const s = this.s;
    const x = 14 * s;
    const { mission, level, options } = world;
    if (options.mode === "free") {
      this.text("FREE FLIGHT", x, 22 * s, this.color, "left", 18, 800);
      this.text("No threats - enjoy the sea and sky", x, 44 * s, WHITE, "left", 11);
      return;
    }
    this.text("SCORE", x, 16 * s, this.color, "left", 10);
    this.text(mission.score.total.toLocaleString("en-US"), x, 38 * s, WHITE, "left", 26, 800);
    if (mission.score.combo > 1) {
      this.text(`x${mission.score.combo}`, x + 130 * s, 36 * s, AMBER, "left", 17, 800);
      this.bar(x + 130 * s, 48 * s, 36 * s, 3 * s, mission.score.comboTimer / 10, AMBER);
    }
    this.text(`L${options.levelNumber} ${level.name.toUpperCase()}  ${clock(mission.elapsed)}`, x, 62 * s, this.color, "left", 11);
    mission.objectives.forEach((objective, i) => {
      const done = mission.isDone(objective);
      const y = (82 + i * 17) * s;
      const count = `${Math.min(objective.progress, objective.def.count)}/${objective.def.count}`;
      this.text(`${done ? "✔" : "◇"} ${objective.def.label} ${count}`, x, y, done ? "#7dff9a" : WHITE, "left", 11);
    });
  }

  private headingTape(world: World, o: HudOptions) {
    const { ctx } = this;
    const s = this.s;
    const cx = this.w / 2;
    // On narrow screens the tape sits below the score block.
    const y = (this.w < 640 ? 150 : 30) * s;
    const half = Math.min(150 * s, this.w * 0.2);
    const heading = headingDeg(forwardOf(world.player.plane.quaternion, this.fwd));
    const perDegree = (half * 2) / 80;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - half, y - 20 * s, half * 2, 40 * s);
    ctx.clip();
    const start = Math.floor((heading - 45) / 10) * 10;
    for (let d = start; d <= heading + 45; d += 5) {
      const x = cx + (d - heading) * perDegree;
      const major = d % 30 === 0;
      this.line([x, y + 2 * s, x, y + (major ? 11 : 7) * s], this.color, major ? 1.6 : 1);
      if (major) {
        const n = ((d % 360) + 360) % 360;
        this.text({ 0: "N", 90: "E", 180: "S", 270: "W" }[n] ?? String(n).padStart(3, "0"), x, y - 8 * s, this.color, "center", 11);
      }
    }
    ctx.restore();
    this.line([cx, y + 13 * s, cx - 5 * s, y + 20 * s, cx + 5 * s, y + 20 * s, cx, y + 13 * s], this.color);
    this.text(String(Math.round(heading) % 360).padStart(3, "0"), cx, y + (o.touch ? 30 : 32) * s, WHITE, "center", 12, 700);
  }

  private flightData(world: World) {
    const s = this.s;
    const { flight } = world.player;
    const cy = this.h * 0.47;
    const offset = Math.min(250 * s, this.w * 0.37);
    const lx = this.w / 2 - offset;
    const rx = this.w / 2 + offset;
    const box = (x: number, label: string, value: string) => {
      this.panel(x - 40 * s, cy - 14 * s, 80 * s, 28 * s);
      this.line([x - 40 * s, cy - 14 * s, x + 40 * s, cy - 14 * s], this.color, 1);
      this.line([x - 40 * s, cy + 14 * s, x + 40 * s, cy + 14 * s], this.color, 1);
      this.text(value, x, cy + 1, WHITE, "center", 17, 800);
      this.text(label, x, cy - 24 * s, this.color, "center", 10);
    };
    box(lx, "SPD KT", String(Math.round(flight.speed * 1.944)));
    box(rx, "ALT FT", Math.round(world.player.plane.position.y * 3.281).toLocaleString("en-US"));

    // Throttle gauge.
    const bx = lx - 52 * s;
    this.bar(bx, cy - 30 * s, 6 * s, 60 * s, 0, this.color);
    const t = flight.afterburner ? 1 : flight.throttle;
    this.ctx.fillStyle = flight.afterburner ? AMBER : this.color;
    this.ctx.fillRect(bx, cy + 30 * s - 60 * s * t, 6 * s, 60 * s * t);
    this.text(flight.afterburner ? "AB" : `${Math.round(flight.throttle * 100)}%`, lx, cy + 27 * s, flight.afterburner ? AMBER : this.color, "center", 11);
    this.text(`G ${flight.gLoad.toFixed(1)}`, lx, cy + 43 * s, this.color, "center", 10);
    const climb = Math.round((flight.velocity.y * 196.85) / 100) * 100;
    this.text(`VS ${climb > 0 ? "+" : ""}${climb}`, rx, cy + 27 * s, this.color, "center", 10);
  }

  private boresight(world: World, camera: PerspectiveCamera) {
    const s = this.s;
    const { plane } = world.player;
    forwardOf(plane.quaternion, this.fwd);
    const p = this.project(this.a.copy(plane.position).addScaledVector(this.fwd, 1500), camera);
    if (!p.behind) {
      this.line([p.x - 22 * s, p.y, p.x - 8 * s, p.y, p.x - 4 * s, p.y + 6 * s, p.x, p.y, p.x + 4 * s, p.y + 6 * s, p.x + 8 * s, p.y, p.x + 22 * s, p.y], this.color, 1.7);
      if (world.player.gunAmmo < WEAPONS.cannon.ammo) {
        const fraction = world.player.gunAmmo / WEAPONS.cannon.ammo;
        this.circle(p.x, p.y, 30 * s, fraction < 0.25 ? RED : this.color, 2, Math.PI * 2 * fraction);
      }
    }
    // Lead computing pipper for air targets.
    const target = world.player.target;
    if (target && plane.position.distanceTo(targetPosition(target)) < 1900) {
      const relative = this.b.copy(targetVelocity(target)).sub(plane.velocity);
      const lead = leadPoint(plane.position, targetPosition(target), relative, WEAPONS.cannon.speed, this.a);
      const q = this.project(lead, camera);
      if (q.on && target.kind === "air") {
        this.circle(q.x, q.y, 9 * s, WHITE, 1.6);
        this.circle(q.x, q.y, 1.5, WHITE, 2);
      }
    }
  }

  private pitchLadder(world: World, camera: PerspectiveCamera) {
    const { ctx } = this;
    const s = this.s;
    forwardOf(world.player.plane.quaternion, this.fwd);
    const length = Math.hypot(this.fwd.x, this.fwd.z);
    if (length < 0.05) return;
    const hx = this.fwd.x / length;
    const hz = this.fwd.z / length;
    const pitch = Math.asin(clamp(this.fwd.y, -1, 1)) / DEG;
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.w / 2, this.h * 0.47, Math.min(170 * s, this.w * 0.3), 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = 0.75;
    for (let angle = -60; angle <= 60; angle += 10) {
      if (Math.abs(angle - pitch) > 28) continue;
      const c = Math.cos(angle * DEG);
      const center = this.a.set(hx * c, Math.sin(angle * DEG), hz * c).multiplyScalar(3000).add(camera.position);
      const span = angle === 0 ? [180, 600] : [180, 380];
      for (const side of [-1, 1]) {
        const p = this.project(this.b.set(center.x - hz * span[0] * side, center.y, center.z + hx * span[0] * side), camera);
        const q = this.project(this.b.set(center.x - hz * span[1] * side, center.y, center.z + hx * span[1] * side), camera);
        if (p.behind || q.behind) continue;
        ctx.setLineDash(angle < 0 ? [6, 5] : []);
        this.line([p.x, p.y, q.x, q.y], this.color, 1.2);
        ctx.setLineDash([]);
        if (angle) this.text(String(angle), q.x + side * 12 * s, q.y, this.color, "center", 9);
      }
    }
    ctx.restore();
  }

  private bracket(x: number, y: number, r: number, color: string) {
    const k = r * 0.42;
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.line([x + dx * r, y + dy * (r - k), x + dx * r, y + dy * r, x + dx * (r - k), y + dy * r], color, 2);
    }
  }

  private diamond(x: number, y: number, r: number, color: string, width = 1.5) {
    this.line([x, y - r, x + r, y, x, y + r, x - r, y, x, y - r], color, width);
  }

  private contacts(world: World, camera: PerspectiveCamera) {
    const s = this.s;
    const own = world.player.plane.position;
    const target = world.player.target;

    for (const e of world.hostiles) {
      if (!e.alive || (target?.kind === "air" && target.plane === e)) continue;
      const p = this.project(e.position, camera);
      if (!p.on) continue;
      this.diamond(p.x, p.y, 9 * s, RED);
      this.text(km(own.distanceTo(e.position)), p.x, p.y + 19 * s, RED, "center", 9);
    }

    const scanning = world.mission.objectives.some((o) => o.def.type === "scan");
    this.labels = [];
    if (target?.kind === "zone") {
      const p = this.project(target.zone.world, camera);
      this.labels.push({ x: p.x, y: p.y - 34 * s });
    }
    for (const ship of world.ships) {
      if (ship.sunk) continue;
      this.a.copy(ship.position).setY(ship.cls.deck + (ship.classId === "carrier" ? 72 : 46));
      const p = this.project(this.a, camera);
      if (p.on) {
        const distance = own.distanceTo(ship.position);
        const selected = target?.kind === "zone" && target.ship === ship;
        if (!selected) {
          const isSinkTarget = world.mission.objectives.some(
            (o) => !world.mission.isDone(o) && o.def.type === "sink" && o.def.ships.includes(ship.classId),
          );
          const markerColor = isSinkTarget ? AMBER : RED;
          this.line([p.x - 6 * s, p.y - 4 * s, p.x, p.y + 3 * s, p.x + 6 * s, p.y - 4 * s], markerColor);
          let y = p.y - 13 * s;
          while (this.labels.some((l) => Math.abs(l.x - p.x) < 92 * s && Math.abs(l.y - y) < 12 * s)) y -= 13 * s;
          this.labels.push({ x: p.x, y });
          this.text(
            `${isSinkTarget ? (ship.classId === "carrier" ? "PRIMARY · " : "ESCORT · ") : ""}${ship.name} ${km(distance)}`,
            p.x,
            y,
            markerColor,
            "center",
            9,
            isSinkTarget ? 800 : 600,
          );
        }
        if (scanning) this.scanMarker(world, ship, p.x, p.y - 34 * s, distance);
      }
      for (const zone of ship.zones) {
        if (zone.state.hp <= 0 || zone.state.type === "hull" || (target?.kind === "zone" && target.zone === zone)) continue;
        const wanted = world.mission.objectives.some(
          (o) => !world.mission.isDone(o) && o.def.type === "zone" && o.def.zone === zone.state.type && (!o.def.ship || o.def.ship === ship.classId),
        );
        const sameShip = target?.kind === "zone" && target.ship === ship;
        if (!wanted && !sameShip) continue;
        const q = this.project(zone.world, camera);
        if (!q.on) continue;
        this.diamond(q.x, q.y, (wanted ? 7 : 3.5) * s, wanted ? AMBER : "rgba(255,120,130,0.8)", wanted ? 2 : 1.2);
        if (wanted) {
          const tag = { radar: "RDR", deck: "DECK", hangar: "HGR", engines: "ENG", ciws: "CIWS", vls: "VLS", hull: "HULL" }[zone.state.type];
          this.text(tag, q.x, q.y - 14 * s, AMBER, "center", 9, 800);
        }
      }
    }

    if (target) this.lockedTarget(world, camera, target);
  }

  private scanMarker(world: World, ship: Ship, x: number, y: number, distance: number) {
    const s = this.s;
    if (ship.scanned) {
      this.text("SCANNED ✔", x, y, "#7dff9a", "center", 10);
      return;
    }
    const active = world.mission.scanning === ship;
    this.circle(x, y, 10 * s, "rgba(255,255,255,0.35)", 3);
    if (ship.scan > 0) this.circle(x, y, 10 * s, "#7dff9a", 3, Math.PI * 2 * ship.scan);
    const pct = Math.round(ship.scan * 100);
    const label = active ? `SCANNING ${pct}%` : distance < SCAN_RANGE ? "AIM TO SCAN" : "SCAN: GET CLOSER";
    this.text(label, x, y - 19 * s, active ? "#7dff9a" : WHITE, "center", 9);
  }

  private scanBar(ship: Ship) {
    const s = this.s;
    const cx = this.w / 2;
    const y = this.h * 0.47 + 68 * s;
    const w = 176 * s;
    const pct = Math.round(ship.scan * 100);
    this.panel(cx - w / 2 - 8 * s, y - 13 * s, w + 16 * s, 28 * s);
    this.text(`RECON SCAN · ${ship.name} · ${pct}%`, cx, y - 4 * s, "#7dff9a", "center", 10, 800);
    this.bar(cx - w / 2, y + 6 * s, w, 5 * s, ship.scan, "#7dff9a");
  }

  private lockedTarget(world: World, camera: PerspectiveCamera, target: Target) {
    const s = this.s;
    const own = world.player.plane.position;
    const position = targetPosition(target);
    const distance = own.distanceTo(position);
    const p = this.project(position, camera);
    const lock = world.player.lock;
    const locked = lock >= 1;
    const color = locked ? RED : AMBER;

    if (!p.on) {
      const length = Math.hypot(p.cx, p.cy) || 1;
      const dx = p.cx / length;
      const dy = length < 0.01 ? 1 : -p.cy / length;
      const x = this.w / 2 + dx * Math.min(this.w * 0.34, 330 * s);
      const y = this.h * 0.47 + dy * Math.min(this.h * 0.3, 230 * s);
      const a = Math.atan2(dy, dx);
      const tip = (angle: number, r: number) => [x + Math.cos(a + angle) * r * s, y + Math.sin(a + angle) * r * s];
      this.line([...tip(0, 16), ...tip(2.5, 11), ...tip(-2.5, 11), ...tip(0, 16)], AMBER, 2);
      this.text(`${targetLabel(target)} ${km(distance)}`, x - dx * 40 * s, y - dy * 24 * s, AMBER, "center", 10);
      return;
    }

    this.bracket(p.x, p.y, 20 * s, color);
    this.text(targetLabel(target), p.x, p.y - 34 * s, color, "center", 11, 800);
    this.text(km(distance), p.x, p.y + 33 * s, WHITE, "center", 10);
    this.bar(p.x - 22 * s, p.y + 42 * s, 44 * s, 3.5 * s, targetHealth(target), color);

    if (lock > 0 && !locked) this.diamond(p.x, p.y, (66 - 40 * lock) * s, AMBER, 1.6);
    if (locked) {
      const reconUnscanned = world.mission.isScanMission && target.kind === "zone" && !target.ship.scanned;
      this.diamond(p.x, p.y, 26 * s, reconUnscanned ? "#7dff9a" : RED, 2.2);
      if (reconUnscanned) {
        const label = distance < SCAN_RANGE ? "RECON - HOLD NOSE" : "RECON - CLOSE TO 1.8KM";
        this.text(label, p.x, p.y + 55 * s, "#7dff9a", "center", 10, 800);
      } else if (
        world.mission.isCrippleMission &&
        target.kind === "zone" &&
        target.ship.classId === "carrier" &&
        (target.zone.state.type === "radar" || target.zone.state.type === "hangar" || target.zone.state.type === "engines")
      ) {
        const tag = { radar: "RDR", hangar: "HGR", engines: "ENG" }[target.zone.state.type];
        const store = world.player.stores.asm;
        const label = store.ammo > 0 ? `NIGHT STRIKE - ${tag} LOCK` : `${tag} LOCK - REARMING`;
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, AMBER, "center", 11, 800);
      } else if (target.kind === "zone" && target.zone.state.type === "radar" && world.mission.isRadarMission) {
        const store = world.player.stores.asm;
        const label = store.ammo > 0 ? "SEAD LOCK - FIRE ASM" : "SEAD LOCK - REARMING";
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, AMBER, "center", 11, 800);
      } else if (target.kind === "zone" && target.zone.state.type === "deck" && world.mission.isDeckStrikeMission) {
        const store = world.player.stores.asm;
        const label = store.ammo > 0 ? "DECK LOCK - CRATER DECK" : "DECK LOCK - REARMING";
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, AMBER, "center", 11, 800);
      } else if (
        target.kind === "zone" &&
        target.ship.classId === "carrier" &&
        world.mission.isCarrierSinkMission
      ) {
        const store = world.player.stores.asm;
        const label = store.ammo > 0 ? "PRIMARY LOCK - SINK CARRIER" : "PRIMARY LOCK - REARMING";
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, AMBER, "center", 11, 800);
      } else if (
        target.kind === "zone" &&
        world.mission.objectives.some((o) => !world.mission.isDone(o) && o.def.type === "sink" && o.def.ships.includes(target.ship.classId))
      ) {
        const store = world.player.stores.asm;
        const label = store.ammo > 0 ? "STRIKE LOCK - SALVO ASM" : "STRIKE LOCK - REARMING";
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, AMBER, "center", 11, 800);
      } else {
        const air = target.kind === "air";
        const store = world.player.stores[air ? "aam" : "asm"];
        const label = store.ammo > 0 ? `LOCK - FIRE ${air ? "AAM" : "ASM"}` : "LOCK - REARMING";
        if (Math.floor(this.time * 4) % 4 !== 3) this.text(label, p.x, p.y + 55 * s, RED, "center", 11, 800);
      }
    }
    if (target.kind === "zone" && !world.mission.isScanMission && world.player.stores.bomb.ammo > 0) {
      const flat = Math.hypot(position.x - own.x, position.z - own.z);
      if (own.y > WEAPONS.bomb.minAltitude && flat < WEAPONS.bomb.range && flat > own.y * 0.35) {
        this.text("BOMB IN RANGE", p.x, p.y + 70 * s, "#7dff9a", "center", 10, 800);
      }
    }
  }

  private threats(world: World, camera: PerspectiveCamera, o: HudOptions) {
    const s = this.s;
    const { player } = world;
    const cx = this.w / 2;
    const cy = this.h * 0.47;
    let nearest = Infinity;
    for (const m of world.weapons.missiles) {
      if (!m.active || m.plane !== player.plane) continue;
      nearest = Math.min(nearest, m.position.distanceTo(player.plane.position));
      const p = this.project(m.position, camera);
      const a = Math.atan2(-p.cy, p.cx || 0.001);
      const r = Math.min(130 * s, this.w * 0.28);
      const tip = (da: number, d: number) => [cx + Math.cos(a + da) * d, cy + Math.sin(a + da) * d];
      this.line([...tip(0, r + 16 * s), ...tip(0.09, r), ...tip(-0.09, r), ...tip(0, r + 16 * s)], RED, 3);
      if (p.on) this.circle(p.x, p.y, 7 * s, RED, 2);
    }
    const blink = Math.floor(this.time * 6) % 2 === 0;
    const y = cy - Math.min(135 * s, this.h * 0.2);
    const warnings: [string, string][] = [];
    if (nearest < Infinity) warnings.push([o.touch ? "MISSILE - HIT FLARE" : "MISSILE - PRESS X", RED]);
    if (player.pullUp) warnings.push(["PULL UP", RED]);
    if (player.flight.gcas) warnings.push(["AUTO-GCAS", AMBER]);
    if (player.flight.stalled) warnings.push(["STALL", RED]);
    if (player.outOfBounds) warnings.push(["RETURN TO COMBAT AREA", AMBER]);
    if (player.plane.hp < 30) warnings.push(["HULL CRITICAL", RED]);
    warnings.slice(0, 3).forEach(([label, color], i) => {
      if (blink || color === AMBER) this.text(label, cx, y - i * 20 * s, color, "center", 15, 800);
    });
    if (this.note) {
      this.note.age += o.dt;
      if (this.note.age > 1.8) this.note = null;
      else this.text(this.note.text, cx, cy + 92 * s, this.note.tone === "warn" ? AMBER : WHITE, "center", 13, 800);
    }
  }

  private stealth(world: World, o: HudOptions) {
    const s = this.s;
    const d = world.defense;
    const w = 190 * s;
    const x = this.w / 2 - w / 2;
    // Clear of the thumbs on touch devices.
    const y = o.touch ? (this.w < 640 ? 215 : 92) * s : o.cockpit ? this.h * 0.755 : this.h - 46 * s;
    const color = d.status === "tracked" ? RED : d.status === "painted" ? AMBER : "#7dff9a";
    const label = { hidden: "HIDDEN", painted: "PAINTED", tracked: "TRACKED" }[d.status];
    this.text(`ENEMY RADAR: ${label}`, this.w / 2, y, color, "center", 12, 800);
    this.bar(x, y + 10 * s, w, 5 * s, d.tracked ? 1 : d.detection, color);
    this.text("SIGNATURE", x, y + 26 * s, this.color, "left", 9);
    this.bar(x + 66 * s, y + 24 * s, w - 66 * s, 4 * s, d.signature / 3, d.signature > 1.4 ? AMBER : this.color);
    const { flight, plane } = world.player;
    const tip = flight.afterburner
      ? "CUT BURNER"
      : plane.position.y > 320
        ? "DESCEND < 1,000 FT"
        : d.signature < 0.75
          ? "LOW & QUIET"
          : "";
    if (tip) {
      this.text(tip, x + w + 10 * s, y + 26 * s, tip === "LOW & QUIET" ? "#7dff9a" : AMBER, "left", 9, 700);
    }
  }

  private status(world: World, o: HudOptions) {
    const s = this.s;
    const { player, mission, options } = world;
    const hp = player.plane.hp / player.plane.maxHp;
    const color = hp < 0.3 ? RED : hp < 0.6 ? AMBER : this.color;
    const stores = [
      ["GUN", `${Math.floor(player.gunAmmo)}`, player.gunAmmo / WEAPONS.cannon.ammo, player.gunAmmo >= 1],
      ["AAM", `${player.stores.aam.ammo}`, player.stores.aam.timer / player.stores.aam.regen, player.stores.aam.ammo > 0],
      ["ASM", `${player.stores.asm.ammo}`, player.stores.asm.timer / player.stores.asm.regen, player.stores.asm.ammo > 0],
      ["BOMB", `${player.stores.bomb.ammo}`, player.stores.bomb.timer / player.stores.bomb.regen, player.stores.bomb.ammo > 0],
      ["FLARE", `${player.stores.flare.ammo}`, player.stores.flare.timer / player.stores.flare.regen, player.stores.flare.ammo > 0],
    ] as const;
    const selected = player.target ? (player.target.kind === "air" ? "AAM" : "ASM") : "";
    const x = 14 * s;

    if (o.touch) {
      // Compact strip under the objectives; ammo counts also appear on the buttons.
      const y = (86 + (options.mode === "mission" ? mission.objectives.length : 0) * 17) * s;
      this.text(`HULL ${Math.ceil(hp * 100)}%`, x, y, color, "left", 10);
      this.bar(x, y + 8 * s, 110 * s, 5 * s, hp, color);
      return;
    }
    const y = this.h - 138 * s;
    this.panel(x - 6 * s, y - 14 * s, 188 * s, 146 * s);
    this.text(`HULL ${Math.ceil(hp * 100)}%`, x, y, color, "left", 12, 800);
    this.bar(x, y + 10 * s, 176 * s, 7 * s, hp, color);
    stores.forEach(([name, count, charge, ready], i) => {
      const yy = y + (34 + i * 19) * s;
      const isSelected = name === selected;
      this.text(`${isSelected ? "▸" : " "} ${name}`, x, yy, isSelected ? WHITE : this.color, "left", 11, isSelected ? 800 : 600);
      this.text(count, x + 92 * s, yy, ready ? WHITE : RED, "right", 12, 800);
      if (name === "GUN") this.bar(x + 102 * s, yy - 2 * s, 74 * s, 4 * s, charge, this.color);
      else if (charge > 0) this.bar(x + 102 * s, yy - 2 * s, 74 * s, 4 * s, charge, "rgba(160,220,255,0.6)");
    });
  }

  private radar(world: World, o: HudOptions) {
    const { ctx } = this;
    const s = this.s;
    const r = (o.touch ? 52 : 82) * s;
    const cx = this.w - r - 12 * s;
    const cy = o.touch ? r + 10 * s : this.h - r - 14 * s;
    const own = world.player.plane.position;
    forwardOf(world.player.plane.quaternion, this.fwd);
    const heading = Math.atan2(this.fwd.x, -this.fwd.z);
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    // Heading-up projection, clamped to the rim for distant contacts.
    const place = (x: number, z: number, clampToRim = true) => {
      const dx = x - own.x;
      const dz = z - own.z;
      let px = ((dx * cos + dz * sin) / RADAR_RANGE) * r;
      let py = ((-dx * sin + dz * cos) / RADAR_RANGE) * r;
      const d = Math.hypot(px, py);
      if (d > r - 4) {
        if (!clampToRim) return null;
        px *= (r - 4) / d;
        py *= (r - 4) / d;
      }
      return [cx + px, cy + py] as const;
    };

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(3,18,30,0.55)";
    ctx.fill();
    this.circle(cx, cy, r, this.color, 1.2);
    this.circle(cx, cy, r / 2, "rgba(150,255,210,0.25)", 1);
    this.line([cx, cy - r, cx, cy + r], "rgba(150,255,210,0.18)", 1);
    this.line([cx - r, cy, cx + r, cy], "rgba(150,255,210,0.18)", 1);

    for (const island of ISLANDS) {
      const p = place(island.x, island.z, false);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p[0], p[1], Math.max(2, (island.r / RADAR_RANGE) * r * 0.7), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(120,170,120,0.3)";
      ctx.fill();
    }
    const north = place(own.x, own.z - RADAR_RANGE * 2)!;
    this.text("N", north[0], north[1], WHITE, "center", 9);

    for (const ship of world.ships) {
      if (ship.sunk) continue;
      const p = place(ship.position.x, ship.position.z)!;
      const size = (ship.classId === "carrier" ? 5 : ship.classId === "destroyer" ? 3.6 : 3) * s;
      const wanted = world.mission.objectives.some(
        (ob) => !world.mission.isDone(ob) && ((ob.def.type === "sink" && ob.def.ships.includes(ship.classId)) || (ob.def.type === "zone" && (!ob.def.ship || ob.def.ship === ship.classId)) || (ob.def.type === "scan" && !ship.scanned)),
      );
      ctx.fillStyle = wanted ? AMBER : RED;
      ctx.fillRect(p[0] - size, p[1] - size, size * 2, size * 2);
    }
    for (const e of world.hostiles) {
      if (!e.alive) continue;
      const p = place(e.position.x, e.position.z)!;
      this.diamond(p[0], p[1], 3.5 * s, RED, 2);
    }
    for (const w of world.wingmen.planes) {
      if (!w.alive) continue;
      const p = place(w.position.x, w.position.z)!;
      ctx.fillStyle = BLUE;
      ctx.fillRect(p[0] - 2, p[1] - 2, 4, 4);
    }
    const blink = Math.floor(this.time * 8) % 2 === 0;
    for (const m of world.weapons.missiles) {
      if (!m.active) continue;
      const p = place(m.position.x, m.position.z, false);
      if (!p || (m.side === "enemy" && !blink)) continue;
      ctx.fillStyle = m.side === "enemy" ? "#ffffff" : "#8dffc8";
      ctx.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
    }
    this.line([cx, cy - 7 * s, cx + 4 * s, cy + 5 * s, cx, cy + 2 * s, cx - 4 * s, cy + 5 * s, cx, cy - 7 * s], WHITE, 1.6);
  }

  private wingmen(world: World, camera: PerspectiveCamera, o: HudOptions) {
    const s = this.s;
    world.wingmen.planes.forEach((w, i) => {
      if (!w.alive) return;
      const p = this.project(this.a.copy(w.position).setY(w.position.y + 5), camera);
      if (!p.on) return;
      this.line([p.x - 5 * s, p.y - 8 * s, p.x, p.y - 3 * s, p.x + 5 * s, p.y - 8 * s], BLUE, 1.5);
      this.text(String(i + 1), p.x, p.y - 17 * s, BLUE, "center", 9);
    });

    const modes = { formup: "FORM", escort: "COVER", attack: "ATTACK", evade: "EVADE", return: "RTB" } as Record<string, string>;
    const x = this.w - (o.touch ? 108 : 172) * s;
    let y = o.touch ? 126 * s : 20 * s;
    if (!o.touch) this.text("FLIGHT  [1 Attack 2 Cover 3 Break 4 Form]", this.w - 12 * s, y - 4 * s, this.color, "right", 9);
    y += 14 * s;
    world.wingmen.planes.forEach((w, i) => {
      const yy = y + i * (o.touch ? 13 : 17) * s;
      const hp = w.hp / w.maxHp;
      this.text(`S${i + 1}`, x, yy, w.alive ? BLUE : "rgba(255,255,255,0.35)", "left", o.touch ? 9 : 11);
      this.bar(x + 24 * s, yy - 2.5 * s, (o.touch ? 34 : 70) * s, 5 * s, w.alive ? hp : 0, hp < 0.36 ? RED : BLUE);
      const mode = w.alive ? modes[w.state] ?? w.state.toUpperCase() : "LOST";
      this.text(mode, x + (o.touch ? 64 : 102) * s, yy, w.alive ? WHITE : RED, "left", o.touch ? 8 : 10);
    });
  }

  private feed(o: HudOptions) {
    const s = this.s;
    this.popups.forEach((p, i) => {
      p.age += o.dt;
      this.ctx.globalAlpha = clamp(2.2 - p.age, 0, 1);
      const x = Math.min(this.w - 10, this.w / 2 + Math.min(70 * s, this.w * 0.08));
      this.text(p.text, x, this.h * 0.47 - (58 + i * 18 + Math.min(p.age, 0.3) * 40) * s, AMBER, "left", 13, 800);
    });
    this.ctx.globalAlpha = 1;
    this.popups = this.popups.filter((p) => p.age < 2.2);

    const base = o.touch ? (this.w < 640 ? 264 : 142) * s : o.cockpit ? this.h * 0.755 - 26 * s : this.h - 96 * s;
    const step = (o.touch ? 15 : -17) * s;
    for (let i = 0; i < this.messages.length; i++) {
      const m = this.messages[this.messages.length - 1 - i];
      m.age += o.dt;
      this.ctx.globalAlpha = clamp(4.5 - m.age, 0, 1);
      const color = m.tone === "warn" ? AMBER : m.tone === "good" ? "#7dff9a" : WHITE;
      this.text(`${m.from}: ${m.text}`, this.w / 2, base + i * step, color, "center", this.w < 640 ? 10 : 12);
    }
    this.ctx.globalAlpha = 1;
    this.messages = this.messages.filter((m) => m.age < 4.5);
  }

  private banner(world: World) {
    const { mission } = world;
    if (world.options.mode !== "mission" || mission.state === "active") return;
    const success = mission.state === "success";
    this.panel(0, this.h * 0.3 - 30 * this.s, this.w, 60 * this.s);
    const label = world.level.aiBattle
      ? success
        ? "6TH-GEN VICTORY"
        : "SQUADRON LOST"
      : success
        ? "MISSION ACCOMPLISHED"
        : "AIRCRAFT LOST";
    this.text(label, this.w / 2, this.h * 0.3, success ? "#7dff9a" : RED, "center", this.w < 640 ? 22 : 32, 800);
  }

  /** Clean spectator HUD for the fully AI-piloted Mission 8 fleet battle. */
  drawSpectator(world: World, camera: PerspectiveCamera, o: HudOptions, camLabel: string) {
    const { ctx } = this;
    this.clear();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.time += o.dt;
    this.s = clamp(Math.min(this.w, this.h) / 760, 0.66, 1.3) * o.scale;
    this.color = COLORS[o.color];
    ctx.lineCap = "round";
    camera.updateMatrixWorld();

    const s = this.s;

    // Minimal tactical contact markers so the dogfight reads clearly.
    if (world.player.plane.alive) {
      const p = this.project(this.a.copy(world.player.plane.position).setY(world.player.plane.position.y + 6), camera);
      if (p.on) {
        this.line([p.x - 6 * s, p.y - 8 * s, p.x, p.y - 2 * s, p.x + 6 * s, p.y - 8 * s], "#7dff9a", 1.8);
        this.text("WRAITH", p.x, p.y - 18 * s, "#7dff9a", "center", 9, 800);
      }
    }
    world.wingmen.planes.forEach((w, i) => {
      if (!w.alive) return;
      const p = this.project(this.a.copy(w.position).setY(w.position.y + 5), camera);
      if (!p.on) return;
      this.line([p.x - 5 * s, p.y - 7 * s, p.x, p.y - 2 * s, p.x + 5 * s, p.y - 7 * s], BLUE, 1.5);
      this.text(`S${i + 1}`, p.x, p.y - 16 * s, BLUE, "center", 9, 700);
    });
    for (const e of world.hostiles) {
      if (!e.alive) continue;
      const p = this.project(e.position, camera);
      if (!p.on) continue;
      this.diamond(p.x, p.y, 7 * s, RED, 1.6);
      if (e.state === "launch") this.text("LAUNCH", p.x, p.y - 15 * s, AMBER, "center", 8, 800);
    }
    const carrier = world.ships.find((sh) => sh.classId === "carrier" && !sh.sunk);
    if (carrier) {
      this.a.copy(carrier.position).setY(carrier.cls.deck + 72);
      const p = this.project(this.a, camera);
      if (p.on) {
        this.line([p.x - 6 * s, p.y - 4 * s, p.x, p.y + 3 * s, p.x + 6 * s, p.y - 4 * s], AMBER, 1.6);
        this.text(carrier.name, p.x, p.y - 14 * s, AMBER, "center", 9, 800);
      }
    }

    // Top-center Battle Scoreboard.
    const cx = this.w / 2;
    const bw = Math.min(460 * s, this.w - 24 * s);
    const bh = 58 * s;
    const bx = cx - bw / 2;
    const by = 12 * s;
    ctx.fillStyle = "rgba(2,10,22,0.72)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "rgba(154,234,255,0.3)";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, bw, bh);

    const blueAlive = (world.player.plane.alive ? 1 : 0) + world.wingmen.aliveCount;
    const redRemaining = world.interceptors.aliveCount + (world.mission.objectives[0]?.def.count ?? 10) - world.interceptors.launchedCount;
    const redAliveOrQueued = Math.max(0, redRemaining);
    const launched = world.interceptors.launchedCount;
    const totalBandits = world.mission.objectives[0]?.def.count ?? 10;

    // Left: 6th-gen + 5 Loyal Wingman drones.
    this.text("6TH-GEN + DRONES", bx + 12 * s, by + 16 * s, BLUE, "left", 9, 700);
    this.text(`${blueAlive}/6`, bx + 12 * s, by + 39 * s, WHITE, "left", 20, 800);
    this.bar(bx + 60 * s, by + 36 * s, Math.max(24 * s, bw * 0.14), 5 * s, blueAlive / 6, BLUE);

    // Center: Mission header + clock + active camera label.
    this.text("MISSION 8 · AI BATTLE", cx, by + 14 * s, this.color, "center", 9, 800);
    this.text(clock(world.mission.elapsed), cx, by + 31 * s, WHITE, "center", 16, 800);
    this.text(camLabel, cx, by + 48 * s, AMBER, "center", 8.5, 700);

    // Right: Carrier wing (10 5th-gen fighters).
    this.text("CARRIER WING", bx + bw - 12 * s, by + 16 * s, RED, "right", 9, 700);
    this.text(`${redAliveOrQueued}/${totalBandits}`, bx + bw - 12 * s, by + 39 * s, WHITE, "right", 20, 800);
    this.text(`LAUNCHED ${Math.min(launched, totalBandits)}/${totalBandits}`, bx + bw - 12 * s, by + 51 * s, "rgba(255,255,255,0.65)", "right", 8, 600);

    this.radar(world, o);
    this.feed(o);
    this.banner(world);
  }

  /** Zero-text cinematic HUD for Mission 9: PHANTOM TIDE (voices carry all messages). */
  drawPhantomTide(world: World, camera: PerspectiveCamera, pipCamera: PerspectiveCamera, o: HudOptions, camLabel: string) {
    const p = world.phantom;
    if (!p) return this.drawSpectator(world, camera, o, camLabel);
    const { ctx } = this;
    this.clear();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.time += o.dt;
    this.s = clamp(Math.min(this.w, this.h) / 760, 0.66, 1.3) * o.scale;
    this.color = COLORS[o.color];
    ctx.lineCap = "round";
    camera.updateMatrixWorld();
    pipCamera.updateMatrixWorld();

    const s = this.s;
    const cx = this.w / 2;

    // Subtle EW blackout interference scanlines when Red fire-control is suppressed.
    if (p.ewBlackout > 0.2) {
      ctx.fillStyle = "rgba(100,220,255,0.06)";
      for (let y = 0; y < this.h; y += 14) {
        if (Math.sin(y * 0.2 + this.time * 32) > 0.35) ctx.fillRect(0, y, this.w, 2);
      }
    }

    const pipScale = Math.SQRT1_2 * 0.5; // sqrt(1/8) ≈ 0.3536 → 1/8 of screen area
    const qw = this.w * pipScale;
    const qh = this.h * pipScale;
    const qy = this.h - qh;

    // Minimal 3D contact markers in main viewport (skip bottom-left PiP quadrant).
    const outsidePip = (x: number, y: number) => !(x < qw && y > qy);
    if (world.player.plane.alive) {
      const q = this.project(this.a.copy(world.player.plane.position).setY(world.player.plane.position.y + 8), camera);
      if (q.on && outsidePip(q.x, q.y)) {
        this.line([q.x - 6 * s, q.y - 8 * s, q.x, q.y - 2 * s, q.x + 6 * s, q.y - 8 * s], "#67e8f9", 1.9);
        this.text("APEX-1", q.x, q.y - 18 * s, "#67e8f9", "center", 9, 800);
      }
    }
    world.wingmen.planes.forEach((w) => {
      if (!w.alive) return;
      const q = this.project(this.a.copy(w.position).setY(w.position.y + 6), camera);
      if (!q.on || !outsidePip(q.x, q.y)) return;
      this.line([q.x - 5 * s, q.y - 7 * s, q.x, q.y - 2 * s, q.x + 5 * s, q.y - 7 * s], BLUE, 1.5);
      this.text(w.name, q.x, q.y - 16 * s, BLUE, "center", 8, 700);
    });

    const pulse = Math.floor(this.time * 6) % 2 === 0;
    for (const d of p.decoys) {
      if (!d.active) continue;
      const q = this.project(d.position, camera);
      if (!q.on || !outsidePip(q.x, q.y)) continue;
      ctx.save();
      ctx.setLineDash([4, 3]);
      this.diamond(q.x, q.y, 11 * s, pulse ? AMBER : "#67e8f9", 1.6);
      ctx.restore();
    }
    for (const b of p.rescueBeacons) {
      const q = this.project(b, camera);
      if (!q.on || !outsidePip(q.x, q.y)) continue;
      ctx.fillStyle = pulse ? AMBER : "rgba(255,194,61,0.35)";
      ctx.beginPath();
      ctx.arc(q.x, q.y, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const e of world.hostiles) {
      if (!e.alive) continue;
      const q = this.project(e.position, camera);
      if (!q.on || !outsidePip(q.x, q.y)) continue;
      const isAce = e.name === "LONG YA";
      this.diamond(q.x, q.y, (isAce ? 9 : 7) * s, isAce ? "#ff9f43" : RED, isAce ? 2.2 : 1.5);
      if (isAce) this.text("LONG YA", q.x, q.y - 16 * s, "#ff9f43", "center", 8, 800);
    }
    for (const sh of world.ships) {
      if (sh.sunk) continue;
      this.a.copy(sh.position).setY(sh.cls.deck + (sh.classId === "carrier" ? 74 : 46));
      const q = this.project(this.a, camera);
      if (!q.on || !outsidePip(q.x, q.y)) continue;
      const color = sh.classId === "carrier" ? AMBER : "rgba(255,140,140,0.85)";
      this.line([q.x - 5 * s, q.y - 4 * s, q.x, q.y + 3 * s, q.x + 5 * s, q.y - 4 * s], color, 1.4);
      this.text(sh.name, q.x, q.y - 13 * s, color, "center", sh.classId === "carrier" ? 9 : 7.5, sh.classId === "carrier" ? 800 : 600);
    }

    // Bottom-left 1/8 screen Formation Camera frame + unit labels projected with pipCamera.
    const blueAlive = (world.player.plane.alive ? 1 : 0) + world.wingmen.aliveCount;
    ctx.strokeStyle = "rgba(103,232,249,0.75)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, qy, qw - 1, qh - 1);

    // Header strip inside bottom-left 1/8 window.
    const hdrH = 18 * s;
    ctx.fillStyle = "rgba(2,10,22,0.76)";
    ctx.fillRect(2, qy + 1, qw - 4, hdrH);
    this.text(`FORMATION · 6-SHIP`, 8 * s, qy + hdrH * 0.54, "#67e8f9", "left", 7.5, 800);
    this.text(`${blueAlive}/6 LIVE`, qw - 8 * s, qy + hdrH * 0.54, "#7dff9a", "right", 7.5, 800);

    // Project labels inside the bottom-left PiP viewport.
    ctx.save();
    ctx.beginPath();
    ctx.rect(2, qy + hdrH + 1, qw - 4, qh - hdrH - 3);
    ctx.clip();
    const projectPip = (pos: Vector3) => {
      this.v.copy(pos).applyMatrix4(pipCamera.matrixWorldInverse);
      if (this.v.z > -1) return null;
      this.v.applyMatrix4(pipCamera.projectionMatrix);
      return {
        x: (this.v.x * 0.5 + 0.5) * qw,
        y: qy + (0.5 - this.v.y * 0.5) * qh,
      };
    };
    world.friendlies.forEach((pUnit, i) => {
      if (!pUnit.alive) return;
      const pt = projectPip(pUnit.model.group.position);
      if (!pt) return;
      const isLead = i === 0;
      const col = isLead ? "#7dff9a" : "#67e8f9";
      this.diamond(pt.x, pt.y, (isLead ? 7 : 5.5) * s, col, 1.4);
      this.text(isLead ? "APEX-1" : `T${i}`, pt.x, pt.y - 12 * s, col, "center", 8, 800);
    });
    ctx.restore();

    // Top-center compact scoreboard (no text messages — voice badge only!).
    const bw = Math.min(540 * s, this.w - 24 * s);
    const bh = 58 * s;
    const bx = cx - bw / 2;
    const by = 12 * s;
    ctx.fillStyle = "rgba(2,10,22,0.78)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "rgba(103,232,249,0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, bw, bh);

    const redAlive = world.hostiles.filter((h) => h.alive).length + (p.phase < 4 ? 6 : 0);
    const mins = Math.floor(p.clock / 60);
    const secs = Math.floor(p.clock % 60);
    const tStr = `T+${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    this.text("APEX-AI · BLUE", bx + 12 * s, by + 16 * s, "#67e8f9", "left", 8.5, 800);
    this.text(`${blueAlive}/6`, bx + 12 * s, by + 36 * s, WHITE, "left", 18, 800);
    this.text(`DEW ${p.dewBudget}/6`, bx + 12 * s, by + 50 * s, "#8ae8ff", "left", 7.8, 700);

    this.text(`PHANTOM TIDE · P${p.phase} · 30 FPS`, cx, by + 14 * s, AMBER, "center", 8.5, 800);
    this.text(tStr, cx, by + 32 * s, WHITE, "center", 17, 800);
    this.text(`${camLabel}${p.timeScale < 0.9 ? " · SLOW-MO" : ""}`, cx, by + 49 * s, "#67e8f9", "center", 8, 700);

    this.text("DRAGON-AI · RED", bx + bw - 12 * s, by + 16 * s, RED, "right", 8.5, 800);
    this.text(`${redAlive}/10`, bx + bw - 12 * s, by + 36 * s, WHITE, "right", 18, 800);
    const cvText = p.carrierListDeg >= 24 ? `HAI FENG ${Math.round(p.carrierListDeg)}°` : p.carrierListDeg >= 5 ? `LIST ${Math.round(p.carrierListDeg)}°` : "HAI FENG";
    this.text(cvText, bx + bw - 12 * s, by + 50 * s, p.carrierListDeg >= 10 ? RED : AMBER, "right", 7.8, 700);

    // Subtle non-text voice activity waveform badge below scoreboard.
    if (p.voice.isSpeaking) {
      const vy = by + bh + 16 * s;
      const vw = 160 * s;
      const vCol = p.voice.activeRole === "blue" || p.voice.activeRole === "pilotBlue" ? "#67e8f9" : p.voice.activeRole === "red" || p.voice.activeRole === "pilotRed" ? AMBER : "#e2e8f0";
      ctx.fillStyle = "rgba(2,10,22,0.72)";
      ctx.fillRect(cx - vw / 2, vy - 10 * s, vw, 20 * s);
      ctx.strokeStyle = vCol;
      ctx.strokeRect(cx - vw / 2, vy - 10 * s, vw, 20 * s);
      for (let i = 0; i < 4; i++) {
        const bhBar = (4 + Math.abs(Math.sin(this.time * 14 + i * 1.4)) * 9) * s;
        ctx.fillStyle = vCol;
        ctx.fillRect(cx - vw / 2 + (10 + i * 5) * s, vy - bhBar / 2, 3 * s, bhBar);
      }
      this.text(p.voice.activeSpeaker, cx + 10 * s, vy, vCol, "center", 8.5, 800);
    }

    // Place compact radar neatly in bottom-right above the camera dock.
    const r = (o.touch ? 48 : 68) * s;
    const rcx = this.w - r - 14 * s;
    const rcy = this.h - r - 56 * s;
    ctx.beginPath();
    ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(3,18,30,0.6)";
    ctx.fill();
    this.circle(rcx, rcy, r, this.color, 1.2);
    this.circle(rcx, rcy, r / 2, "rgba(150,255,210,0.2)", 1);
    const centerShip = world.ships[0]?.position ?? world.player.plane.position;
    const mapPt = (x: number, z: number) => {
      const dx = ((x - centerShip.x) / 3600) * r;
      const dz = ((z - centerShip.z) / 3600) * r;
      const dist = Math.hypot(dx, dz);
      const clampD = dist > r - 4 ? (r - 4) / dist : 1;
      return [rcx + dx * clampD, rcy + dz * clampD] as const;
    };
    for (const sh of world.ships) {
      if (sh.sunk) continue;
      const pt = mapPt(sh.position.x, sh.position.z);
      ctx.fillStyle = sh.classId === "carrier" ? AMBER : RED;
      ctx.fillRect(pt[0] - 3, pt[1] - 3, 6, 6);
    }
    for (const e of world.hostiles) {
      if (!e.alive) continue;
      const pt = mapPt(e.position.x, e.position.z);
      this.diamond(pt[0], pt[1], 3 * s, RED, 1.6);
    }
    for (const f of world.friendlies) {
      if (!f.alive) continue;
      const pt = mapPt(f.position.x, f.position.z);
      ctx.fillStyle = f === world.player.plane ? "#7dff9a" : BLUE;
      ctx.fillRect(pt[0] - 2.5, pt[1] - 2.5, 5, 5);
    }
  }

  /** Title card shown during the opening camera sweep. */
  intro(world: World, o: HudOptions) {
    const { ctx } = this;
    this.clear();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.s = clamp(Math.min(this.w, this.h) / 760, 0.66, 1.3) * o.scale;
    const y = this.h * 0.72;
    const { level, options } = world;
    this.panel(0, y - 40 * this.s, this.w, 100 * this.s);
    this.text(options.mode === "free" ? "FREE FLIGHT" : `MISSION ${options.levelNumber}`, this.w / 2, y - 20 * this.s, COLORS[o.color], "center", 13);
    this.text(level.name.toUpperCase(), this.w / 2, y + 8 * this.s, WHITE, "center", this.w < 640 ? 24 : 34, 800);
    this.text(o.touch ? "Tap to skip" : "Press Space to skip", this.w / 2, y + 42 * this.s, "rgba(255,255,255,0.7)", "center", 11);
    this.feed(o);
  }
}
