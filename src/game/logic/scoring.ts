export const POINTS = {
  interceptor: 500,
  radar: 400,
  ciws: 200,
  vls: 300,
  engines: 350,
  hangar: 500,
  deck: 600,
  hull: 0,
  frigate: 1500,
  destroyer: 2000,
  carrier: 5000,
  scan: 700,
  decoy: 75,
} as const;

export const COMBO_WINDOW = 10;

export interface ScoreState {
  total: number;
  combo: number;
  comboTimer: number;
}

export const createScore = (): ScoreState => ({ total: 0, combo: 1, comboTimer: 0 });

/** Adds points; kills in quick succession build a multiplier up to x3. */
export function award(s: ScoreState, base: number, credit = 1, chain = true) {
  if (chain) {
    s.combo = s.comboTimer > 0 ? Math.min(3, s.combo + 0.5) : 1;
    s.comboTimer = COMBO_WINDOW;
  }
  const points = Math.round((base * credit * (chain ? s.combo : 1)) / 5) * 5;
  s.total += points;
  return points;
}

export function tickCombo(s: ScoreState, dt: number) {
  if (s.comboTimer <= 0) return;
  s.comboTimer -= dt;
  if (s.comboTimer <= 0) s.combo = 1;
}

export type Rank = "S" | "A" | "B" | "C" | "D";

export function rankFor(total: number, par: number): Rank {
  const r = total / Math.max(1, par);
  return r >= 1.3 ? "S" : r >= 1.05 ? "A" : r >= 0.8 ? "B" : r >= 0.55 ? "C" : "D";
}

export interface Tally {
  success: boolean;
  combat: number;
  level: number;
  time: number;
  parTime: number;
  par: number;
  /** Remaining hull, 0..1. */
  hull: number;
  wingmen: number;
  /** Completed a fleet mission without ever being tracked. */
  ghost: boolean;
  difficulty: number;
}

export interface ScoreLine {
  label: string;
  points: number;
}

export function finalizeScore(t: Tally) {
  const lines: ScoreLine[] = [{ label: "Combat score", points: t.combat }];
  if (t.success) {
    lines.push({ label: "Mission complete", points: 1000 + 250 * (t.level - 1) });
    lines.push({ label: "Hull integrity", points: Math.round(t.hull * 100) * 10 });
    lines.push({ label: `Wingmen surviving (${t.wingmen})`, points: t.wingmen * 200 });
    const timeBonus = Math.round(Math.max(0, t.parTime - t.time)) * 8;
    if (timeBonus > 0) lines.push({ label: "Time bonus", points: timeBonus });
    if (t.ghost) lines.push({ label: "Ghost bonus (never tracked)", points: 1500 });
  }
  const subtotal = lines.reduce((sum, l) => sum + l.points, 0);
  const total = Math.round(subtotal * t.difficulty);
  if (t.difficulty !== 1) lines.push({ label: `Difficulty x${t.difficulty}`, points: total - subtotal });
  const rank: Rank = t.success ? rankFor(total, t.par * t.difficulty) : "D";
  return { lines, total, rank };
}
