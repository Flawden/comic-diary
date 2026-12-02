"use client";
import Link from "next/link";
import { useNotes } from "./use-notes";
import type { TeahouseNote } from "./policy";

export function AdminDeskNote({ notes, serverNow, canEditCatalog }: { notes: TeahouseNote[]; serverNow: number; canEditCatalog: boolean }) {
  const { note } = useNotes(notes, serverNow);
  if (!note) return null;
  return <aside className="admin-dashboard-panel admin-dashboard-guidance" aria-labelledby="admin-dashboard-guidance-heading">
    <div className="admin-dashboard-section-heading"><div>
      <p className="admin-dashboard-eyebrow">Записка на столике</p>
      <h2 id="admin-dashboard-guidance-heading">{note.title}</h2>
    </div></div>
    <p className="teahouse-note-body">{note.body}</p>
    {canEditCatalog && <Link href="/admin/comics#chapters" className="admin-dashboard-guidance-link">Проверить главы <span aria-hidden="true">↗</span></Link>}
    <div className="admin-dashboard-guidance-ornament" aria-hidden="true">✦ ─── ✦</div>
  </aside>;
}
