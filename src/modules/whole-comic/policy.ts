export const layouts = ["SINGLE", "MULTI", "WHOLE"] as const;
export type Layout = typeof layouts[number];
export const layoutLabels: Record<Layout, string> = { SINGLE: "Однотомник", MULTI: "Многотомник", WHOLE: "Цельный комикс" };
export const sceneSizes = { desktop: [1600, 800], mobile: [900, 900], wide: [2400, 900] } as const;
export type SceneVariant = keyof typeof sceneSizes;
export type Scene = { threshold: number; desktop: string | null; mobile: string | null; wide: string | null };
export type WholeSettings = { mode: Layout; totalPages: number | null; readingMinutes: number | null; pageUrlTemplate: string | null; revision: number; scenes: Scene[] };
export type WholeView = { mode: Layout; totalPages: number | null; readingMinutes: number | null; pages: number; revision: number; percent: number; scene: Scene | null; sourceUrl: string | null; pageUrlTemplate: string | null };
export class WholeError extends Error {
  constructor(readonly status: number, readonly kind: string) { super(kind); }
}
function exact(value: unknown, fields: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== fields.length || Object.keys(value).some(k => !fields.includes(k))) throw new WholeError(400, "invalid_request");
  return value as Record<string, unknown>;
}
export function positiveId(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 2147483647) throw new WholeError(400, "invalid_request");
  return Number(value);
}
function optionalPositive(value: unknown) { return value === null ? null : positiveId(value); }
export function parseRevision(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) >= 2147483647) throw new WholeError(400, "invalid_request");
  return Number(value);
}
export function safeSource(value: string | null) {
  if (!value || value.length > 2000) return null;
  try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; }
}
export function parseSettings(input: unknown): WholeSettings {
  const v = exact(input, ["mode", "totalPages", "readingMinutes", "pageUrlTemplate", "revision", "scenes"]);
  if (!layouts.includes(v.mode as Layout)) throw new WholeError(400, "invalid_settings");
  const totalPages = optionalPositive(v.totalPages), readingMinutes = optionalPositive(v.readingMinutes);
  if ((totalPages !== null && totalPages > 100000) || (readingMinutes !== null && readingMinutes > 100000) || (v.mode === "WHOLE" && totalPages === null)) throw new WholeError(400, "invalid_settings");
  let template: string | null = null;
  if (v.pageUrlTemplate !== null) {
    if (typeof v.pageUrlTemplate !== "string" || v.pageUrlTemplate.length > 700) throw new WholeError(400, "invalid_template");
    template = v.pageUrlTemplate.trim();
    if (template.split("{page}").length !== 2 || !safeSource(template.replace("{page}", "1"))) throw new WholeError(400, "invalid_template");
    if (!template.startsWith("https://")) throw new WholeError(400, "invalid_template");
  }
  if (!Array.isArray(v.scenes) || v.scenes.length > 11) throw new WholeError(400, "invalid_scenes");
  const scenes = v.scenes.map(raw => {
    const s = exact(raw, ["threshold", "desktop", "mobile", "wide"]);
    if (!Number.isInteger(s.threshold) || Number(s.threshold) < 0 || Number(s.threshold) > 100 || Number(s.threshold) % 10 !== 0) throw new WholeError(400, "invalid_scenes");
    for (const key of ["desktop", "mobile", "wide"]) if (s[key] !== null && (typeof s[key] !== "string" || !/^\/media\/covers\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(s[key] as string))) throw new WholeError(400, "invalid_scene_url");
    if (!s.desktop && (s.mobile || s.wide)) throw new WholeError(400, "desktop_required");
    return { threshold: Number(s.threshold), desktop: s.desktop as string | null, mobile: s.mobile as string | null, wide: s.wide as string | null };
  });
  if (new Set(scenes.map(s => s.threshold)).size !== scenes.length) throw new WholeError(400, "invalid_scenes");
  return { mode: v.mode as Layout, totalPages, readingMinutes, pageUrlTemplate: template, revision: parseRevision(v.revision), scenes };
}
export function pagePercent(pages: number, total: number) { return Math.floor(Math.max(0, Math.min(pages, total)) * 100 / total); }
export function chooseScene(scenes: Scene[], pages: number, total: number): Scene | null {
  const percent = pagePercent(pages, total);
  return [...scenes].filter(s => s.desktop && s.threshold <= percent).sort((a,b) => b.threshold - a.threshold)[0] ?? null;
}
export function readingLink(view: WholeView) {
  if (view.pageUrlTemplate && view.totalPages) {
    const page = view.pages >= view.totalPages ? 1 : view.pages + 1;
    return { href: safeSource(view.pageUrlTemplate.replace("{page}", String(page))), page,
      label: view.pages >= view.totalPages ? "Прочитать заново" : view.pages > 0 ? "Продолжить чтение" : "Начать чтение" };
  }
  return { href: safeSource(view.sourceUrl), page: null, label: "Открыть источник" };
}
export function parseProgress(input: unknown) {
  const v = exact(input, ["comicId", "pages", "revision"]);
  if (!Number.isSafeInteger(v.pages) || Number(v.pages) < 0 || Number(v.pages) > 100000) throw new WholeError(400, "invalid_pages");
  return { comicId: positiveId(v.comicId), pages: Number(v.pages), revision: parseRevision(v.revision) };
}
