"use client";

import { useContext, useSyncExternalStore } from "react";
import { resolveTheme, type ThemeId } from "./themes";
import { designThemeCookie } from "./design";
import { DesignContext } from "./design-client";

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
export function useTheme(initialTheme?: ThemeId) {
  const appearance = useContext(DesignContext);
  return useSyncExternalStore(subscribe, snapshot, () => initialTheme ?? appearance.theme);
}
export function persistTheme(theme: ThemeId): boolean {
  const name = designThemeCookie(document.documentElement.dataset.design === "next" ? "next" : "classic");
  document.cookie = `${name}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  const saved = document.cookie.split(";").some(part => part.trim() === `${name}=${theme}`);
  if (saved) {
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new Event(changeEvent));
  }
  return saved;
}
