import { useState } from "react";
import type { Game } from "../game/Game";
import { CAMPAIGN, DIFFICULTY } from "../game/config";
import { careerScore } from "../game/core/save";
import { clock } from "../game/hud/Hud";
import { AI_BATTLE_LEVEL, PHANTOM_TIDE_LEVEL, levelFor } from "../game/logic/levels";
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
  // The campaign plus the two autonomous AI showcase missions (8 & 9).
  const cards = [...CAMPAIGN.map((l) => l.id), 8, 9];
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
            const isAiBattle = id === 8;
            const isPhantom = id === 9;
            const level = isPhantom ? PHANTOM_TIDE_LEVEL : isAiBattle ? AI_BATTLE_LEVEL : levelFor(id, CAMPAIGN);
            const locked = id > Math.max(save.unlocked, 9);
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
                  isAiBattle && "border-amber-300/60 hover:border-amber-300",
                  isPhantom && "border-cyan-300/80 bg-cyan-950/40 hover:border-cyan-200",
                )}
              >
                <span className={cn("flex items-center justify-between text-[10px] font-bold uppercase tracking-widest", isAiBattle ? "text-amber-300" : "text-cyan-300")}>
                  <span>{isPhantom ? "Mission 9 · AI" : isAiBattle ? "Mission 8 · AI" : id > total ? "Endless" : `Mission ${id}`}</span>
                  <span className={cn((best || isPhantom) && "text-amber-300")}>{isPhantom ? "SIM" : isAiBattle ? "LIVE" : locked ? "🔒" : best ? best.rank : "—"}</span>
                </span>
                <span className="mt-1 block truncate text-sm font-bold">{level.name}</span>
                <span className="block font-mono text-[10px] text-slate-400">
                  {isPhantom
                    ? "Zero-Player · 6 Phases"
                    : isAiBattle
                      ? "Fully AI · 6v10"
                      : best
                        ? best.score.toLocaleString("en-US")
                        : locked
                          ? "Locked"
                          : "Not flown"}
                </span>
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
  const isAiBattle = ui.level === 8 || ui.level === 9;
  const isPhantom = ui.level === 9;
  const level = game.currentWorld?.level ?? (isPhantom ? PHANTOM_TIDE_LEVEL : isAiBattle ? AI_BATTLE_LEVEL : levelFor(ui.level, CAMPAIGN));
  const fighters = level.airborne + level.reserve;
  return (
    <Overlay dim={false}>
      <Panel>
        <Eyebrow>
          {isPhantom
            ? `Mission 9 · Zero-Player AI vs AI · 2038 Showcase · ${level.timeOfDay}→dusk`
            : isAiBattle
              ? `Mission 8 · Fully AI · Spectator · ${level.timeOfDay}`
              : `Mission ${ui.level} · ${level.timeOfDay} · ${DIFFICULTY[ui.save.settings.difficulty].label}`}
        </Eyebrow>
        <h2 className="mt-1 text-3xl font-black uppercase tracking-wide">{level.name}</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{level.brief}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-[11px] uppercase tracking-widest text-slate-400">{isPhantom ? "Branching Simulation" : "Objectives"}</p>
            <ul className="mt-1 space-y-1 text-sm">
              {isPhantom ? (
                <>
                  <li>◇ Decoy discrimination (87% reject / 13% bait)</li>
                  <li>◇ TALON-1 survival (80% / 20% EW degraded)</li>
                  <li>◇ LONG YA bracket (92% ram / 8% failover)</li>
                  <li>◇ CIWS last stand (4% Fortress Holds)</li>
                </>
              ) : (
                level.objectives.map((o) => (
                  <li key={o.label}>
                    ◇ {o.label} <span className="font-mono text-cyan-300">×{o.count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-widest text-slate-400">{isAiBattle ? "Order of Battle" : "Threats"}</p>
            <ul className="mt-1 space-y-1 text-sm">
              {isPhantom ? (
                <>
                  <li className="text-cyan-200">APEX-AI: F/X-27 APEX-1 + TALON-1..5 (DEW + Ghost Fleet)</li>
                  <li>DRAGON-AI: HAI FENG + 4 multistatic escorts + 10 J-35</li>
                  <li>Bottom-left 1/8 Formation Cam · 30 FPS · Robotic Voices</li>
                </>
              ) : isAiBattle ? (
                <>
                  <li className="text-cyan-200">6th-gen XF-63 Wraith + 5 Ghost Bat drones on AI</li>
                  <li>10 5th-gen carrier fighters launching from TIANLONG</li>
                  <li>{level.fleet.length} escorting warships on station</li>
                </>
              ) : (
                <>
                  <li>Up to {fighters} interceptors</li>
                  <li>{level.fleet.length ? `${level.fleet.length} warships with radar` : "No surface threats"}</li>
                  {level.samInterval > 0 && <li>Surface-to-air missiles when tracked</li>}
                  {level.ciwsAccuracy > 0 && <li>Close-in guns inside 1.3 km</li>}
                  {level.radarRange > 0 && <li className="text-emerald-300">Ghost bonus if never tracked</li>}
                </>
              )}
            </ul>
          </div>
        </div>
        <p className="mt-4 rounded-md border border-cyan-300/25 bg-cyan-300/10 px-3 py-2 text-xs text-cyan-50">
          {isPhantom
            ? "Director AI auto-frames each phase with the bottom-left 1/8 Formation Cam tracking APEX-1 and all 5 drones. Time runs normally at 1× (press C for cameras, speed button for 1×/2×/4×, or Report to jump to the ledger). All messages are delivered by robotic voices."
            : isAiBattle
              ? "Spectator mode: press C or use the bottom camera buttons to switch between AUTO, WRAITH, DRONE, CARRIER and BANDIT · Esc to pause."
              : level.objectives.some((o) => o.type === "scan")
                ? ui.touch
                  ? "Stay below 1,000 ft and off afterburner. Keep each warship ahead inside 1.8 km for 4s to scan it."
                  : "Recon pass: fly below 1,000 ft, ease throttle (R/V), avoid Shift afterburner, and hold 3 ships ahead within 1.8 km for 4s to scan."
                : level.objectives.some((o) => o.type === "zone" && o.zone === "radar")
                  ? ui.touch
                    ? "Target amber RDR masts. Fire MSL inside 4 km, or BOMB above 500 ft inside 2.1 km. FLARE on SAM launch."
                    : "SEAD strike: lock amber RDR masts (T to cycle) · ASM (F) up to 4 km · guided bomb (G) above 500 ft within 2.1 km · Flares (X)."
                  : level.objectives.some((o) => o.type === "sink" && !o.ships.includes("carrier"))
                    ? ui.touch
                      ? "Lock amber ESCORT frigates and tap ATTACK so your drones salvo missiles with you to break through CIWS."
                      : "Anti-ship strike: press 1 to send wingmen at amber ESCORT frigates to saturate CIWS · ASM (F) up to 4 km · bomb (G) above 500 ft."
                    : level.objectives.some((o) => o.type === "zone" && o.zone === "deck")
                      ? ui.touch
                        ? "Crater the amber DECK first to halt new launches, then finish the fighters with AAMs and gun."
                        : "Dusk scramble: crater the amber DECK (F or G above 500 ft) first to stop launches, then splash 6 fighters (AAM F / gun Space)."
                      : level.objectives.some((o) => o.type === "zone" && o.zone === "hangar")
                        ? ui.touch
                          ? "Night strike: stay low, cycle amber RDR, HGR and ENG on the carrier, and hit them with MSL or BOMB."
                          : "Night strike: stay low & quiet, cycle amber RDR, HGR and ENG on the carrier (T), and strike with ASM (F) or bomb (G) above 500 ft."
                        : level.objectives.some((o) => o.type === "sink" && o.ships.includes("carrier"))
                          ? ui.touch
                            ? "Lock PRIMARY TIANLONG and order drones to ATTACK. Hit radar/deck/CIWS or saturate the hull with MSL and BOMB."
                            : "Final strike: press 1 to salvo wingmen at PRIMARY TIANLONG · disable deck/radar/CIWS or hammer her with ASM (F) and bombs (G above 500 ft)."
                          : ui.touch
                            ? "Left thumb steers. MSL fires once the lock diamond closes. FLARE when the missile warning sounds."
                            : "WASD / arrows steer · Space gun · F missile · G bomb · X flares · T target · 1-4 wingmen · C camera"}
        </p>
        <div className="mt-5 flex flex-wrap justify-between gap-2">
          <Button onClick={() => game.quit()}>Back</Button>
          <Button primary autoFocus onClick={() => game.launch()}>
            {isPhantom ? "Start AI Simulation" : isAiBattle ? "Watch battle" : "Launch"}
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
  const pr = ui.phantomReport;
  if (pr) {
    return (
      <Overlay>
        <Panel className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <Eyebrow>Mission 9 · PHANTOM TIDE · After-Action Battle Report · {pr.elapsedClock}</Eyebrow>
          <h2
            className={cn(
              "mt-1 text-2xl font-black uppercase tracking-wide sm:text-3xl",
              pr.ending === "THE FORTRESS HOLDS" ? "text-amber-300" : pr.ending === "MISSION PARTIAL" ? "text-cyan-300" : "text-emerald-300",
            )}
          >
            {pr.ending}
          </h2>
          <p className="mt-1 text-sm text-slate-300">{pr.endingDetail}</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded border border-cyan-300/25 bg-slate-950/60 p-2.5 text-xs">
              <p className="font-bold uppercase tracking-widest text-cyan-300">Branch Outcomes</p>
              <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-200">
                <li>Decoy Check: {pr.branches.decoyFooled ? "BAIT TAKEN (13%)" : "REJECTED (87%)"}</li>
                <li>TALON-1: {pr.branches.talon1Lost ? "LOST IN PHASE 3" : "SURVIVED"}</li>
                <li>APEX-1: {pr.branches.apex1Lost ? "LOST → FAILOVER" : "PRESERVED"}</li>
                <li>HAI FENG: {pr.carrierStatus} ({pr.carrierListDeg}° list)</li>
              </ul>
            </div>
            <div className="rounded border border-white/15 bg-slate-950/60 p-2.5 text-xs">
              <p className="font-bold uppercase tracking-widest text-amber-300">Surviving Assets</p>
              <p className="mt-1 font-mono text-[11px] text-cyan-200">
                BLUE: {pr.blueSurvivors.length ? pr.blueSurvivors.join(", ") : "None"}
              </p>
              <p className="mt-1 font-mono text-[11px] text-rose-300">
                RED AIR: {pr.redSurvivors.length ? pr.redSurvivors.join(", ") : "Eliminated (0/10)"}
              </p>
            </div>
          </div>

          <div className="mt-3 rounded border border-white/15 bg-slate-950/60 p-2.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Weapons Expenditure Ledger</p>
            <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px]">
              {pr.ledger.map((row) => (
                <div key={row.weapon} className="flex justify-between">
                  <span className={row.side === "blue" ? "text-cyan-200" : "text-amber-200"}>{row.weapon}</span>
                  <span className="text-slate-100">
                    {row.fired}/{row.initial}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <p className="mt-3 text-center font-mono text-[10px] uppercase tracking-widest text-slate-400">
            This engagement was fought entirely by artificial intelligence on both sides. No player input was given — or needed.
          </p>

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button onClick={() => game.quit()}>Menu</Button>
            <Button primary autoFocus onClick={() => game.restart()}>
              Run New Simulation
            </Button>
          </div>
        </Panel>
      </Overlay>
    );
  }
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
          <Button onClick={() => game.restart()} primary={!r.success || ui.aiBattle} autoFocus={!r.success || ui.aiBattle}>
            {ui.aiBattle ? "Replay battle" : "Retry"}
          </Button>
          {r.success && !ui.aiBattle && (
            <Button primary autoFocus onClick={() => game.openBriefing(r.level + 1)}>
              Next mission
            </Button>
          )}
        </div>
      </Panel>
    </Overlay>
  );
}
