"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DESIGN_COOKIE, designThemeCookie, resolveDesign, resolveDesignTheme, type DesignAppearance, type DesignId } from "./design";
import { resolveTheme } from "./themes";

const changeEvent = "dracoteka-design-change";
export const DesignContext = createContext<DesignAppearance>({ design: "classic", nextEnabled: false, theme: "tea" });
function readCookie(name: string) {
  return document.cookie.split(";").map(p => p.trim()).find(p => p.startsWith(name + "="))?.slice(name.length + 1);
}
function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  return readCookie(name) === value;
}
function apply(appearance: DesignAppearance) {
  const root = document.documentElement;
  root.dataset.design = appearance.design;
  root.dataset.theme = appearance.theme;
  root.dataset.nextDesignEnabled = String(appearance.nextEnabled);
  document.body.classList.toggle("dracoteka-1", appearance.design === "next");
}
function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-design"] });
  return () => observer.disconnect();
}
export function useDesign() {
  const initial = useContext(DesignContext);
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.design === "next" ? "next" : "classic", () => initial.design);
}
export function persistDesign(design: DesignId, nextEnabled: boolean) {
  if (design !== "classic" && design !== "next") return false;
  if (design === "next" && !nextEnabled) return false;
  const current: DesignId = document.documentElement.dataset.design === "next" ? "next" : "classic";
  const theme = resolveTheme(document.documentElement.dataset.theme);
  if (!writeCookie(designThemeCookie(current), theme)) return false;
  if (!writeCookie(DESIGN_COOKIE, design)) return false;
  apply({ design, nextEnabled, theme: resolveDesignTheme(design, readCookie) });
  window.dispatchEvent(new Event(changeEvent));
  return true;
}

export function DesignProvider({ initial, children }: { initial: DesignAppearance; children: ReactNode }) {
  const [nextEnabled, setNextEnabled] = useState(initial.nextEnabled);
  const pathname = usePathname(), router = useRouter(), epoch = useRef(0);
  useEffect(() => {
    const changed = () => { epoch.current++; };
    window.addEventListener(changeEvent, changed);
    window.addEventListener("dracoteka-theme-change", changed);
    return () => { window.removeEventListener(changeEvent, changed); window.removeEventListener("dracoteka-theme-change", changed); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      if (document.hidden) return;
      const version = epoch.current;
      try {
        const r = await fetch("/api/ui/design", { cache: "no-store", signal: controller.signal });
        if (!r.ok) return;
        const value: DesignAppearance = await r.json();
        if (!["classic", "next"].includes(value.design) || typeof value.nextEnabled !== "boolean" || !["tea", "paper", "night"].includes(value.theme)) return;
        value.design = resolveDesign(value.design, value.nextEnabled);
        setNextEnabled(value.nextEnabled);
        if (version !== epoch.current && value.nextEnabled) return;
        const wasNext = document.documentElement.dataset.design === "next";
        apply(version !== epoch.current && !value.nextEnabled ? { ...value, design: "classic", theme: resolveDesignTheme("classic", readCookie) } : value);
        if (wasNext && !value.nextEnabled && !pathname.startsWith("/read/")) router.refresh();
      } catch { /* Offline appearance stays usable; a server response remains authoritative. */ }
    };
    void check();
    const focus = () => { void check(); };
    const timer = setInterval(() => { if (document.documentElement.dataset.design === "next") void check(); }, 30000);
    window.addEventListener("focus", focus);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", focus); };
  }, [pathname, router]);
  return <DesignContext.Provider value={{ ...initial, nextEnabled }}>{children}</DesignContext.Provider>;
}

export function DesignSwitch({ compact = false }: { compact?: boolean }) {
  const appearance = useContext(DesignContext), selected = useDesign(), router = useRouter(), pathname = usePathname();
  const [error, setError] = useState("");
  const choose = (design: DesignId) => {
    try {
      if (!persistDesign(design, appearance.nextEnabled)) { setError("Не удалось сохранить оформление. Проверьте доступность cookie."); return; }
    } catch { setError("Не удалось сохранить оформление. Проверьте доступность cookie."); return; }
    setError("");
    if (!pathname.startsWith("/read/")) router.refresh();
  };
  if (compact) return appearance.nextEnabled ? <label className="design-quick-switch"><span className="sr-only">Оформление сайта</span><select aria-label="Оформление сайта" value={selected} onChange={e => choose(e.target.value as DesignId)}><option value="classic">Classic</option><option value="next">Next · эксперимент</option></select>{error && <span role="alert">{error}</span>}</label> : null;
  return <section className="design-preference" aria-label="Вариант оформления"><h2>Оформление сайта</h2><p>{appearance.nextEnabled ? "Classic — знакомая чайная. Next — альтернативное оформление." : "Classic — знакомое оформление нашей чайной."}</p><div role="group" aria-label="Выбор оформления">{(["classic", ...(appearance.nextEnabled ? ["next"] : [])] as DesignId[]).map(design => <button type="button" key={design} aria-pressed={selected === design} onClick={() => choose(design)}>{design === "classic" ? "Classic" : "Next · экспериментальное"}</button>)}</div>{error && <p role="alert">{error}</p>}</section>;
}
