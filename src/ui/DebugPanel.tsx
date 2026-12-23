import type { DebugInfo } from "./store";

export function DebugPanel({ info, compact }: { info: DebugInfo; compact: boolean }) {
  // Phones get a single line so it stays clear of the controls.
  if (compact) {
    return (
      <div data-testid="debug" className="pointer-events-none absolute left-2 top-[104px] z-10 rounded bg-slate-950/55 px-1.5 font-mono text-[9px] leading-4 text-slate-200 portrait:top-[128px]">
        {info.fps} FPS · {info.calls} draws · {(info.triangles / 1000).toFixed(0)}k
      </div>
    );
  }
  return (
    <div
      data-testid="debug"
      className="pointer-events-none absolute left-2 top-[172px] z-10 rounded border border-white/10 bg-slate-950/55 px-2 py-1 font-mono text-[10px] leading-4 text-slate-200"
    >
      <div>
        <b className={info.fps >= 55 ? "text-emerald-300" : info.fps >= 30 ? "text-amber-300" : "text-rose-400"}>{info.fps} FPS</b> · {info.ms} ms CPU
      </div>
      <div>
        {info.calls} draws · {(info.triangles / 1000).toFixed(0)}k tris
      </div>
      <div>
        {info.geometries} geo · {info.textures} tex · {info.entities} ent
      </div>
      <div>
        {info.pixelRatio}x · bloom {info.bloom ? "on" : "off"}
      </div>
    </div>
  );
}
