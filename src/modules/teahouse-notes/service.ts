import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { teahouseNotes, teahouseNoteEvents } from "@/db/schema";
import { requireInvitationAdmin, InvitationError, type InvitationActor } from "@/modules/auth/beta-invitation-admin";
import { parseNote, type NotePlacement, type TeahouseNote } from "./policy";

export async function publishedNotes(placement: NotePlacement): Promise<TeahouseNote[]> {
  return db.select().from(teahouseNotes)
    .where(and(eq(teahouseNotes.placement, placement), eq(teahouseNotes.enabled, true)))
    .orderBy(asc(teahouseNotes.sortOrder), asc(teahouseNotes.id)).limit(200);
}
export async function listNotes(actor: InvitationActor) {
  return db.transaction(async tx => {
    await requireInvitationAdmin(tx, actor);
    return tx.select().from(teahouseNotes).orderBy(asc(teahouseNotes.placement), asc(teahouseNotes.sortOrder), asc(teahouseNotes.id));
  });
}
export async function mutateNote(actor: InvitationActor, action: "CREATED" | "UPDATED" | "DELETED", input: unknown, id?: number, revision?: number) {
  const note = action === "DELETED" ? null : parseNote(input);
  if (action !== "DELETED" && !note) throw new InvitationError(400, "invalid_note");
  if (action !== "CREATED" && (!Number.isSafeInteger(id) || Number(id) < 1 || !Number.isSafeInteger(revision) || Number(revision) < 1))
    throw new InvitationError(400, "invalid_request");
  return db.transaction(async tx => {
    await requireInvitationAdmin(tx, actor);
    // Serialize the bounded collection and revisions across concurrent administrators.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(536000056)`);
    let row: TeahouseNote;
    if (action === "CREATED") {
      const count = await tx.execute<{n: number}>(sql`SELECT count(*)::int n FROM teahouse_notes`);
      if (count.rows[0].n >= 200) throw new InvitationError(409, "note_limit");
      [row] = await tx.insert(teahouseNotes).values(note!).returning();
    } else {
      const [old] = await tx.select().from(teahouseNotes).where(eq(teahouseNotes.id, id!)).for("update");
      if (!old) throw new InvitationError(404, "not_found");
      if (old.revision !== revision) throw new InvitationError(409, "note_changed");
      if (action === "DELETED") {
        [row] = await tx.delete(teahouseNotes).where(eq(teahouseNotes.id, id!)).returning();
      } else {
        [row] = await tx.update(teahouseNotes).set({...note!, revision: old.revision + 1}).where(eq(teahouseNotes.id, id!)).returning();
      }
    }
    await tx.insert(teahouseNoteEvents).values({noteId: row.id, actorUserId: actor.userId, action, revision: row.revision});
    const live = await tx.execute(sql`SELECT 1 FROM sessions WHERE id=${actor.sessionId} AND user_id=${actor.userId} AND expires_at>clock_timestamp()`);
    if (live.rows.length !== 1) throw new InvitationError(401, "unauthorized");
    return row;
  });
}

export async function noteDisplay(placement: NotePlacement) {
  const notes = await publishedNotes(placement);
  return { notes, serverNow: Date.now() };
}
