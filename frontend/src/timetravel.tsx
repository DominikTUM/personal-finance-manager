import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { isoToday } from "./format";

/**
 * Global time-travel state.
 *  asOf    - the date whose state of the world is shown (valid time)
 *  knownAt - optional: only show what had been recorded by then (transaction time)
 */
interface TT {
  asOf: string;
  knownAt: string | null;
  isLive: boolean;
  setAsOf: (d: string) => void;
  setKnownAt: (d: string | null) => void;
  reset: () => void;
}

const Ctx = createContext<TT | null>(null);

function readUrl() {
  const p = new URLSearchParams(window.location.search);
  return { asOf: p.get("asOf"), knownAt: p.get("knownAt") };
}

export function TimeTravelProvider({ children }: { children: ReactNode }) {
  const init = readUrl();
  const [asOf, setAsOf] = useState<string>(init.asOf || isoToday());
  const [knownAt, setKnownAt] = useState<string | null>(init.knownAt);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (asOf !== isoToday()) p.set("asOf", asOf); else p.delete("asOf");
    if (knownAt) p.set("knownAt", knownAt); else p.delete("knownAt");
    const s = p.toString();
    window.history.replaceState(null, "", window.location.pathname + (s ? `?${s}` : ""));
  }, [asOf, knownAt]);

  const value = useMemo<TT>(() => ({
    asOf, knownAt, isLive: asOf === isoToday() && !knownAt,
    setAsOf, setKnownAt, reset: () => { setAsOf(isoToday()); setKnownAt(null); },
  }), [asOf, knownAt]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTT() {
  const v = useContext(Ctx);
  if (!v) throw new Error("TimeTravelProvider missing");
  return v;
}

/** query params every time-aware endpoint takes */
export function useTTParams() {
  const { asOf, knownAt } = useTT();
  return { on: asOf, known_at: knownAt ?? undefined };
}
