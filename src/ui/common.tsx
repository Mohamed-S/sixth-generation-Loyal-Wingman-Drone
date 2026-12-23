import type { ReactNode } from "react";
import { cn } from "../utils/cn";

export function Button({ children, onClick, primary, disabled, className, autoFocus }: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-md border px-5 py-2.5 text-sm font-bold uppercase tracking-[0.18em] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:cursor-not-allowed disabled:opacity-40",
        primary
          ? "border-cyan-200 bg-cyan-300 text-slate-950 shadow-[0_0_28px_rgba(103,232,249,0.35)] hover:bg-cyan-200"
          : "border-white/25 bg-slate-950/55 text-slate-100 hover:border-cyan-300/70 hover:bg-slate-900/80",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Scrollable, centred overlay so every screen fits small and landscape phones. */
export function Overlay({ children, dim = true }: { children: ReactNode; dim?: boolean }) {
  return (
    <div className={cn("absolute inset-0 z-20 overflow-y-auto", dim && "bg-slate-950/45")}>
      <div className="flex min-h-full items-center justify-center p-3 sm:p-6">{children}</div>
    </div>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("w-full max-w-2xl rounded-xl border border-white/15 bg-slate-950/80 p-5 shadow-2xl backdrop-blur-md sm:p-7", className)}>
      {children}
    </section>
  );
}

export const Eyebrow = ({ children }: { children: ReactNode }) => (
  <p className="text-[11px] font-bold uppercase tracking-[0.35em] text-cyan-300">{children}</p>
);
