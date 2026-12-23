export type TimeOfDay = "day" | "golden" | "dusk" | "night";
export type ShipClassId = "carrier" | "destroyer" | "frigate";
export type ZoneType = "radar" | "deck" | "hangar" | "engines" | "ciws" | "vls" | "hull";
export type DifficultyId = "rookie" | "veteran" | "ace";
export type DetectionStatus = "hidden" | "painted" | "tracked";
export type CameraMode = "chase" | "cockpit";
export type SpectatorCam = "auto" | "wraith" | "drone" | "carrier" | "bandit" | "god";
export type WingOrder = "cover" | "attack" | "break" | "regroup";
export type WingMode = "formup" | "escort" | "attack" | "evade" | "return";
export type WorldMode = "mission" | "free" | "attract";

export type Objective =
  | { type: "air"; count: number; label: string }
  | { type: "zone"; zone: ZoneType; ship?: ShipClassId; count: number; label: string }
  | { type: "sink"; ships: ShipClassId[]; count: number; label: string }
  | { type: "scan"; count: number; label: string };

export interface LevelConfig {
  id: number;
  name: string;
  brief: string;
  radio: string;
  timeOfDay: TimeOfDay;
  fleet: ShipClassId[];
  objectives: Objective[];
  airborne: number;
  reserve: number;
  launchInterval: number;
  maxAirborne: number;
  aiSkill: number;
  missileCooldown: number;
  samInterval: number;
  maxSams: number;
  ciwsAccuracy: number;
  radarRange: number;
  enemyDamage: number;
  par: number;
  parTime: number;
  aiBattle?: boolean;
  phantomTide?: boolean;
}

export interface DifficultyPreset {
  label: string;
  blurb: string;
  enemyDamage: number;
  skill: number;
  ciws: number;
  sam: number;
  score: number;
}

export interface ShipZoneConfig {
  id: string;
  type: ZoneType;
  pos: number[];
  radius: number;
  hp: number;
}

export interface ShipClassConfig {
  label: string;
  length: number;
  beam: number;
  deck: number;
  hull: number;
  speed: number;
  sam: number[];
  zones: ShipZoneConfig[];
  boxes: { c: number[]; s: number[] }[];
}

export interface InputFrame {
  pitch: number;
  roll: number;
  yaw: number;
  throttleDelta: number;
  afterburner: boolean;
  brake: boolean;
  gun: boolean;
}

export type Action =
  | "missile"
  | "bomb"
  | "flare"
  | "target"
  | "cmdAttack"
  | "cmdCover"
  | "cmdBreak"
  | "cmdRegroup"
  | "camera"
  | "pause"
  | "mute"
  | "debug";
