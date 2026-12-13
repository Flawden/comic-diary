"use client";

import { useSyncExternalStore } from "react";
import { resolveTheme, THEME_COOKIE, type ThemeId } from "./themes";

const changeEvent = "dracoteka-theme-change";
function snapshot(): ThemeId {
  return resolveTheme(document.documentElement.dataset.theme);
}
function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener(changeEvent, listener);
  return () => { observer.disconnect(); window.removeEventListener(changeEvent, listener); };
}
export function useTheme(initialTheme: ThemeId = "tea") {
  return useSyncExternalStore(subscribe, snapshot, () => initialTheme);
}
export function persistTheme(theme: ThemeId): boolean {
  document.cookie = `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  const saved = document.cookie.split(";").some(part => part.trim() === `${THEME_COOKIE}=${theme}`);
  if (saved) {
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new Event(changeEvent));
  }
  return saved;
}
