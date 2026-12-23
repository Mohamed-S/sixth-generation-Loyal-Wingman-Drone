import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Game } from "../game/Game";
import type { Action } from "../game/types";
import { cn } from "../utils/cn";

const RADIUS = 56;

/** Floating thumb stick: appears wherever the left thumb lands. */
function Joystick({ game }: { game: Game }) {
  const [stick, setStick] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const pointer = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });

  const release = () => {
    pointer.current = null;
    game.input.touch.x = 0;
    game.input.touch.y = 0;
    setStick(null);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointer.current !== null) return;
    pointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    origin.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setStick({ ...origin.current, dx: 0, dy: 0 });
    game.skipIntro();
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointer.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    let dx = e.clientX - rect.left - origin.current.x;
    let dy = e.clientY - rect.top - origin.current.y;
    const length = Math.hypot(dx, dy);
    if (length > RADIUS) {
      dx *= RADIUS / length;
      dy *= RADIUS / length;
    }
    // A slight curve gives finer control near the centre.
    const curve = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 1.35);
    game.input.touch.x = curve(dx / RADIUS);
    game.input.touch.y = -curve(dy / RADIUS);
    setStick({ ...origin.current, dx, dy });
  };

  useEffect(() => release, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      className="pointer-events-auto absolute bottom-0 left-0 h-[62%] w-[42%] touch-none"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {!stick && (
        <div className="absolute bottom-10 left-8 grid size-28 place-items-center rounded-full border border-white/25 bg-white/5 text-[10px] font-bold tracking-widest text-white/60">
          STEER
        </div>
      )}
      {stick && (
        <div className="absolute size-28 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-200/60 bg-slate-950/25" style={{ left: stick.x, top: stick.y }}>
          <div
            className="absolute left-1/2 top-1/2 size-12 rounded-full bg-cyan-200/70 shadow-lg"
            style={{ transform: `translate(calc(-50% + ${stick.dx}px), calc(-50% + ${stick.dy}px))` }}
          />
        </div>
      )}
    </div>
  );
}

const base =
  "pointer-events-auto absolute grid touch-none select-none place-items-center rounded-full border font-black tracking-wider text-white active:scale-95";

function Hold({ label, className, onChange }: { label: string; className: string; onChange: (down: boolean) => void }) {
  const [down, setDown] = useState(false);
  const set = (value: boolean) => {
    setDown(value);
    onChange(value);
  };
  useEffect(() => () => onChange(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cn(base, className, down && "brightness-150")}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {label}
    </button>
  );
}

export function TouchControls({ game }: { game: Game }) {
  const tap = (action: Action) => (e: ReactPointerEvent) => {
    e.preventDefault();
    game.press(action);
  };
  const input = game.input.touch;
  const button = (label: string, action: Action, className: string) => (
    <button type="button" tabIndex={-1} className={cn(base, className)} onPointerDown={tap(action)}>
      {label}
    </button>
  );
  const small = "pointer-events-auto h-9 min-w-10 touch-none rounded-md border border-white/30 bg-slate-950/55 px-2 text-[10px] font-black tracking-wider active:bg-cyan-300 active:text-slate-950";

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <Joystick game={game} />
      <Hold label="GUN" className="bottom-5 right-3.5 size-[84px] border-amber-200/60 bg-amber-500/35 text-sm" onChange={(d) => (input.gun = d)} />
      {button("MSL", "missile", "bottom-7 right-[106px] size-[68px] border-rose-200/60 bg-rose-500/35 text-xs")}
      {button("FLARE", "flare", "bottom-[116px] right-5 size-14 border-cyan-200/60 bg-cyan-500/30 text-[10px]")}
      {button("BOMB", "bomb", "bottom-[108px] right-[88px] size-14 border-emerald-200/60 bg-emerald-500/30 text-[10px]")}
      {button("TGT", "target", "bottom-[180px] right-5 size-12 border-white/40 bg-slate-800/50 text-[10px]")}
      <Hold label="BOOST" className="bottom-[92px] right-[154px] size-[52px] border-orange-200/50 bg-orange-500/30 text-[9px]" onChange={(d) => (input.boost = d)} />
      <Hold label="BRAKE" className="bottom-6 right-[184px] size-12 border-white/30 bg-slate-800/50 text-[9px]" onChange={(d) => (input.brake = d)} />

      {/* Bottom-centre in landscape; lifted under the radio feed in portrait. */}
      <div className="absolute left-1/2 flex -translate-x-1/2 gap-1 portrait:top-[232px] landscape:bottom-2">
        {([["ATK", "cmdAttack"], ["CVR", "cmdCover"], ["BRK", "cmdBreak"], ["FORM", "cmdRegroup"], ["CAM", "camera"], ["II", "pause"]] as [string, Action][]).map(([label, action]) => (
          <button key={action} type="button" tabIndex={-1} className={small} onPointerDown={tap(action)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
