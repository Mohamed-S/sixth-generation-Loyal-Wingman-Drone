import { clamp } from "../core/math";
import type { Action, InputFrame } from "../types";

const ACTION_KEYS: Record<string, Action> = {
  KeyF: "missile",
  Enter: "missile",
  KeyG: "bomb",
  KeyB: "bomb",
  KeyX: "flare",
  KeyT: "target",
  Tab: "target",
  KeyC: "camera",
  Digit1: "cmdAttack",
  Digit2: "cmdCover",
  Digit3: "cmdBreak",
  Digit4: "cmdRegroup",
  Escape: "pause",
  KeyP: "pause",
  KeyM: "mute",
  Backquote: "debug",
  F3: "debug",
};

const HELD_KEYS = [
  "KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyV", "KeyZ", "Space",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight",
];

const GAME_KEYS = new Set([...HELD_KEYS, "Tab", "Enter", "F3"]);

/** Gamepad button index -> one-shot action (standard mapping). */
const PAD_ACTIONS: [number, Action][] = [
  [2, "missile"], [3, "bomb"], [1, "flare"], [4, "target"], [5, "camera"], [9, "pause"],
  [12, "cmdAttack"], [14, "cmdCover"], [15, "cmdBreak"], [13, "cmdRegroup"],
];

const deadzone = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
const strongest = (...values: number[]) => values.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);

/** Merges keyboard, touch and gamepad into one control frame plus one-shot actions. */
export class InputSystem {
  /** Written directly by the on-screen controls. y = +1 means stick pushed up. */
  readonly touch = { x: 0, y: 0, gun: false, boost: false, brake: false };
  invertPitch = false;
  /** While true, game keys do not scroll the page or activate focused buttons. */
  capture = false;
  private keys = new Set<string>();
  private queue: Action[] = [];
  private padPrevious: boolean[] = [];
  private pad = { pitch: 0, roll: 0, yaw: 0, throttle: 0, gun: false, boost: false, brake: false };

  attach() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.reset);
  }

  detach() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.reset);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.capture && GAME_KEYS.has(e.code)) e.preventDefault();
    this.keys.add(e.code);
    const action = ACTION_KEYS[e.code];
    if (action && !e.repeat) this.queue.push(action);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (this.capture && GAME_KEYS.has(e.code)) e.preventDefault();
    this.keys.delete(e.code);
  };

  reset = () => {
    this.keys.clear();
    this.queue = [];
    Object.assign(this.touch, { x: 0, y: 0, gun: false, boost: false, brake: false });
  };

  press(action: Action) {
    this.queue.push(action);
  }

  takeActions() {
    const actions = this.queue;
    this.queue = [];
    return actions;
  }

  /** Call once per rendered frame. */
  pollGamepad() {
    const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p) => p && p.mapping === "standard");
    if (!gp) {
      Object.assign(this.pad, { pitch: 0, roll: 0, yaw: 0, throttle: 0, gun: false, boost: false, brake: false });
      return;
    }
    const down = (i: number) => !!gp.buttons[i]?.pressed;
    this.pad.roll = deadzone(gp.axes[0] ?? 0);
    this.pad.pitch = -deadzone(gp.axes[1] ?? 0);
    this.pad.yaw = deadzone(gp.axes[2] ?? 0);
    this.pad.throttle = -deadzone(gp.axes[3] ?? 0);
    this.pad.gun = down(0);
    this.pad.boost = down(7);
    this.pad.brake = down(6);
    for (const [index, action] of PAD_ACTIONS) {
      if (down(index) && !this.padPrevious[index]) this.queue.push(action);
      this.padPrevious[index] = down(index);
    }
  }

  frame(): InputFrame {
    const k = (...codes: string[]) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    const pitch = strongest(k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown"), this.touch.y, this.pad.pitch);
    return {
      pitch: clamp(this.invertPitch ? -pitch : pitch, -1, 1),
      roll: clamp(strongest(k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft"), this.touch.x, this.pad.roll), -1, 1),
      yaw: clamp(strongest(k("KeyE") - k("KeyQ"), this.pad.yaw), -1, 1),
      throttleDelta: strongest(k("KeyR") - k("KeyV"), this.pad.throttle),
      afterburner: !!k("ShiftLeft", "ShiftRight") || this.touch.boost || this.pad.boost,
      brake: !!k("KeyZ") || this.touch.brake || this.pad.brake,
      gun: !!k("Space") || this.touch.gun || this.pad.gun,
    };
  }
}
