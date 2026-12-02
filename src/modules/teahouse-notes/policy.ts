export type NotePlacement = "CATALOG" | "ADMIN";
export type NoteInput = {
  placement: NotePlacement;
  title: string;
  body: string;
  enabled: boolean;
  sortOrder: number;
  startMinute: number | null;
  endMinute: number | null;
};
export type TeahouseNote = NoteInput & { id: number; revision: number };
export const NOTE_TIME_ZONE = "Europe/Moscow";

export function parseNote(input: unknown): NoteInput | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const v = input as Record<string, unknown>;
  const fields = ["placement", "title", "body", "enabled", "sortOrder", "startMinute", "endMinute"];
  if (Object.keys(v).length !== fields.length || Object.keys(v).some(k => !fields.includes(k))) return null;
  if (v.placement !== "CATALOG" && v.placement !== "ADMIN") return null;
  if (typeof v.title !== "string" || typeof v.body !== "string" || typeof v.enabled !== "boolean") return null;
  const title = v.title.trim(), body = v.body.trim();
  if (!title || title.length > 120 || !body || body.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(title + body)) return null;
  if (!Number.isInteger(v.sortOrder) || Number(v.sortOrder) < 0 || Number(v.sortOrder) > 9999) return null;
  const minute = (n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) < 1440;
  if (!(v.startMinute === null && v.endMinute === null) &&
      !(minute(v.startMinute) && minute(v.endMinute) && v.startMinute !== v.endMinute)) return null;
  return { placement: v.placement, title, body, enabled: v.enabled, sortOrder: Number(v.sortOrder),
    startMinute: v.startMinute as number | null, endMinute: v.endMinute as number | null };
}

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: NOTE_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function moscowMinute(now: number): number {
  const parts = clock.formatToParts(new Date(now));
  return Number(parts.find(p => p.type === "hour")!.value) * 60 + Number(parts.find(p => p.type === "minute")!.value);
}
/** Daily half-open interval [start,end); an overnight window wraps at midnight. */
export function noteVisible(note: NoteInput, now: number): boolean {
  if (!note.enabled) return false;
  if (note.startMinute === null || note.endMinute === null) return true;
  const minute = moscowMinute(now);
  return note.startMinute < note.endMinute
    ? minute >= note.startMinute && minute < note.endMinute
    : minute >= note.startMinute || minute < note.endMinute;
}
export function eligibleNotes(notes: TeahouseNote[], now: number) {
  return notes.filter(n => noteVisible(n, now)).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}
