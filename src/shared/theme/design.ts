import { resolveTheme, THEME_COOKIE, type ThemeId } from "./themes";

export type DesignId = "classic" | "next";
export const DESIGN_COOKIE = "dracoteka-design";
export const NEXT_THEME_COOKIE = "dracoteka-next-theme";

export function resolveDesign(value: string | undefined, nextEnabled: boolean): DesignId {
  return nextEnabled && value === "next" ? "next" : "classic";
}

export function nextDesignEnabled(env: Record<string, string | undefined>) {
  return env.DRACOTEKA_NEXT_DESIGN_ENABLED === "true" ||
    (env.DRACOTEKA_NEXT_DESIGN_ENABLED === undefined && env.COMIC_DIARY_DEPLOYMENT_ENV === "staging");
}

export type DesignAppearance = { design: DesignId; nextEnabled: boolean; theme: ThemeId };

export function designThemeCookie(design: DesignId) {
  return design === "next" ? NEXT_THEME_COOKIE : THEME_COOKIE;
}

export function resolveDesignTheme(design: DesignId, read: (name: string) => string | undefined): ThemeId {
  return resolveTheme(read(designThemeCookie(design)) ?? read(THEME_COOKIE));
}
