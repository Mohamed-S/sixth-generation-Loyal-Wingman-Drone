import { loadSave, type SaveData } from "../game/core/save";
import { createStore } from "../game/core/store";
import type { MissionResult } from "../game/systems/Mission";

export type Screen = "loading" | "menu" | "briefing" | "playing" | "paused" | "debrief" | "error";

export interface DebugInfo {
  fps: number;
  ms: number;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  pixelRatio: number;
  bloom: boolean;
  entities: number;
}

export interface UIState {
  screen: Screen;
  progress: number;
  progressLabel: string;
  level: number;
  free: boolean;
  save: SaveData;
  result: MissionResult | null;
  touch: boolean;
  muted: boolean;
  debug: DebugInfo | null;
  error: string;
}

export function createUIStore() {
  const save = loadSave();
  return createStore<UIState>({
    screen: "loading",
    progress: 0,
    progressLabel: "Starting",
    level: save.unlocked,
    free: false,
    save,
    result: null,
    touch: typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches,
    muted: false,
    debug: null,
    error: "",
  });
}

export type UIStore = ReturnType<typeof createUIStore>;
