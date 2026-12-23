import { clamp01 } from "../core/math";
import type { DifficultyPreset, LevelConfig, TimeOfDay } from "../types";

/** Levels past the campaign are generated and keep getting harder. */
export function levelFor(n: number, campaign: readonly LevelConfig[]): LevelConfig {
  const index = Math.max(1, Math.floor(n));
  if (index <= campaign.length) return campaign[index - 1];
  const k = index - campaign.length;
  const base = campaign[campaign.length - 1];
  const times: TimeOfDay[] = ["golden", "night", "day", "dusk"];
  const carrierRun = k % 2 === 0;
  return {
    ...base,
    id: index,
    name: `Overwatch ${k}`,
    brief: carrierRun
      ? "A replacement carrier has arrived with a veteran air wing. Sink it."
      : "Reinforcements are massing. Break the screen and sweep the sky.",
    radio: `Wave ${k}. They are learning, Wraith. Stay sharp.`,
    timeOfDay: times[(k - 1) % times.length],
    objectives: carrierRun
      ? [{ type: "sink", ships: ["carrier"], count: 1, label: "Sink the carrier" }]
      : [
          { type: "air", count: 6 + k, label: "Shoot down interceptors" },
          { type: "sink", ships: ["destroyer", "frigate"], count: 2, label: "Sink escorts" },
        ],
    airborne: Math.min(7, base.airborne + Math.ceil(k / 2)),
    reserve: base.reserve + k * 3,
    maxAirborne: Math.min(9, base.maxAirborne + Math.ceil(k / 2)),
    launchInterval: Math.max(8, base.launchInterval - k),
    aiSkill: Math.min(1, base.aiSkill + k * 0.06),
    missileCooldown: Math.max(4.5, base.missileCooldown - k * 0.4),
    samInterval: Math.max(3, base.samInterval - k * 0.3),
    maxSams: Math.min(7, base.maxSams + Math.ceil(k / 2)),
    ciwsAccuracy: Math.min(0.75, base.ciwsAccuracy + k * 0.025),
    radarRange: base.radarRange * (1 + k * 0.05),
    enemyDamage: base.enemyDamage * (1 + k * 0.05),
    par: Math.round(base.par * (1 + k * 0.1)),
    parTime: base.parTime + k * 20,
  };
}

export function applyDifficulty(level: LevelConfig, preset: DifficultyPreset): LevelConfig {
  return {
    ...level,
    enemyDamage: level.enemyDamage * preset.enemyDamage,
    aiSkill: clamp01(level.aiSkill + preset.skill),
    ciwsAccuracy: clamp01(level.ciwsAccuracy * preset.ciws),
    samInterval: level.samInterval * preset.sam,
    missileCooldown: level.missileCooldown * preset.sam,
  };
}

const PEACEFUL = {
  airborne: 0,
  reserve: 0,
  launchInterval: 0,
  maxAirborne: 0,
  aiSkill: 0,
  missileCooldown: 99,
  samInterval: 0,
  maxSams: 0,
  ciwsAccuracy: 0,
  radarRange: 0,
  enemyDamage: 0,
  par: 1,
  parTime: 0,
  objectives: [],
};

export const FREE_FLIGHT: LevelConfig = {
  ...PEACEFUL,
  id: 0,
  name: "Free Flight",
  brief: "Open sea and open sky. No threats.",
  radio: "Range is yours, Wraith. Enjoy the view.",
  timeOfDay: "day",
  fleet: [],
};

export const ATTRACT: LevelConfig = {
  ...PEACEFUL,
  id: 0,
  name: "Menu",
  brief: "",
  radio: "",
  timeOfDay: "golden",
  fleet: ["carrier", "destroyer", "frigate", "frigate"],
};

export const AI_BATTLE_LEVEL: LevelConfig = {
  id: 8,
  name: "AI Fleet Battle",
  brief:
    "Fully autonomous AI showcase. Watch the 6th-gen XF-63 Wraith lead five Loyal Wingman drones against ten 5th-gen fighters launching rapidly off the aircraft carrier TIANLONG.",
  radio: "All aircraft under full AI combat control. Ten carrier fighters launching — enjoy the battle.",
  timeOfDay: "golden",
  fleet: ["carrier", "destroyer", "destroyer", "frigate", "frigate"],
  objectives: [{ type: "air", count: 10, label: "Carrier fighters shot down" }],
  airborne: 0,
  reserve: 10,
  launchInterval: 2.2,
  maxAirborne: 10,
  aiSkill: 0.72,
  missileCooldown: 9.5,
  samInterval: 11,
  maxSams: 2,
  ciwsAccuracy: 0.32,
  radarRange: 4400,
  enemyDamage: 0.85,
  par: 12000,
  parTime: 240,
  aiBattle: true,
};

export const PHANTOM_TIDE_LEVEL: LevelConfig = {
  id: 9,
  name: "Phantom Tide",
  brief:
    "Zero-player AI-vs-AI showcase (2038). Watch APEX-AI (F/X-27 APEX-1 + 5 specialized TALON loyal wingmen) duel DRAGON-AI (Type 003 carrier HAI FENG, 4 multistatic escorts, and 10 J-35 fighters led by ace LONG YA) across six dynamic phases with branching outcomes.",
  radio: "RESTRICTED WATERS — 2038. Both forces under autonomous AI command.",
  timeOfDay: "golden",
  fleet: ["carrier", "destroyer", "destroyer", "frigate", "frigate"],
  objectives: [
    { type: "air", count: 10, label: "Dragon Wing (J-35)" },
    { type: "sink", ships: ["carrier"], count: 1, label: "Disable HAI FENG" },
  ],
  airborne: 4,
  reserve: 6,
  launchInterval: 2.2,
  maxAirborne: 10,
  aiSkill: 0.78,
  missileCooldown: 8.5,
  samInterval: 10,
  maxSams: 3,
  ciwsAccuracy: 0.4,
  radarRange: 4800,
  enemyDamage: 0.9,
  par: 18000,
  parTime: 180,
  aiBattle: true,
  phantomTide: true,
};
