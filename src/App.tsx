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
      {game && ui.screen === "playing" && ui.touch && <TouchControls game={game} />}
      {game && ui.screen === "playing" && !ui.touch && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => game.pause()}
          className="absolute left-[calc(50%+190px)] top-3 z-10 hidden rounded border border-white/25 bg-slate-950/45 px-3 py-1 text-[11px] font-bold tracking-widest hover:bg-slate-900 md:block"
        >
          ESC · PAUSE
        </button>
      )}
      {ui.screen === "playing" && ui.save.settings.debug && ui.debug && <DebugPanel info={ui.debug} compact={ui.touch} />}
    </main>
  );
}
