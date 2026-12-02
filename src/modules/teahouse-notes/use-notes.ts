"use client";
import { useEffect, useState } from "react";
import { eligibleNotes, type TeahouseNote } from "./policy";

export function useNotes(notes: TeahouseNote[], serverNow: number) {
  const [tick, setTick] = useState({ now: serverNow, index: 0 });
  useEffect(() => {
    // Wall-clock delta includes device sleep; anchoring to serverNow cancels an
    // initially incorrect device clock and does not depend on its timezone.
    const start = Date.now();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const refresh = (advance: boolean) => setTick(current => ({
      now: serverNow + Math.max(0, Date.now() - start),
      index: advance && !motion.matches ? current.index + 1 : current.index,
    }));
    const interval = window.setInterval(() => refresh(true), 12_000);
    const visible = () => refresh(false);
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", visible); };
  }, [serverNow]);
  const eligible = eligibleNotes(notes, tick.now);
  const index = eligible.length ? tick.index % eligible.length : 0;
  return { note: eligible[index] ?? null, index, total: eligible.length };
}
