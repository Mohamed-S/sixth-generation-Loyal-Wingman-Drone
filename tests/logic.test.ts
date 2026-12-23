import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { AIRCRAFT, CAMPAIGN, DIFFICULTY, SHIPS } from "../src/game/config";
import { forwardOf, headingDeg } from "../src/game/core/math";
import { careerScore, defaultSave, migrate, recordResult } from "../src/game/core/save";
import { applyShipDamage, createShipHealth, isOnline } from "../src/game/logic/damage";
import { computeSignature, isTracked, stepDetection } from "../src/game/logic/detection";
import { MAX_BANK, bankAngle, createFlightState, stepFlight, type FlightControls, type FlightState } from "../src/game/logic/flight";
import { applyDifficulty, levelFor } from "../src/game/logic/levels";
import { award, createScore, finalizeScore, rankFor, tickCombo } from "../src/game/logic/scoring";
import { checkCone, stepLock } from "../src/game/logic/targeting";

const DT = 1 / 60;
const ASSISTED = { autoLevel: true, autoGcas: true };
const NONE: FlightControls = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, brake: false };

function run(state: FlightState, seconds: number, controls: Partial<FlightControls> = {}, assists = ASSISTED) {
  for (let t = 0; t < seconds; t += DT) stepFlight(state, { ...NONE, ...controls }, AIRCRAFT.player, DT, assists);
  return state;
}
const fresh = (altitude = 1000, throttle = 0.75) => createFlightState(new Vector3(0, altitude, 0), new Quaternion(), new Vector3(), 230, throttle);
const heading = (s: FlightState) => headingDeg(forwardOf(s.quaternion));

describe("flight model", () => {
  it("settles to a cruise speed, and afterburner goes faster", () => {
    const cruise = run(fresh(1000, 1), 30).speed;
    expect(cruise).toBeGreaterThan(240);
    expect(cruise).toBeLessThan(285);
    expect(run(fresh(1000, 1), 30, { afterburner: true }).speed).toBeGreaterThan(cruise + 60);
  });

  it("stalls when climbing at idle", () => {
    const s = fresh(2000, 0);
    let stalled = false;
    for (let i = 0; i < 600 && !stalled; i++) {
      stepFlight(s, { ...NONE, pitch: 1 }, AIRCRAFT.player, DT, ASSISTED);
      stalled = s.stalled;
    }
    expect(stalled).toBe(true);
  });

  it("turns toward the stick without rolling past the assist limit", () => {
    const s = fresh();
    run(s, 1.5, { roll: 1 });
    expect(heading(s)).toBeGreaterThan(15);
    expect(heading(s)).toBeLessThan(180);
    run(s, 3, { roll: 1 });
    expect(bankAngle(s.quaternion)).toBeLessThan(MAX_BANK + 0.05);
    expect(bankAngle(s.quaternion)).toBeGreaterThan(0.9);
  });

  it("still dives and turns the right way with nose-down input while banked", () => {
    const s = fresh();
    run(s, 0.8, { roll: 1 });
    const before = heading(s);
    const altitude = s.position.y;
    run(s, 0.8, { roll: 1, pitch: -0.6 });
    expect(heading(s)).toBeGreaterThan(before);
    expect(s.position.y).toBeLessThan(altitude);
  });

  it("levels the wings when the stick is released", () => {
    const s = run(fresh(), 1, { roll: -1 });
    run(s, 2);
    expect(Math.abs(bankAngle(s.quaternion))).toBeLessThan(0.05);
  });

  it("allows full rolls with assist off", () => {
    const s = fresh();
    let most = 0;
    for (let i = 0; i < 90; i++) {
      stepFlight(s, { ...NONE, roll: 1 }, AIRCRAFT.player, DT, { autoLevel: false, autoGcas: false });
      most = Math.max(most, Math.abs(bankAngle(s.quaternion)));
    }
    expect(most).toBeGreaterThan(2.5);
  });

  it("auto-GCAS keeps a full dive out of the water", () => {
    const s = fresh(900, 1);
    let lowest = Infinity;
    for (let i = 0; i < 900; i++) {
      stepFlight(s, { ...NONE, pitch: -1 }, AIRCRAFT.player, DT, ASSISTED);
      lowest = Math.min(lowest, s.position.y);
    }
    expect(lowest).toBeGreaterThan(3);
  });
});

describe("targeting", () => {
  const origin = new Vector3();
  const forward = new Vector3(0, 0, -1);
  it("respects cone angle and range", () => {
    expect(checkCone(origin, forward, new Vector3(0, 0, -1000), 30, 2000).inside).toBe(true);
    expect(checkCone(origin, forward, new Vector3(1000, 0, -1000), 30, 2000).inside).toBe(false);
    expect(checkCone(origin, forward, new Vector3(0, 0, -3000), 30, 2000).inside).toBe(false);
  });
  it("builds lock over time and loses it faster", () => {
    let lock = 0;
    for (let i = 0; i < 30; i++) lock = stepLock(lock, true, 1, DT);
    expect(lock).toBeCloseTo(0.5, 1);
    for (let i = 0; i < 30; i++) lock = stepLock(lock, false, 1, DT);
    expect(lock).toBe(0);
  });
});

describe("radar detection", () => {
  const quiet = computeSignature({ throttle: 0.4, afterburner: false, bayOpen: false, altitude: 60, aspect: 0 });
  const loud = computeSignature({ throttle: 1, afterburner: true, bayOpen: true, altitude: 1500, aspect: 1 });
  it("makes a stealth approach very different from a loud one", () => {
    expect(quiet).toBeLessThan(0.4);
    expect(loud).toBeGreaterThan(quiet * 6);
  });
  it("fills inside range, drains outside, and holds with hysteresis", () => {
    expect(stepDetection(0.5, 500, 2000, 1)).toBeGreaterThan(0.5);
    expect(stepDetection(0.5, 2500, 2000, 1)).toBeLessThan(0.5);
    expect(isTracked(1, false)).toBe(true);
    expect(isTracked(0.7, true)).toBe(true);
    expect(isTracked(0.7, false)).toBe(false);
    expect(isTracked(0.4, true)).toBe(false);
  });
});

describe("component damage", () => {
  it("destroys a zone once, hurts the hull and eventually sinks", () => {
    const h = createShipHealth(SHIPS.frigate.hull, SHIPS.frigate.zones);
    expect(isOnline(h, "radar")).toBe(true);
    const first = applyShipDamage(h, "radar", 1000);
    expect(first.destroyed?.type).toBe("radar");
    expect(isOnline(h, "radar")).toBe(false);
    expect(applyShipDamage(h, "radar", 10).destroyed).toBeNull();
    expect(applyShipDamage(h, "hull", 100000).sunk).toBe(true);
    expect(applyShipDamage(h, "hull", 10).sunk).toBe(false);
  });
});

describe("score", () => {
  it("chains a combo multiplier that expires", () => {
    const s = createScore();
    expect(award(s, 500)).toBe(500);
    expect(award(s, 500)).toBe(750);
    tickCombo(s, 11);
    expect(award(s, 500)).toBe(500);
  });
  it("grades and applies difficulty", () => {
    expect(rankFor(1300, 1000)).toBe("S");
    expect(rankFor(900, 1000)).toBe("B");
    const tally = { success: true, combat: 2000, level: 2, time: 100, parTime: 160, par: 5000, hull: 0.5, wingmen: 4, ghost: true, difficulty: 1 };
    const normal = finalizeScore(tally);
    expect(normal.lines.some((l) => l.label.startsWith("Ghost"))).toBe(true);
    expect(finalizeScore({ ...tally, difficulty: 1.5 }).total).toBe(Math.round(normal.total * 1.5));
    expect(finalizeScore({ ...tally, success: false }).rank).toBe("D");
  });
});

describe("levels", () => {
  it("has a 7 mission campaign whose objectives are achievable", () => {
    expect(CAMPAIGN).toHaveLength(7);
    for (const level of CAMPAIGN) {
      for (const o of level.objectives) {
        if (o.type === "air") expect(level.airborne + level.reserve).toBeGreaterThanOrEqual(o.count);
        if (o.type === "sink") expect(level.fleet.filter((s) => o.ships.includes(s)).length).toBeGreaterThanOrEqual(o.count);
        if (o.type === "scan") expect(level.fleet.length).toBeGreaterThanOrEqual(o.count);
        if (o.type === "zone") {
          const zones = level.fleet.filter((s) => !o.ship || s === o.ship).flatMap((s) => SHIPS[s].zones.filter((z) => z.type === o.zone));
          expect(zones.length).toBeGreaterThanOrEqual(o.count);
        }
      }
    }
  });
  it("keeps getting harder after the campaign", () => {
    const a = levelFor(8, CAMPAIGN);
    const b = levelFor(14, CAMPAIGN);
    expect(b.reserve).toBeGreaterThan(a.reserve);
    expect(b.aiSkill).toBeGreaterThanOrEqual(a.aiSkill);
    expect(b.enemyDamage).toBeGreaterThan(a.enemyDamage);
    expect(b.samInterval).toBeLessThan(a.samInterval);
    expect(b.ciwsAccuracy).toBeGreaterThan(a.ciwsAccuracy);
  });
  it("scales with difficulty", () => {
    const base = CAMPAIGN[3];
    expect(applyDifficulty(base, DIFFICULTY.ace).enemyDamage).toBeGreaterThan(applyDifficulty(base, DIFFICULTY.rookie).enemyDamage);
  });
});

describe("save data", () => {
  it("survives garbage and future versions", () => {
    expect(migrate("nonsense")).toEqual(defaultSave());
    expect(migrate({ version: 99, unlocked: 5 })).toEqual(defaultSave());
    const partial = migrate({ version: 1, unlocked: 3, settings: { invertPitch: true, master: "loud" } });
    expect(partial.unlocked).toBe(3);
    expect(partial.settings.invertPitch).toBe(true);
    expect(partial.settings.master).toBe(defaultSave().settings.master);
  });
  it("unlocks the next level and keeps the best score", () => {
    let save = recordResult(defaultSave(), 1, 4000, "B", true);
    save = recordResult(save, 1, 3000, "C", true);
    expect(save.unlocked).toBe(2);
    expect(save.best["1"].score).toBe(4000);
    expect(recordResult(save, 2, 9999, "D", false).unlocked).toBe(2);
    expect(careerScore(save)).toBe(4000);
  });
});
