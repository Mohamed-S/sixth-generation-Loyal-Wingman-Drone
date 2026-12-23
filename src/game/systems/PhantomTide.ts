import {
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
} from "three";
import { clamp, lerp, lookQuat } from "../core/math";
import { AIPlane, type Aircraft, type Ship } from "../entities";
import type { World } from "../World";
import { VoiceSystem, type VoiceRole } from "./Voice";

export interface LedgerRow {
  side: "blue" | "red";
  weapon: string;
  initial: number;
  fired: number;
}

export interface PhantomTideBranches {
  decoyFooled: boolean;
  talon1Lost: boolean;
  apex1Lost: boolean;
  fortressHolds: boolean;
}

export type PhantomTideEnding =
  | "STRATEGIC VICTORY"
  | "MISSION PARTIAL"
  | "THE QUIET VICTORY"
  | "THE FORTRESS HOLDS";

export interface PhantomTideReport {
  ending: PhantomTideEnding;
  endingDetail: string;
  branches: PhantomTideBranches;
  blueSurvivors: string[];
  redSurvivors: string[];
  carrierStatus: "SUNK" | "CRIPPLED" | "HEAVILY DAMAGED";
  carrierListDeg: number;
  elapsedClock: string;
  ledger: LedgerRow[];
  showcased: string[];
}

export type PhantomCamHint = "god" | "apex" | "talon" | "carrier" | "dragon" | "underwater";

interface Beat {
  at: number; // real battle seconds (1:1 real time!)
  fired: boolean;
  run: () => void;
}

interface LaserBeam {
  core: Mesh;
  halo: Mesh;
  ttl: number;
  from: Vector3;
  to: Vector3;
}

interface GhostDecoy {
  readonly position: Vector3;
  readonly mesh: Mesh;
  active: boolean;
}

const TOTAL_CLOCK = 18 * 60; // 18:00 real-time battle clock
const CLOCK_SCALE = 1; // 1 real second = 1 battle second (normal time speed!)
const UP = new Vector3(0, 1, 0);

const formatClock = (s: number) => {
  const clamped = Math.max(0, Math.min(TOTAL_CLOCK, s));
  const m = Math.floor(clamped / 60);
  const sec = Math.floor(clamped % 60);
  return `T+${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};

/**
 * Real-time AI-vs-AI simulation director for Mission 9: PHANTOM TIDE.
 * - Normal 1:1 clock speed so every tactical phase unfolds clearly.
 * - All messages spoken via robotic Web Speech voices (zero text message clutter).
 * - Enhanced 3D laser plasma beams, wireframe decoy holograms, contrails, and capsize roll.
 * - Keeps APEX-1 + TALON-1..5 in crisp formation so the bottom-left 1/4 PiP camera frames all 6.
 */
export class PhantomTideDirector {
  readonly voice = new VoiceSystem();
  clock = 0;
  phase = 1;
  phaseTitle = "DANCE OF GHOSTS";
  speedMultiplier = 1;
  finished = false;
  timeScale = 1;
  private slowTimer = 0;

  bistaticActive = false;
  ewBlackout = 0;
  dewBudget = 6;
  dewRecharge = 0;
  carrierListDeg = 0;
  carrierSmokeActive = false;
  rescueBeacons: Vector3[] = [];
  readonly decoys: GhostDecoy[] = [];
  camHint: PhantomCamHint = "god";
  focusPoint = new Vector3(0, 100, -1600);
  focusPlane: AIPlane | null = null;
  skyProgress = 0; // 0 = golden, 1 = blood-orange dusk
  showcased: string[] = [];
  readonly branches: PhantomTideBranches;
  report: PhantomTideReport | null = null;

  readonly fired = {
    aim260: 0,
    aim9x: 0,
    ascm: 0,
    dew: 0,
    pl15: 0,
    pl10: 0,
    hhq9b: 0,
    hq10: 0,
  };

  private readonly beats: Beat[] = [];
  private readonly carrierOrigin = new Vector3(0, 0, -1900);
  private readonly laserCoreGeo = new CylinderGeometry(0.45, 0.7, 1, 10, 1, true);
  private readonly laserHaloGeo = new CylinderGeometry(1.8, 2.6, 1, 10, 1, true);
  private readonly laserCoreMat = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.98,
    depthWrite: false,
  });
  private readonly laserHaloMat = new MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  private readonly decoyGeo = new OctahedronGeometry(14, 1);
  private readonly decoyMat = new MeshBasicMaterial({
    color: 0xffb83d,
    wireframe: true,
    transparent: true,
    opacity: 0.85,
  });
  private readonly beams: LaserBeam[] = [];
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly q = new Quaternion();
  private ciwsTimer = 0;
  private ciwsBurstLeft = 0;
  private smokeTimer = 0;
  private contrailTimer = 0;
  private sonarTimer = 0;
  private capsizeActive = false;
  private capsizeTarget = 0;

  constructor(private readonly world: World) {
    const decoyFooled = Math.random() < 0.13;
    const talon1Lost = Math.random() < 0.2;
    const apex1Lost = Math.random() < 0.08;
    const fortressHolds = !talon1Lost && Math.random() < 0.04;
    this.branches = { decoyFooled, talon1Lost, apex1Lost, fortressHolds };

    for (let i = 0; i < 3; i++) {
      const mesh = new Mesh(this.decoyGeo, this.decoyMat);
      mesh.visible = false;
      this.world.root.add(mesh);
      this.decoys.push({ position: new Vector3(), mesh, active: false });
    }

    this.setupActors();
    this.registerBeats();
  }

  private get carrier(): Ship | undefined {
    return this.world.ships.find((s) => s.classId === "carrier");
  }

  private get apex() {
    return this.world.player.plane;
  }

  private talon(n: number) {
    return this.world.wingmen.planes[n - 1];
  }

  private dragon(n: number) {
    return this.world.hostiles[n - 1];
  }

  private setupActors() {
    const carrier = this.carrier;
    if (carrier) this.carrierOrigin.copy(carrier.position);

    this.apex.name = "APEX-1";
    this.apex.alive = true;
    this.apex.hp = this.apex.maxHp;
    this.apex.position.set(0, 920, 1200);
    this.apex.velocity.set(0, 0, -240);
    lookQuat(new Vector3(0, 0, -1), this.apex.quaternion);
    this.apex.savePrevious();

    const talonNames = ["TALON-1", "TALON-2", "TALON-3", "TALON-4", "TALON-5"];
    const offsets = [
      [0, -10, -58],
      [-42, 4, 16],
      [42, 4, 16],
      [-76, -8, 42],
      [76, -8, 42],
    ];
    this.world.wingmen.planes.forEach((w, i) => {
      w.name = talonNames[i];
      w.alive = true;
      w.hp = w.maxHp;
      w.position.set(offsets[i][0], this.apex.position.y + offsets[i][1], this.apex.position.z + offsets[i][2]);
      w.heading.set(0, 0, -1);
      w.speed = 240;
      w.velocity.set(0, 0, -240);
      lookQuat(w.heading, w.quaternion);
      w.savePrevious();
    });

    this.world.hostiles.forEach((d, i) => {
      d.name = `Dragon ${i + 1}`;
      d.position.set((i - 1.5) * 320, 980 + (i % 2) * 60, this.carrierOrigin.z + 1020);
      d.heading.set(0, 0, 1);
      d.speed = 215;
      d.velocity.set(0, 0, 215);
      lookQuat(d.heading, d.quaternion);
      d.state = "patrol";
      d.savePrevious();
    });

    this.world.interceptors.reserve = 0;

    this.say("sys", "Restricted waters, 2038. Phantom Tide autonomous simulation initiated. All aircraft under artificial intelligence command.", "DIRECTOR");
    this.say("blue", "Satellite refresh complete. Carrier Hai Feng located within eight kilometer error cone. Executing ingress seven.", "APEX-AI");
  }

  private addBeat(at: number, run: () => void) {
    this.beats.push({ at, fired: false, run });
  }

  private say(role: VoiceRole, text: string, speaker?: string, priority = false) {
    this.voice.say(text, role, speaker, priority);
  }

  private recordShowcase(title: string, spoken?: string) {
    if (!this.showcased.includes(title)) this.showcased.push(title);
    this.world.events.emit("sfx", { name: "ui", gain: 0.45 });
    if (spoken) this.say("sys", `System showcase: ${spoken}.`, "DIRECTOR");
  }

  private triggerSlowMo(duration: number, scale = 0.35) {
    this.timeScale = scale;
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  private fireLaser(from: Vector3, to: Vector3, duration = 0.9) {
    const core = new Mesh(this.laserCoreGeo, this.laserCoreMat);
    const halo = new Mesh(this.laserHaloGeo, this.laserHaloMat);
    this.world.root.add(core, halo);
    const beam: LaserBeam = { core, halo, ttl: duration, from: from.clone(), to: to.clone() };
    this.positionBeam(beam);
    this.beams.push(beam);
    this.world.events.emit("sfx", { name: "laser", gain: 1.0 });
  }

  private positionBeam(beam: LaserBeam) {
    const d = this.tmp.subVectors(beam.to, beam.from);
    const len = Math.max(1, d.length());
    const mid = this.tmp2.copy(beam.from).addScaledVector(d, 0.5);
    d.normalize();
    this.q.setFromUnitVectors(UP, d);
    for (const mesh of [beam.core, beam.halo]) {
      mesh.position.copy(mid);
      mesh.scale.set(1, len, 1);
      mesh.quaternion.copy(this.q);
    }
  }

  private destroyPlane(plane: Aircraft | undefined) {
    if (!plane || !plane.alive) return;
    plane.alive = false;
    plane.hp = 0;
    plane.model.group.visible = false;
    this.world.vfx.explosion(plane.position, 2.6);
    this.world.events.emit("sfx", { name: "bigExplosion", position: plane.position, gain: 1.0 });
    if (plane.side === "enemy") {
      this.rescueBeacons.push(new Vector3(plane.position.x, 4, plane.position.z));
    }
  }

  private fireVisualMissile(from: Vector3, to: Vector3, side: "friendly" | "enemy", kind: "aam" | "asm" | "sam" | "eaam", speed = 520) {
    const dir = this.tmp.subVectors(to, from).normalize();
    this.world.weapons.launch({
      kind,
      side,
      owner: null,
      position: from.clone(),
      direction: dir.clone(),
      speed,
      target: null,
      damage: 0,
    });
    this.world.events.emit("sfx", { name: kind === "sam" ? "sam" : "missile", position: from, gain: 0.78 });
  }

  private spawnDeckFighter(serial: number, isAce = false): AIPlane {
    const carrier = this.carrier;
    const plane = new AIPlane(
      isAce ? "LONG YA" : `Dragon ${serial}`,
      "enemy",
      9,
      100,
      this.world.options.aircraft.interceptor(),
    );
    const pos = carrier
      ? carrier.toWorld([-4, 24, -48], new Vector3())
      : new Vector3(this.carrierOrigin.x, 24, this.carrierOrigin.z - 48);
    const heading = carrier
      ? new Vector3(Math.sin(carrier.heading), 0.14, -Math.cos(carrier.heading)).normalize()
      : new Vector3(0, 0.14, 1).normalize();
    plane.position.copy(pos);
    plane.heading.copy(heading);
    plane.speed = 260;
    plane.velocity.copy(heading).multiplyScalar(plane.speed);
    lookQuat(heading, plane.quaternion);
    plane.state = "launch";
    plane.savePrevious();
    this.world.root.add(plane.model.group);
    this.world.hostiles.push(plane);
    this.world.events.emit("sfx", { name: "catapult", position: pos, gain: 0.9 });
    return plane;
  }

  private registerBeats() {
    // ================= PHASE 1: DANCE OF GHOSTS (0:00 - 2:30) =================
    this.addBeat(22, () => {
      this.camHint = "apex";
      this.say("blue", "Talon 1 detaching forward under full emission control. Adaptive visual camouflage engaged.", "APEX-AI");
      this.recordShowcase("ADAPTIVE VISUAL CAMOUFLAGE", "adaptive visual camouflage");
    });

    this.addBeat(62, () => {
      this.bistaticActive = true;
      this.camHint = "carrier";
      this.world.events.emit("sfx", { name: "sonar", gain: 0.85 });
      this.say("red", "Multistatic anti-stealth radar net active. Escort 1 transmitting. Escorts 3 and 4 receiving.", "DRAGON-AI");
      this.recordShowcase("MULTISTATIC ANTI-STEALTH RADAR", "multistatic anti-stealth radar");
    });

    this.addBeat(104, () => {
      this.camHint = "talon";
      this.focusPlane = this.talon(1);
      this.say("blue", "Passive optical track on four enemy fighters via contrails. Hostile emission control remains unaware.", "APEX-AI");
    });

    this.addBeat(132, () => {
      this.say("red", "Combat air patrol climbing to 38 thousand feet. Chin infrared trackers sweeping upward.", "DRAGON-AI");
    });

    // ================= PHASE 2: FIRST BLOOD IS A LIE (2:30 - 5:00) =================
    this.addBeat(150, () => {
      this.phase = 2;
      this.phaseTitle = "FIRST BLOOD IS A LIE";
      this.camHint = "god";
      const base = this.talon(1)?.position ?? this.apex.position;
      this.decoys[0].position.set(base.x - 520, 880, base.z - 260);
      this.decoys[1].position.set(base.x - 620, 910, base.z - 340);
      this.decoys[2].position.set(base.x - 430, 860, base.z - 350);
      this.decoys.forEach((d) => {
        d.active = true;
        d.mesh.position.copy(d.position);
        d.mesh.visible = true;
      });
      this.say("blue", "Phase two. First blood is a lie. Deploying three ghost F A 18 decoy signatures.", "APEX-AI");
      this.recordShowcase("ELECTRONIC ATTACK — GHOST FLEET", "electronic attack ghost fleet");
    });

    this.addBeat(188, () => {
      if (this.branches.decoyFooled) {
        this.say("red", "Three hostile contacts confirmed. Committing combat air patrol to intercept.", "DRAGON-AI");
        this.say("blue", "Branch event. Red took the decoy bait. Flank is wide open.", "APEX-AI");
      } else {
        this.say("red", "Kinematic anomaly detected. Zero turbulence buffet. Synthetic probability 87 percent. Decoy rejected. Tracing reverse bearing.", "DRAGON-AI");
        this.recordShowcase("AI DECOY DISCRIMINATION", "AI decoy discrimination");
      }
    });

    this.addBeat(238, () => {
      this.camHint = "dragon";
      this.focusPlane = this.dragon(2);
      this.decoys.forEach((d) => {
        d.active = false;
        d.mesh.visible = false;
      });
      this.say("pilotRed", "Radar is empty. Nothing is here.", "Dragon 2", true);
    });

    this.addBeat(268, () => {
      this.camHint = "carrier";
      const e1 = this.world.ships.find((s) => s.name === "ESCORT 1") ?? this.carrier;
      if (e1) {
        this.say("red", "Flicker contact at 60 percent confidence. Executing salvo on suspicion. Four H H Q 9 B missiles away.", "DRAGON-AI");
        for (let i = 0; i < 4; i++) {
          const from = e1.position.clone().add(new Vector3((i - 1.5) * 10, 18, 0));
          const to = i < 2 ? this.talon(1).position : this.apex.position;
          this.fireVisualMissile(from, to, "enemy", "sam", 560);
          this.fired.hhq9b++;
        }
      }
      this.recordShowcase("SALVO-ON-SUSPICION DOCTRINE", "salvo on suspicion");
    });

    // ================= PHASE 3: THE SKY ANSWERS BACK (5:00 - 8:00) =================
    this.addBeat(300, () => {
      this.phase = 3;
      this.phaseTitle = "THE SKY ANSWERS BACK";
      this.camHint = "apex";
      this.say("blue", "Phase three. The sky answers back. Four incoming missiles detected. Replanning branch C 4. Laser defense armed.", "APEX-AI");
    });

    this.addBeat(324, () => {
      this.camHint = "talon";
      this.focusPlane = this.talon(1);
      if (this.branches.talon1Lost) {
        this.destroyPlane(this.talon(1));
        this.say("blue", "Warning. Talon 1 destroyed by incoming missile. Electronic warfare edge degraded.", "APEX-AI", true);
      } else {
        this.world.weapons.dropFlares(this.talon(1), 10);
        this.world.vfx.explosion(this.talon(1).position.clone().add(new Vector3(0, -14, 95)), 1.7);
        this.say("blue", "Talon 1 executed 15 G dive with chaff curtain. Two missiles defeated at 400 feet.", "APEX-AI");
      }
    });

    this.addBeat(348, () => {
      this.camHint = "apex";
      this.triggerSlowMo(2.2, 0.35);
      const t1 = this.apex.position.clone().add(new Vector3(-90, -25, -420));
      const t2 = this.apex.position.clone().add(new Vector3(110, 15, -360));
      this.fireLaser(this.apex.position, t1, 1.15);
      this.fireLaser(this.apex.position, t2, 1.25);
      this.world.vfx.explosion(t1, 1.9);
      this.world.vfx.explosion(t2, 1.9);
      this.dewBudget -= 2;
      this.fired.dew += 2;
      this.say("blue", "Directed energy laser intercepts complete at 14 and 9 kilometers. Four shots remaining.", "APEX-AI");
      this.recordShowcase("DIRECTED ENERGY — POINT DEFENSE");
    });

    this.addBeat(378, () => {
      this.camHint = "god";
      const t2 = this.talon(2);
      const t3 = this.talon(3);
      for (let i = 0; i < 6; i++) {
        const shooter = i < 3 ? t2 : t3;
        if (shooter?.alive) {
          this.fireVisualMissile(shooter.position, this.dragon((i % 4) + 1).position, "friendly", "aam", 640);
          this.fired.aim260++;
        }
      }
      this.say("blue", "Rippling six AIM 260 missiles around the storm cell edge on dark datalink.", "APEX-AI");
      this.recordShowcase("WEATHER-ROUTED MISSILE TACTICS");
    });

    this.addBeat(412, () => {
      this.camHint = "dragon";
      this.focusPlane = this.dragon(1);
      this.destroyPlane(this.dragon(2));
      this.destroyPlane(this.dragon(3));
      this.say("blue", "Dragon 2 and Dragon 3 destroyed inside the no-escape zone.", "APEX-AI");
      this.say("red", "Dragon 1 and Dragon 4 cranking and beaming. Tracing datalink bearing.", "DRAGON-AI");
    });

    this.addBeat(442, () => {
      for (let i = 0; i < 4; i++) {
        const shooter = i < 2 ? this.dragon(1) : this.dragon(4);
        if (shooter?.alive) {
          this.fireVisualMissile(shooter.position, this.talon(2).position, "enemy", "eaam", 620);
          this.fired.pl15++;
        }
      }
      this.say("red", "Counter-salvo away. Four P L 15 missiles launched down the shooter bearing.", "DRAGON-AI");
    });

    this.addBeat(462, () => {
      this.camHint = "talon";
      this.focusPlane = this.talon(2);
      this.destroyPlane(this.talon(2));
      this.say("blue", "Talon 2 lost due to open weapon bay radar penalty. Exchange accepted: two fighters for one drone.", "APEX-AI");
      this.recordShowcase("BAY-OPEN STEALTH PENALTY");
    });

    // ================= PHASE 4: THE WALL AND THE ANVIL (8:00 - 13:00) =================
    this.addBeat(480, () => {
      this.phase = 4;
      this.phaseTitle = "THE WALL AND THE ANVIL";
      this.camHint = "carrier";
      this.say("red", "Phase four. The wall and the anvil. All three electromagnetic catapults cycling. Launching six J 35 fighters.", "DRAGON-AI");
      this.recordShowcase("EMALS SURGE LAUNCH");
      for (let s = 5; s <= 10; s++) this.spawnDeckFighter(s, s === 7);
      this.say("pilotRed", "Dragon's Fang, airborne. For the fleet.", "LONG YA");
    });

    this.addBeat(528, () => {
      this.camHint = "god";
      this.say("red", "Deploying rotating wall counter-ambush. Four fighters loud and high. Four silent and low.", "DRAGON-AI");
    });

    this.addBeat(562, () => {
      this.say("blue", "Pattern gap detected. Only four of eight fighters aggressive. Infrared sweep found four low flankers at 55 kilometers. Snap ambush armed.", "APEX-AI");
    });

    this.addBeat(594, () => {
      this.camHint = "talon";
      this.focusPlane = this.talon(3);
      this.recordShowcase("UNMANNED ENVELOPE — 15G REVERSAL");
      for (let i = 0; i < 4; i++) {
        this.fireVisualMissile(this.apex.position, this.dragon(8).position, "friendly", "aam", 660);
        this.fired.aim260++;
      }
      this.destroyPlane(this.dragon(8));
      this.destroyPlane(this.dragon(9));
      this.destroyPlane(this.dragon(10));
      this.say("blue", "Snap ambush complete. 15 G bat-turn reversals eliminated the masked flank element.", "APEX-AI");
    });

    this.addBeat(632, () => {
      const longYa = this.dragon(7);
      this.camHint = "dragon";
      this.focusPlane = longYa;
      this.say("pilotRed", "I borrow our dead for cover.", "LONG YA", true);
      this.fired.pl10 += 2;
      this.destroyPlane(this.talon(3));
      this.say("blue", "Talon 3 lost. Final sensor uplink complete.", "APEX-AI");
    });

    this.addBeat(668, () => {
      this.camHint = "apex";
      this.fired.aim260++;
      this.destroyPlane(this.dragon(4));
      const d1 = this.dragon(1);
      if (d1?.alive) {
        this.fireLaser(this.apex.position, d1.position, 1.15);
        this.dewBudget = Math.max(0, this.dewBudget - 1);
        this.fired.dew++;
        this.destroyPlane(d1);
      }
      this.recordShowcase("DEW — OFFENSIVE MODE");
      this.say("blue", `Offensive laser kill on Dragon 1 at 11 kilometers. Laser budget now ${this.dewBudget}.`, "APEX-AI");
    });

    this.addBeat(704, () => {
      this.fired.aim9x += 2;
      this.fired.pl15 += 2;
      this.destroyPlane(this.dragon(6));
      this.destroyPlane(this.dragon(5));
      this.say("blue", "Talon 5 scored two kills. Closing on the final bracket.", "APEX-AI");
    });

    this.addBeat(738, () => {
      this.camHint = "apex";
      if (this.branches.apex1Lost) {
        this.destroyPlane(this.apex);
        this.say("blue", "Critical alert. Apex 1 lost. Swarm command failover engaged. Talon 1 assuming command.", "APEX-AI", true);
        this.recordShowcase("SWARM COMMAND FAILOVER");
      } else {
        this.say("pilotBlue", "It's already decided, hasn't it.", "APEX-1", true);
        this.triggerSlowMo(2.4, 0.28);
        const t4 = this.talon(4);
        if (t4) {
          t4.position.copy(this.apex.position).add(new Vector3(45, 22, -65));
          this.destroyPlane(t4);
        }
        this.recordShowcase("SACRIFICIAL INTERCEPT — EXCHANGE LOGIC");
        this.say("blue", "Talon 4 sacrificial intercept authorized. Apex 1 survival raised to 93 percent. Acknowledged.", "APEX-AI");
      }
    });

    this.addBeat(770, () => {
      const longYa = this.dragon(7);
      this.camHint = "dragon";
      this.focusPlane = longYa;
      this.fired.aim9x += 2;
      this.say("pilotRed", "Tell my mother the sea remembers.", "LONG YA", true);
      this.destroyPlane(longYa);
      this.say("red", "Air wing lost. Shifting to fortress posture. Sea wiz guns autonomous.", "DRAGON-AI");
    });

    // ================= PHASE 5: THE FORTRESS ON THE SEA (13:00 - 17:00) =================
    this.addBeat(790, () => {
      this.phase = 5;
      this.phaseTitle = "THE FORTRESS ON THE SEA";
      this.camHint = "carrier";
      this.carrierSmokeActive = true;
      this.recordShowcase("FORTRESS DOCTRINE");
      this.say("red", "Phase five. The fortress on the sea. Contracting escort ring to 8 kilometers. Deploying multispectral smoke.", "DRAGON-AI");
    });

    this.addBeat(832, () => {
      this.camHint = "god";
      this.say("blue", "Three-axis saturation strike planned. Synchronized arrival within half a second.", "APEX-AI");
    });

    this.addBeat(900, () => {
      this.ewBlackout = this.branches.talon1Lost ? 8 : 20;
      this.say("blue", `Electronic warfare blackout active. Fire control suppressed for ${this.ewBlackout} seconds.`, "APEX-AI");
      this.recordShowcase("FIRE-CONTROL SUPPRESSION (EW)");
    });

    this.addBeat(928, () => {
      this.camHint = "carrier";
      const carrier = this.carrier;
      if (!carrier) return;
      const eastA = carrier.position.clone().add(new Vector3(980, 14, 60));
      const eastB = carrier.position.clone().add(new Vector3(1060, 14, -50));
      const westA = carrier.position.clone().add(new Vector3(-980, 14, -40));
      const westB = carrier.position.clone().add(new Vector3(-1060, 14, 70));
      this.fireVisualMissile(eastA, carrier.position, "friendly", "asm", 700);
      this.fireVisualMissile(eastB, carrier.position, "friendly", "asm", 700);
      this.fireVisualMissile(westA, carrier.position, "friendly", "asm", 700);
      this.fireVisualMissile(westB, carrier.position, "friendly", "asm", 700);
      this.fired.ascm += 4;
      this.fired.hq10 += 12;
      this.ciwsBurstLeft = 6.0;
      this.say("blue", "Four hypersonic sea-skimming missiles inbound from east and west.", "APEX-AI");
    });

    this.addBeat(942, () => {
      this.triggerSlowMo(2.0, 0.35);
      const carrier = this.carrier;
      if (carrier) {
        const intercept = carrier.position.clone().add(new Vector3(260, 18, 20));
        this.world.vfx.explosion(intercept, 2.2);
        this.world.events.emit("sfx", { name: "explosion", position: intercept, gain: 0.95 });
      }
      this.say("red", "Type 1130 sea wiz optical kill at three kilometers.", "DRAGON-AI");
      this.recordShowcase("CIWS — 11,000 RPM LAST-DITCH KILL");
    });

    this.addBeat(954, () => {
      const carrier = this.carrier;
      if (!carrier) return;
      if (this.branches.fortressHolds) {
        this.capsizeTarget = 9;
        this.world.vfx.explosion(carrier.toWorld([12, 28, 12], new Vector3()), 2.6);
        this.say("red", "Three of four hypersonics intercepted. Carrier Hai Feng holds.", "DRAGON-AI", true);
      } else if (this.branches.talon1Lost) {
        this.capsizeTarget = 16;
        this.world.vfx.explosion(carrier.toWorld([10, 32, 0], new Vector3()), 3.0);
        this.world.vfx.explosion(carrier.toWorld([-8, 24, -40], new Vector3()), 2.8);
        this.say("red", "Two penetrators struck. Flight deck disabled. Buoyancy holding.", "DRAGON-AI");
      } else {
        this.capsizeTarget = 42;
        this.world.vfx.explosion(carrier.toWorld([14, 38, 10], new Vector3()), 3.8);
        this.world.vfx.explosion(carrier.toWorld([-6, 25, -45], new Vector3()), 4.0);
        this.world.vfx.explosion(carrier.toWorld([0, 6, 30], new Vector3()), 4.2);
        this.world.events.emit("sfx", { name: "bigExplosion", position: carrier.position, gain: 1 });
        this.say("blue", "Three direct hits confirmed. Island superstructure, waist catapult, and waterline breached.", "APEX-AI");
        this.recordShowcase("CASCADING DAMAGE & BUOYANCY MODEL");
      }
    });

    this.addBeat(978, () => {
      if (!this.branches.fortressHolds && !this.branches.talon1Lost) {
        this.capsizeActive = true;
        this.say("pa", "All hands, abandon ship. All hands, abandon ship.", "HAI FENG PA", true);
        this.recordShowcase("DAMAGE-CONTROL AI & ABANDON SHIP");
      }
    });

    this.addBeat(1022, () => {
      if (!this.branches.fortressHolds && !this.branches.talon1Lost) {
        this.camHint = "underwater";
        this.triggerSlowMo(2.2, 0.35);
        this.say("sys", "Ships are not blown out of the sea. They are opened to it.", "DIRECTOR");
      }
    });

    // ================= PHASE 6: SILVER OVER THE GRAVEYARD (17:00 - 18:00) =================
    this.addBeat(1030, () => {
      this.phase = 6;
      this.phaseTitle = "SILVER OVER THE GRAVEYARD";
      this.camHint = "apex";
      if (!this.branches.apex1Lost) {
        this.say("pilotBlue", "They fought well.", "APEX-1", true);
      } else {
        this.say("sys", "Autonomous mission complete. Zero human voices recorded.", "DIRECTOR");
      }
    });

    this.addBeat(1078, () => {
      this.complete();
    });
  }

  private complete() {
    if (this.finished) return;
    this.finished = true;
    this.timeScale = 1;

    let ending: PhantomTideEnding = "STRATEGIC VICTORY";
    let endingDetail = "HAI FENG capsized & sunk after 3-axis saturation strike. All 10 carrier fighters eliminated.";
    let carrierStatus: PhantomTideReport["carrierStatus"] = "SUNK";

    if (this.branches.fortressHolds) {
      ending = "THE FORTRESS HOLDS";
      endingDetail = "Alternate Ending C: Type 1130 CIWS intercepted 3 of 4 hypersonics. HAI FENG survived burning — Red tactical victory.";
      carrierStatus = "HEAVILY DAMAGED";
    } else if (this.branches.talon1Lost) {
      ending = "MISSION PARTIAL";
      endingDetail = "Alternate Ending A: TALON-1 fell in Phase 3, shrinking the EW blackout window. HAI FENG survived crippled.";
      carrierStatus = "CRIPPLED";
    } else if (this.branches.apex1Lost) {
      ending = "THE QUIET VICTORY";
      endingDetail = "Alternate Ending B: LONG YA downed APEX-1 in Phase 4. TALON-1 assumed swarm command and finished the carrier without a human voice.";
      carrierStatus = "SUNK";
    }

    const blueSurvivors = this.world.friendlies.filter((p) => p.alive).map((p) => p.name);
    const redSurvivors = this.world.hostiles.filter((p) => p.alive).map((p) => p.name);

    this.report = {
      ending,
      endingDetail,
      branches: { ...this.branches },
      blueSurvivors,
      redSurvivors,
      carrierStatus,
      carrierListDeg: Math.round(this.carrierListDeg),
      elapsedClock: formatClock(this.clock),
      ledger: [
        { side: "blue", weapon: "AIM-260 JATM", initial: 14, fired: this.fired.aim260 },
        { side: "blue", weapon: "AIM-9X SRAAM", initial: 4, fired: this.fired.aim9x },
        { side: "blue", weapon: "Hypersonic ASCM", initial: 6, fired: this.fired.ascm },
        { side: "blue", weapon: "300 kW DEW Laser", initial: 6, fired: this.fired.dew },
        { side: "red", weapon: "PL-15 VLRAAM", initial: 40, fired: this.fired.pl15 },
        { side: "red", weapon: "PL-10 SRAAM", initial: 20, fired: this.fired.pl10 },
        { side: "red", weapon: "HHQ-9B SAM", initial: 48, fired: this.fired.hhq9b },
        { side: "red", weapon: "HQ-10 SAM", initial: 96, fired: this.fired.hq10 },
      ],
      showcased: [...this.showcased],
    };
  }

  skipToReport() {
    this.complete();
  }

  toggleSpeed() {
    this.speedMultiplier = this.speedMultiplier === 1 ? 2 : this.speedMultiplier === 2 ? 4 : 1;
  }

  update(rawDt: number) {
    if (this.finished) return;

    if (this.slowTimer > 0) {
      this.slowTimer -= rawDt;
      if (this.slowTimer <= 0) this.timeScale = 1;
    }

    const dt = rawDt * this.timeScale * this.speedMultiplier;
    this.clock = Math.min(TOTAL_CLOCK, this.clock + dt * CLOCK_SCALE);
    this.skyProgress = clamp((this.clock - 360) / 680, 0, 1);

    this.dewRecharge += dt * CLOCK_SCALE;
    if (this.dewRecharge >= 90 && this.dewBudget < 6) {
      this.dewRecharge = 0;
      this.dewBudget++;
    }

    if (this.ewBlackout > 0) this.ewBlackout = Math.max(0, this.ewBlackout - dt * 0.6);

    if (this.bistaticActive && this.phase < 5) {
      this.sonarTimer -= rawDt;
      if (this.sonarTimer <= 0) {
        this.sonarTimer = 14;
        this.world.events.emit("sfx", { name: "sonar", gain: 0.4 });
      }
    }

    for (const beat of this.beats) {
      if (!beat.fired && this.clock >= beat.at) {
        beat.fired = true;
        beat.run();
      }
    }

    // Animate dual-core 3D laser beams.
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.ttl -= rawDt;
      if (b.ttl <= 0) {
        b.core.removeFromParent();
        b.halo.removeFromParent();
        this.beams.splice(i, 1);
      } else {
        this.positionBeam(b);
      }
    }

    this.choreographPlanes(dt);
    this.updateCiws(dt);
    this.updateCarrier(dt);
  }

  private choreographPlanes(dt: number) {
    const carrier = this.carrier;
    const cPos = carrier?.position ?? this.carrierOrigin;
    const t = this.clock * 0.012;

    // Keep APEX-1 and all 5 TALON drones in a crisp, legible formation
    // so the bottom-left 1/4 PiP camera always frames all 6 together cleanly!
    const orbitR = this.phase === 1 ? 2250 : this.phase === 2 ? 1850 : this.phase === 3 ? 1350 : this.phase === 4 ? 1050 : 1200;
    const alt = this.phase === 5 ? 210 : this.phase === 6 ? 680 : 640;
    const leadX = cPos.x + Math.sin(t) * orbitR;
    const leadZ = cPos.z + Math.cos(t) * orbitR * 0.78 + (this.phase <= 2 ? 520 : 0);

    if (this.apex.alive) {
      this.steerToward(this.apex, leadX, alt, leadZ, 195, dt);
      this.apex.setExhaust(this.phase >= 3 ? 4.4 : 2.2);
    }

    // Tight V/diamond tactical offsets around the lead position.
    const formOffsets = [
      [0, -10, -56],   // TALON-1 point scout
      [-46, 8, 12],    // TALON-2 left wing
      [46, 8, 12],     // TALON-3 right wing
      [-84, -8, 42],   // TALON-4 outer left
      [84, -8, 42],    // TALON-5 outer right
    ];
    const headingDir = this.apex.velocity.lengthSq() > 1 ? this.tmp.copy(this.apex.velocity).normalize() : new Vector3(0, 0, -1);
    const yaw = Math.atan2(headingDir.x, -headingDir.z);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    this.world.wingmen.planes.forEach((w, i) => {
      if (!w.alive) return;
      const [ox, oy, oz] = formOffsets[i];
      const wx = leadX + ox * cosY - oz * sinY;
      const wz = leadZ + ox * sinY + oz * cosY;
      this.steerToward(w, wx, alt + oy, wz, 205, dt);
      w.setExhaust(this.phase >= 3 ? 4.2 : 2.1);
    });

    // Red fighters orbit & dogfight tightly around the carrier/battle area.
    this.world.hostiles.forEach((h, i) => {
      if (!h.alive) return;
      if (h.state === "launch") {
        h.speed = 240;
        h.velocity.copy(h.heading).multiplyScalar(h.speed);
        h.position.addScaledVector(h.velocity, dt);
        h.heading.y = clamp(h.heading.y + dt * 0.22, 0, 0.34);
        h.heading.normalize();
        lookQuat(h.heading, h.quaternion);
        if (h.position.y > 260) h.state = "attack";
        h.setExhaust(5.0);
        return;
      }
      const ang = -t * (1.25 + (i % 3) * 0.14) + i * 0.9;
      const hr = this.phase >= 4 ? 760 + (i % 3) * 200 : 1180 + (i % 2) * 220;
      const hy = i >= 6 && this.phase === 4 ? 220 : 540 + (i % 3) * 90;
      this.steerToward(h, cPos.x + Math.sin(ang) * hr, hy, cPos.z + Math.cos(ang) * hr, 225, dt);
      h.setExhaust(this.phase >= 4 ? 4.8 : 2.4);
    });

    // Rotate & drift holographic wireframe decoys in Phase 2.
    for (const d of this.decoys) {
      if (!d.active) continue;
      d.position.z += 28 * dt;
      d.mesh.position.copy(d.position);
      d.mesh.rotation.y += dt * 1.6;
      d.mesh.rotation.x += dt * 0.7;
    }

    // Soft vapor/smoke contrails for cinematic depth at 30 FPS.
    this.contrailTimer -= dt;
    if (this.contrailTimer <= 0) {
      this.contrailTimer = 0.22;
      if (this.apex.alive) this.world.vfx.smoke(this.apex.position, 0.28, false);
      for (const w of this.world.wingmen.planes) {
        if (w.alive && this.phase >= 2) this.world.vfx.smoke(w.position, 0.22, false);
      }
    }

    this.focusPoint.copy(cPos).setY(this.phase === 5 ? 45 : 180);
  }

  private steerToward(plane: { position: Vector3; velocity: Vector3; quaternion: Quaternion }, tx: number, ty: number, tz: number, speed: number, dt: number) {
    this.tmp.set(tx - plane.position.x, ty - plane.position.y, tz - plane.position.z);
    if (this.tmp.lengthSq() < 1) return;
    this.tmp.normalize().multiplyScalar(speed);
    plane.velocity.lerp(this.tmp, 1 - Math.exp(-2.8 * dt));
    plane.position.addScaledVector(plane.velocity, dt);
    if (plane.velocity.lengthSq() > 1) {
      this.tmp2.copy(plane.velocity).normalize();
      lookQuat(this.tmp2, this.q);
      plane.quaternion.slerp(this.q, 1 - Math.exp(-4.5 * dt));
    }
  }

  private updateCiws(dt: number) {
    const carrier = this.carrier;
    if (!carrier || this.ciwsBurstLeft <= 0) return;
    this.ciwsBurstLeft -= dt;
    this.ciwsTimer -= dt;
    if (this.ciwsTimer > 0) return;
    this.ciwsTimer = 0.045;
    const gunPos = carrier.toWorld([16, 26, 20], new Vector3());
    const target = carrier.position.clone().add(new Vector3(450, 14, (Math.random() - 0.5) * 40));
    const vel = target.sub(gunPos).normalize().multiplyScalar(980);
    this.world.weapons.fireBullet(gunPos, vel, 0.9, 0, "enemy", null, true);
    this.world.events.emit("sfx", { name: "ciws", position: gunPos, gain: 0.85 });
  }

  private updateCarrier(dt: number) {
    const carrier = this.carrier;
    if (!carrier) return;

    if (this.capsizeTarget > 0) {
      this.carrierListDeg = lerp(this.carrierListDeg, this.capsizeTarget, 1 - Math.exp(-0.28 * dt));
      carrier.customRoll = (this.carrierListDeg * Math.PI) / 180;
    }

    if (this.capsizeActive) {
      this.carrierListDeg = Math.min(82, this.carrierListDeg + 1.8 * dt);
      carrier.customRoll = (this.carrierListDeg * Math.PI) / 180;
      carrier.customHeave = Math.max(-36, -(Math.max(0, this.carrierListDeg - 18) * 0.55));
    }

    if (this.carrierSmokeActive) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.14;
        const p = carrier.toWorld([(Math.random() - 0.5) * 18, 22, (Math.random() - 0.5) * 90], this.tmp);
        this.world.vfx.smoke(p, 2.8, this.capsizeTarget > 0 && Math.random() < 0.72);
      }
    }
  }

  dispose() {
    this.voice.dispose();
    for (const b of this.beams) {
      b.core.removeFromParent();
      b.halo.removeFromParent();
    }
    this.beams.length = 0;
    for (const d of this.decoys) d.mesh.removeFromParent();
    this.decoys.length = 0;
    this.laserCoreGeo.dispose();
    this.laserHaloGeo.dispose();
    this.laserCoreMat.dispose();
    this.laserHaloMat.dispose();
    this.decoyGeo.dispose();
    this.decoyMat.dispose();
  }
}
