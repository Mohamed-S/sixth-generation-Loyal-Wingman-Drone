import type { Game } from "../game/Game";
import { DIFFICULTY } from "../game/config";
import type { Settings } from "../game/core/save";
import type { DifficultyId } from "../game/types";
import { cn } from "../utils/cn";
import { Button, Eyebrow, Overlay, Panel } from "./common";
import type { UIState } from "./store";

export const CONTROLS: [string, string, string, string][] = [
  ["Climb / dive", "W S  or  ↑ ↓", "Left stick", "Drag joystick up / down"],
  ["Turn (bank)", "A D  or  ← →", "Left stick", "Drag joystick left / right"],
  ["Rudder", "Q E", "Right stick ↔", "-"],
  ["Throttle up / down", "R V", "Right stick ↕", "BRAKE"],
  ["Afterburner / airbrake", "Shift / Z", "RT / LT", "BOOST / BRAKE"],
  ["Cannon", "Space", "A", "GUN"],
  ["Missile (auto type)", "F or Enter", "X", "MSL"],
  ["Guided bomb", "G", "Y", "BOMB"],
  ["Flares", "X", "B", "FLARE"],
  ["Cycle target", "T or Tab", "LB", "TGT or tap the target"],
  ["Wingmen", "1 Attack 2 Cover 3 Break 4 Form", "D-pad", "ATK CVR BRK FORM"],
  ["Camera", "C", "RB", "CAM"],
  ["Pause / mute", "Esc / M", "Start", "II"],
  ["Debug panel", "`  or F3", "-", "Settings"],
];

export function ControlsPanel({ onClose }: { onClose: () => void }) {
  return (
    <Overlay>
      <Panel className="max-w-3xl">
        <Eyebrow>Flight manual</Eyebrow>
        <h2 className="mt-1 text-2xl font-black uppercase tracking-wide">Controls</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-xs sm:text-sm">
            <thead className="text-[10px] uppercase tracking-widest text-cyan-300">
              <tr>
                <th className="py-1.5 pr-3">Action</th>
                <th className="pr-3">Keyboard</th>
                <th className="pr-3">Gamepad</th>
                <th>Touch</th>
              </tr>
            </thead>
            <tbody>
              {CONTROLS.map(([action, keys, pad, touch]) => (
                <tr key={action} className="border-t border-white/10">
                  <td className="py-1.5 pr-3 font-semibold">{action}</td>
                  <td className="pr-3 font-mono text-cyan-100">{keys}</td>
                  <td className="pr-3 text-slate-300">{pad}</td>
                  <td className="text-slate-300">{touch}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-400">
          Keep a target inside the front cone until the diamond closes, then fire. Fly low, throttle back and hold fire to stay off radar.
          Salvos overwhelm ship point defenses.
        </p>
        <div className="mt-4 flex justify-end">
          <Button primary autoFocus onClick={onClose}>
            Close
          </Button>
        </div>
      </Panel>
    </Overlay>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex overflow-hidden rounded-md border border-white/20">
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={cn("flex-1 px-3 py-1.5 text-xs font-bold uppercase tracking-wider", value === id ? "bg-cyan-300 text-slate-950" : "text-slate-200 hover:bg-white/10")}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function SettingsPanel({ ui, game, onClose }: { ui: UIState; game: Game; onClose: () => void }) {
  const s = ui.save.settings;
  const set = (patch: Partial<Settings>) => game.updateSettings(patch);
  const toggle = (key: "assist" | "autoGcas" | "invertPitch" | "shake" | "debug", label: string, hint: string) => (
    <label key={key} className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-white/10 px-3 py-2">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-[11px] text-slate-400">{hint}</span>
      </span>
      <input type="checkbox" className="size-4 accent-cyan-300" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  );
  const slider = (key: "master" | "music" | "sfx" | "hudScale", label: string, min: number, max: number) => (
    <label key={key} className="flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0 text-slate-300">{label}</span>
      <input type="range" min={min} max={max} step={0.05} value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} className="w-full accent-cyan-300" />
      <span className="w-10 text-right font-mono text-xs">{Math.round(s[key] * 100)}%</span>
    </label>
  );

  return (
    <Overlay>
      <Panel>
        <Eyebrow>Systems</Eyebrow>
        <h2 className="mt-1 text-2xl font-black uppercase tracking-wide">Settings</h2>
        <div className="mt-4 space-y-4">
          <div>
            <p className="mb-1 text-xs uppercase tracking-widest text-slate-400">Difficulty (applies to the next mission)</p>
            <Segmented<DifficultyId> value={s.difficulty} onChange={(difficulty) => set({ difficulty })} options={(Object.keys(DIFFICULTY) as DifficultyId[]).map((id) => [id, DIFFICULTY[id].label])} />
            <p className="mt-1 text-[11px] text-slate-400">{DIFFICULTY[s.difficulty].blurb}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {toggle("assist", "Flight assist", "Auto-level and gun aim help")}
            {toggle("autoGcas", "Auto-GCAS", "Pulls up before you hit the sea")}
            {toggle("invertPitch", "Invert pitch", "Sim style: up dives")}
            {toggle("shake", "Camera shake", "Turn off to reduce motion")}
            {toggle("debug", "Debug panel", "FPS and draw calls")}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs uppercase tracking-widest text-slate-400">Graphics</p>
              <Segmented value={s.quality} onChange={(quality) => set({ quality })} options={[["auto", "Auto"], ["high", "High"], ["low", "Low"]]} />
            </div>
            <div>
              <p className="mb-1 text-xs uppercase tracking-widest text-slate-400">HUD colour</p>
              <Segmented value={s.hudColor} onChange={(hudColor) => set({ hudColor })} options={[["green", "Green"], ["amber", "Amber"], ["cyan", "Cyan"]]} />
            </div>
          </div>
          <div className="space-y-2">
            {slider("hudScale", "HUD size", 0.8, 1.4)}
            {slider("master", "Master", 0, 1)}
            {slider("music", "Music", 0, 1)}
            {slider("sfx", "Effects", 0, 1)}
          </div>
        </div>
        <div className="mt-5 flex justify-end">
          <Button primary autoFocus onClick={onClose}>
            Done
          </Button>
        </div>
      </Panel>
    </Overlay>
  );
}
