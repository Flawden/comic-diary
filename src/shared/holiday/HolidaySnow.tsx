"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { mountSnow } from "./snow";

const preferenceKey = "dracoteka-holiday-snow-paused";
let memoryPaused = false;
let storageWriteFailed = false;
function snapshot() {
  if (storageWriteFailed) return memoryPaused;
  try { return localStorage.getItem(preferenceKey) === "true"; } catch { return memoryPaused; }
}
function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("holiday-snow-preference", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener("holiday-snow-preference", notify);
  };
}

export function HolidaySnow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useSyncExternalStore(subscribe, snapshot, () => false);
  useEffect(() => {
    if (!paused && canvas.current) return mountSnow(canvas.current);
  }, [paused]);
  function toggle() {
    memoryPaused = !paused;
    try { localStorage.setItem(preferenceKey, String(memoryPaused)); storageWriteFailed = false; }
    catch { storageWriteFailed = true; }
    window.dispatchEvent(new Event("holiday-snow-preference"));
  }
  return <>
    {!paused && <canvas ref={canvas} className="holiday-snow" aria-hidden="true" />}
    <button type="button" className="holiday-snow-toggle" onClick={toggle} aria-pressed={!paused}>
      {paused ? "Включить снег" : "Выключить снег"}
    </button>
  </>;
}
