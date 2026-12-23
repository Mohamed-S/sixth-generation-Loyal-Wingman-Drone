import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Game } from "./game/Game";
import { DebugPanel } from "./ui/DebugPanel";
import { Briefing, Debrief, ErrorScreen, LoadingScreen, MainMenu, PauseMenu } from "./ui/screens";
import { createUIStore } from "./ui/store";
import { TouchControls } from "./ui/TouchControls";

export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLCanvasElement>(null);
  const [store] = useState(createUIStore);
  const [game, setGame] = useState<Game | null>(null);
  const ui = useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => {
    const instance = new Game(mount.current!, hud.current!, store);
    setGame(instance);
    store.setState({ screen: "loading" });
    instance.init().catch((error: unknown) => {
      if (instance.isDisposed) return;
      console.error(error);
      store.setState({ screen: "error", error: error instanceof Error ? error.message : String(error) });
    });
    return () => instance.dispose();
  }, [store]);

  return (
    <main className="fixed inset-0 select-none overflow-hidden bg-slate-950 text-slate-100">
      <div ref={mount} className="absolute inset-0" />
      <canvas ref={hud} className="pointer-events-none absolute inset-0 h-full w-full" />

      {ui.screen === "loading" && <LoadingScreen ui={ui} />}
      {ui.screen === "error" && <ErrorScreen message={ui.error} />}
      {game && ui.screen === "menu" && <MainMenu ui={ui} game={game} />}
      {game && ui.screen === "briefing" && <Briefing ui={ui} game={game} />}
      {game && ui.screen === "paused" && <PauseMenu ui={ui} game={game} />}
      {game && ui.screen === "debrief" && <Debrief ui={ui} game={game} />}
      {game && ui.screen === "playing" && ui.touch && !ui.aiBattle && <TouchControls game={game} />}
      {game && ui.screen === "playing" && (!ui.touch || ui.aiBattle) && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => game.pause()}
          className={
            ui.aiBattle
              ? "absolute right-3 top-3 z-10 rounded border border-white/25 bg-slate-950/75 px-3 py-1 text-[11px] font-bold tracking-widest hover:bg-slate-900"
              : "absolute left-[calc(50%+190px)] top-3 z-10 hidden rounded border border-white/25 bg-slate-950/45 px-3 py-1 text-[11px] font-bold tracking-widest hover:bg-slate-900 md:block"
          }
        >
          ESC · PAUSE
        </button>
      )}
      {game && ui.screen === "playing" && ui.aiBattle && (
        <div
          className={
            ui.phantomTide
              ? "absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-lg border border-white/20 bg-slate-950/75 p-1"
              : "absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-white/20 bg-slate-950/75 p-1"
          }
        >
          {(
            [
              ["auto", "AUTO"],
              ...(ui.phantomTide ? ([["god", "GOD"]] as const) : []),
              ["wraith", ui.phantomTide ? "APEX-1" : "WRAITH"],
              ["drone", ui.phantomTide ? "TALON" : "DRONE"],
              ["carrier", "CARRIER"],
              ["bandit", ui.phantomTide ? "DRAGON" : "BANDIT"],
            ] as const
          ).map(([cam, label]) => {
            const active = ui.spectatorCam === cam;
            return (
              <button
                key={cam}
                type="button"
                tabIndex={-1}
                onClick={() => game.setSpectatorCam(cam)}
                className={
                  active
                    ? "rounded bg-cyan-300 px-2.5 py-1 text-[10px] font-black tracking-widest text-slate-950"
                    : "rounded px-2.5 py-1 text-[10px] font-bold tracking-widest text-slate-200 hover:bg-white/10"
                }
              >
                {label}
              </button>
            );
          })}
          {ui.phantomTide && (
            <>
              <span className="mx-0.5 h-4 w-px bg-white/20" />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => game.togglePhantomSpeed()}
                className="rounded border border-amber-300/50 px-2 py-1 font-mono text-[10px] font-bold text-amber-300 hover:bg-amber-300/15"
              >
                {ui.phantomSpeed}×
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => game.skipPhantomToReport()}
                className="rounded border border-white/25 px-2 py-1 text-[10px] font-bold tracking-widest text-slate-200 hover:bg-white/10"
              >
                REPORT
              </button>
            </>
          )}
          <span className="hidden px-2 font-mono text-[9px] text-slate-400 sm:inline">C</span>
        </div>
      )}
      {ui.screen === "playing" && ui.save.settings.debug && ui.debug && <DebugPanel info={ui.debug} compact={ui.touch} />}
    </main>
  );
}
