import type { DifficultyId } from "../types";

export interface Settings {
  difficulty: DifficultyId;
  invertPitch: boolean;
  assist: boolean;
  autoGcas: boolean;
  master: number;
  music: number;
  sfx: number;
  quality: "auto" | "high" | "low";
  hudColor: "green" | "amber" | "cyan";
  hudScale: number;
  shake: boolean;
  debug: boolean;
}

export interface BestResult {
  score: number;
  rank: string;
}

export interface SaveData {
  version: number;
  unlocked: number;
  best: Record<string, BestResult>;
  settings: Settings;
}

export const SAVE_VERSION = 1;
export const SAVE_KEY = "sixthgen.save";

export const DEFAULT_SETTINGS: Settings = {
  difficulty: "veteran",
  invertPitch: false,
  assist: true,
  autoGcas: true,
  master: 0.8,
  music: 0.5,
  sfx: 0.8,
  quality: "auto",
  hudColor: "green",
  hudScale: 1,
  shake: true,
  debug: true,
};

export function defaultSave(): SaveData {
  return { version: SAVE_VERSION, unlocked: 1, best: {}, settings: { ...DEFAULT_SETTINGS } };
}

/** Accepts anything read from storage and returns a valid, current-version save. */
export function migrate(raw: unknown): SaveData {
  const base = defaultSave();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<SaveData>;
  if (typeof r.version !== "number" || r.version > SAVE_VERSION) return base;
  const unlocked = typeof r.unlocked === "number" && r.unlocked >= 1 ? Math.floor(r.unlocked) : 1;
  const best: Record<string, BestResult> = {};
  if (r.best && typeof r.best === "object") {
    for (const [key, value] of Object.entries(r.best)) {
      if (value && typeof value.score === "number") best[key] = { score: value.score, rank: String(value.rank) };
    }
  }
  const settings = { ...base.settings } as unknown as Record<string, unknown>;
  if (r.settings && typeof r.settings === "object") {
    const stored = r.settings as unknown as Record<string, unknown>;
    for (const key of Object.keys(settings)) {
      if (typeof stored[key] === typeof settings[key]) settings[key] = stored[key];
    }
  }
  return { version: SAVE_VERSION, unlocked, best, settings: settings as unknown as Settings };
}

export function loadSave(): SaveData {
  try {
    const text = globalThis.localStorage?.getItem(SAVE_KEY);
    return migrate(text ? JSON.parse(text) : null);
  } catch {
    return defaultSave();
  }
}

export function writeSave(data: SaveData) {
  try {
    globalThis.localStorage?.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Storage can be unavailable (private mode, sandboxed iframe); play continues without saving.
  }
}

export function recordResult(save: SaveData, level: number, score: number, rank: string, success: boolean): SaveData {
  const best = { ...save.best };
  const previous = best[level];
  if (success && (!previous || score > previous.score)) best[level] = { score, rank };
  return { ...save, best, unlocked: success ? Math.max(save.unlocked, level + 1) : save.unlocked };
}

export const careerScore = (save: SaveData) => Object.values(save.best).reduce((sum, b) => sum + b.score, 0);
