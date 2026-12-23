import { useState } from "react";
import type { Game } from "../game/Game";
import { CAMPAIGN, DIFFICULTY } from "../game/config";
import { careerScore } from "../game/core/save";
import { clock } from "../game/hud/Hud";
import { levelFor } from "../game/logic/levels";
import { cn } from "../utils/cn";
import { Button, Eyebrow, Overlay, Panel } from "./common";
import { ControlsPanel, SettingsPanel } from "./panels";
import type { UIState } from "./store";

type Modal = "settings" | "controls" | null;

export function LoadingScreen({ ui }: { ui: UIState }) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950 px-6 text-center">
      <Eyebrow>Sixth Gen</Eyebrow>
      <h1 className="mt-2 text-3xl font-black uppercase tracking-[0.12em]">South China Sea</h1>
      <div className="mt-8 h-1 w-64 overflow-hidden rounded bg-white/10">
        <div className="h-full bg-cyan-300 transition-[width] duration-200" style={{ width: `${Math.round(ui.progress * 100)}%` }} />
      </div>
      <p className="mt-3 text-xs uppercase tracking-[0.3em] text-slate-400">{ui.progressLabel}</p>
    </div>
  );
}

export function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950 p-6 text-center">
      <h1 className="text-xl font-bold">The game could not start</h1>
      <p className="mt-2 max-w-md text-sm text-slate-300">It needs WebGL 2. Try an up-to-date Chrome, Edge, Firefox or Safari.</p>
      <p className="mt-3 max-w-md font-mono text-xs text-slate-500">{message}</p>
    </div>
  );
}

export function MainMenu({ ui, game }: { ui: UIState; game: Game }) {
  const [modal, setModal] = useState<Modal>(null);
  const { save } = ui;
  const total = CAMPAIGN.length;
  const next = save.unlocked;
  // The campaign, plus the furthest endless wave once it is open.
  const cards = [...CAMPAIGN.map((l) => l.id), ...(next > total ? [next] : [total + 1])];
  const career = careerScore(save);

  if (modal === "settings") return <SettingsPanel ui={ui} game={game} onClose={() => setModal(null)} />;
  if (modal === "controls") return <ControlsPanel onClose={() => setModal(null)} />;

  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-gradient-to-r from-slate-950/90 via-slate-950/55 to-transparent">
      <div className="flex min-h-full max-w-2xl flex-col justify-center p-4 sm:p-10 short:justify-start short:p-4">
        <Eyebrow>Sixth Gen</Eyebrow>
        <h1 className="mt-1 text-4xl font-black uppercase leading-none tracking-wide drop-shadow-lg sm:text-6xl short:text-2xl">South China Sea</h1>
        <p className="mt-3 max-w-md text-sm text-slate-300 short:hidden">
          Fly the XF-63 Wraith, lead five loyal-wingman drones and break a fictional carrier strike group.
        </p>

        <div className="mt-5 flex flex-wrap gap-2 short:mt-3 short:[&>button]:px-3 short:[&>button]:py-2 short:[&>button]:text-xs">
          <Button primary autoFocus onClick={() => game.openBriefing(next)}>
            {next === 1 ? "Start campaign" : `Deploy · Mission ${next}`}
          </Button>
          <Button onClick={() => game.freeFlight()}>Free flight</Button>
          <Button onClick={() => setModal("controls")}>Controls</Button>
          <Button onClick={() => setModal("settings")}>Settings</Button>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4 short:mt-3">
          {cards.map((id) => {
            const level = levelFor(id, CAMPAIGN);
            const locked = id > Math.max(save.unlocked, 2);
            const best = save.best[id];
            return (
              <button
                key={id}
                type="button"
                disabled={locked}
                onClick={() => game.openBriefing(id)}
                className={cn(
                  "rounded-lg border p-2.5 text-left transition",
                  locked ? "cursor-not-allowed border-white/10 bg-slate-950/40 opacity-50" : "border-white/20 bg-slate-950/65 hover:-translate-y-0.5 hover:border-cyan-300",
                  id === next && "border-cyan-300",
                )}
              >
                <span className="flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-cyan-300">
                  <span>{id > total ? "Endless" : `Mission ${id}`}</span>
                  <span className={cn(best && "text-amber-300")}>{locked ? "🔒" : best ? best.rank : "—"}</span>
                </span>
                <span className="mt-1 block truncate text-sm font-bold">{level.name}</span>
                <span className="block font-mono text-[10px] text-slate-400">{best ? best.score.toLocaleString("en-US") : locked ? "Locked" : "Not flown"}</span>
              </button>
            );
          })}
        </div>

        <p className="mt-4 font-mono text-xs text-slate-400">
          Career score {career.toLocaleString("en-US")} · {DIFFICULTY[save.settings.difficulty].label}
        </p>
        <p className="mt-1 text-[11px] text-slate-500">All aircraft, ships and weapons are fictional. Entertainment only.</p>
      </div>
    </div>
  );
}

export function Briefing({ ui, game }: { ui: UIState; game: Game }) {
  const level = game.currentWorld?.level ?? levelFor(ui.level, CAMPAIGN);
  const fighters = level.airborne + level.reserve;
  return (
    <Overlay dim={false}>
      <Panel>
        <Eyebrow>
          Mission {ui.level} · {level.timeOfDay} · {DIFFICULTY[ui.save.settings.difficulty].label}
        </Eyebrow>
        <h2 className="mt-1 text-3xl font-black uppercase tracking-wide">{level.name}</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{level.brief}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-[11px] uppercase tracking-widest text-slate-400">Objectives</p>
            <ul className="mt-1 space-y-1 text-sm">
              {level.objectives.map((o) => (
                <li key={o.label}>
                  ◇ {o.label} <span className="font-mono text-cyan-300">×{o.count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-widest text-slate-400">Threats</p>
            <ul className="mt-1 space-y-1 text-sm">
              <li>Up to {fighters} interceptors</li>
              <li>{level.fleet.length ? `${level.fleet.length} warships with radar` : "No surface threats"}</li>
              {level.samInterval > 0 && <li>Surface-to-air missiles when tracked</li>}
              {level.ciwsAccuracy > 0 && <li>Close-in guns inside 1.3 km</li>}
              {level.radarRange > 0 && <li className="text-emerald-300">Ghost bonus if never tracked</li>}
            </ul>
          </div>
        </div>
        <p className="mt-4 rounded-md border border-cyan-300/25 bg-cyan-300/10 px-3 py-2 text-xs text-cyan-50">
          {level.objectives.some((o) => o.type === "scan")
            ? ui.touch
              ? "Stay below 1,000 ft and off afterburner. Keep each warship ahead inside 1.8 km for 4s to scan it."
              : "Recon pass: fly below 1,000 ft, ease throttle (R/V), avoid Shift afterburner, and hold 3 ships ahead within 1.8 km for 4s to scan."
            : ui.touch
              ? "Left thumb steers. MSL fires once the lock diamond closes. FLARE when the missile warning sounds."
              : "WASD / arrows steer · Space gun · F missile · G bomb · X flares · T target · 1-4 wingmen · C camera"}
        </p>
        <div className="mt-5 flex flex-wrap justify-between gap-2">
          <Button onClick={() => game.quit()}>Back</Button>
          <Button primary autoFocus onClick={() => game.launch()}>
            Launch
          </Button>
        </div>
      </Panel>
    </Overlay>
  );
}

export function PauseMenu({ ui, game }: { ui: UIState; game: Game }) {
  const [modal, setModal] = useState<Modal>(null);
  if (modal === "settings") return <SettingsPanel ui={ui} game={game} onClose={() => setModal(null)} />;
  if (modal === "controls") return <ControlsPanel onClose={() => setModal(null)} />;
  return (
    <Overlay>
      <Panel className="max-w-xs text-center">
        <h2 className="text-2xl font-black uppercase tracking-[0.2em]">Paused</h2>
        <div className="mt-5 flex flex-col gap-2">
          <Button primary autoFocus onClick={() => game.resume()}>
            Resume
          </Button>
          <Button onClick={() => game.restart()}>Restart</Button>
          <Button onClick={() => setModal("controls")}>Controls</Button>
          <Button onClick={() => setModal("settings")}>Settings</Button>
          <Button onClick={() => game.toggleMute()}>{ui.muted ? "Unmute" : "Mute"}</Button>
          <Button onClick={() => game.quit()}>Quit to menu</Button>
        </div>
      </Panel>
    </Overlay>
  );
}

export function Debrief({ ui, game }: { ui: UIState; game: Game }) {
  const r = ui.result;
  if (!r) return null;
  const best = ui.save.best[r.level];
  return (
    <Overlay>
      <Panel className="max-w-lg">
        <Eyebrow>
          Mission {r.level} · {r.name}
        </Eyebrow>
        <div className="mt-1 flex items-center justify-between gap-4">
          <h2 className={cn("text-2xl font-black uppercase tracking-wide sm:text-3xl", r.success ? "text-emerald-300" : "text-rose-400")}>
            {r.success ? "Mission accomplished" : "Mission failed"}
          </h2>
          <div className="grid size-16 shrink-0 place-items-center rounded-full border-4 border-amber-300 text-3xl font-black text-amber-300">{r.rank}</div>
        </div>
        <ul className="mt-4 divide-y divide-white/10 text-sm">
          {r.lines.map((line) => (
            <li key={line.label} className="flex justify-between py-1">
              <span className="text-slate-300">{line.label}</span>
              <span className="font-mono">{line.points.toLocaleString("en-US")}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-baseline justify-between border-t-2 border-cyan-300 pt-2">
          <span className="text-sm font-bold uppercase tracking-widest">Total</span>
          <span className="font-mono text-3xl font-black text-cyan-200">{r.total.toLocaleString("en-US")}</span>
        </div>
        <p className="mt-2 font-mono text-xs text-slate-400">
          Time {clock(r.stats.time)} · Fighters {r.stats.airKills} · Ships sunk {r.stats.shipsSunk} · Systems {r.stats.zones} · Wingmen {r.stats.wingmen}/5
          {best ? ` · Best ${best.score.toLocaleString("en-US")}` : ""}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button onClick={() => game.quit()}>Menu</Button>
          <Button onClick={() => game.restart()} primary={!r.success} autoFocus={!r.success}>
            Retry
          </Button>
          {r.success && (
            <Button primary autoFocus onClick={() => game.openBriefing(r.level + 1)}>
              Next mission
            </Button>
          )}
        </div>
      </Panel>
    </Overlay>
  );
}
