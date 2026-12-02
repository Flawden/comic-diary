"use client";
import { useState, type FormEvent } from "react";
import { noteVisible, type NoteInput, type TeahouseNote } from "./policy";

const empty: NoteInput = { placement: "CATALOG", title: "", body: "", enabled: true, sortOrder: 0, startMinute: null, endMinute: null };
const time = (minute: number | null) => minute === null ? "" : `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const fromTime = (value: string) => value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
const errors: Record<string, string> = {
  note_changed: "Записку уже изменили. Обновите список и повторите правку.",
  not_found: "Записка уже удалена. Обновите список.",
  invalid_note: "Проверьте текст, порядок и диапазон времени. Начало и конец должны отличаться.",
  note_limit: "Можно хранить до 200 записок. Удалите ненужные.",
  forbidden: "Управлять записками может только ADMIN.",
  unauthorized: "Сессия истекла. Войдите снова.",
};
export function NoteManager({ initial }: { initial: TeahouseNote[] }) {
  const [notes, setNotes] = useState(initial);
  const [editing, setEditing] = useState<TeahouseNote | null>(null);
  const [draft, setDraft] = useState<NoteInput>({...empty});
  const [scheduled, setScheduled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [previewTime, setPreviewTime] = useState("12:00");
  const previewNow = Date.parse(`2026-01-01T${previewTime || "12:00"}:00+03:00`);
  const preview = { ...draft, startMinute: scheduled ? draft.startMinute : null, endMinute: scheduled ? draft.endMinute : null };
  async function request(method: string, body?: unknown) {
    const response = await fetch("/api/admin/teahouse-notes", { method, cache: "no-store", headers: { "Content-Type": "application/json" }, ...(body !== undefined ? {body: JSON.stringify(body)} : {}) });
    const result = await response.json();
    if (!response.ok) throw Error(errors[result.error] ?? "Не удалось сохранить. Обновите список перед повторной попыткой.");
    return result;
  }
  function reset() { setEditing(null); setDraft({...empty}); setScheduled(false); }
  async function refresh() {
    setBusy(true); setMessage("");
    try { setNotes(await request("GET")); setMessage("Список обновлён. Черновик сохранён в форме."); }
    catch(e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const saved: TeahouseNote = await request(editing ? "PATCH" : "POST", editing ? { id: editing.id, revision: editing.revision, note: preview } : preview);
      setNotes(current => [...current.filter(n => n.id !== saved.id), saved]); reset(); setMessage("Записка сохранена. На сайте появится после обновления страницы.");
    } catch(e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  async function remove(note: TeahouseNote) {
    if (!window.confirm(`Удалить записку «${note.title}»?`)) return;
    setBusy(true); setMessage("");
    try { await request("DELETE", { id: note.id, revision: note.revision }); setNotes(current => current.filter(n => n.id !== note.id)); if (editing?.id === note.id) reset(); setMessage("Записка удалена."); }
    catch(e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <>
    <p role="status" className="notes-status">{message}</p>
    <form onSubmit={save} className="notes-form reader-card">
      <h2>{editing ? "Редактировать записку" : "Новая записка"}</h2>
      <fieldset disabled={busy}>
        <label>Место показа<select value={draft.placement} onChange={e => setDraft({...draft, placement: e.target.value as NoteInput["placement"]})}><option value="CATALOG">Каталог — записки чайной</option><option value="ADMIN">Админка — записка на столике</option></select></label>
        <label>Заголовок<input required maxLength={120} value={draft.title} onChange={e => setDraft({...draft, title: e.target.value})} /></label>
        <label>Текст<textarea required rows={4} maxLength={1000} value={draft.body} onChange={e => setDraft({...draft, body: e.target.value})} /></label>
        <label>Порядок показа<input required type="number" min={0} max={9999} value={draft.sortOrder} onChange={e => setDraft({...draft, sortOrder: Number(e.target.value)})} /></label>
        <label className="notes-check"><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({...draft, enabled: e.target.checked})} />Показывать записку</label>
        <label className="notes-check"><input type="checkbox" checked={scheduled} onChange={e => setScheduled(e.target.checked)} />Только в определённое время</label>
        <p>Ежедневно, по московскому времени (UTC+3). Без условия — весь день. Ночной диапазон, например 22:00–06:00, проходит через полночь.</p>
        {scheduled && <div className="notes-time"><label>С<input type="time" required value={time(draft.startMinute)} onChange={e => setDraft({...draft, startMinute: fromTime(e.target.value)})} /></label><label>До<input type="time" required value={time(draft.endMinute)} onChange={e => setDraft({...draft, endMinute: fromTime(e.target.value)})} /></label></div>}
        <div className="notes-actions"><button type="submit">{busy ? "Сохранение…" : "Сохранить записку"}</button>{editing && <button type="button" onClick={reset}>Отменить редактирование</button>}</div>
      </fieldset>
      <section className="notes-preview" aria-label="Предпросмотр записки"><h3>Предпросмотр</h3><label>Время для проверки (МСК)<input type="time" value={previewTime} onChange={e => setPreviewTime(e.target.value)} /></label><p>{noteVisible(preview, previewNow) ? "В это время показывается" : "В это время скрыта"}</p><strong>{draft.title || "Заголовок записки"}</strong><p className="teahouse-note-body">{draft.body || "Текст записки"}</p></section>
    </form>
    <div className="notes-actions"><h2>Все записки ({notes.length}/200)</h2><button disabled={busy} onClick={refresh}>Обновить список</button></div>
    <div className="notes-list">{[...notes].sort((a,b) => a.placement.localeCompare(b.placement) || a.sortOrder-b.sortOrder || a.id-b.id).map(note => <article className="reader-card" key={note.id}>
      <h3>{note.title}</h3><p className="teahouse-note-body">{note.body}</p>
      <p>{note.placement === "CATALOG" ? "Каталог" : "Админка"} · {note.enabled ? "Включена" : "Выключена"} · Порядок: {note.sortOrder} · {note.startMinute === null ? "Весь день" : `${time(note.startMinute)}–${time(note.endMinute)} МСК`}</p>
      <div className="notes-actions"><button disabled={busy} onClick={() => {setEditing(note); setDraft({placement:note.placement,title:note.title,body:note.body,enabled:note.enabled,sortOrder:note.sortOrder,startMinute:note.startMinute,endMinute:note.endMinute}); setScheduled(note.startMinute !== null); setMessage(""); document.querySelector(".notes-form")?.scrollIntoView({block:"start"});}}>Редактировать</button><button disabled={busy} onClick={() => remove(note)}>Удалить</button></div>
    </article>)}</div>
    {!notes.length && <p>Записок пока нет. Создайте первую выше.</p>}
  </>;
}
