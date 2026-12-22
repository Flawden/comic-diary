import Link from "next/link";
import { redirect } from "next/navigation";
import { getAdminWorkspaceAccess } from "@/modules/admin-ui/admin-page-access";
import { invitationActor } from "@/modules/auth/beta-invitation-http";
import { listNotes } from "@/modules/teahouse-notes/service";
import { NoteManager } from "@/modules/teahouse-notes/NoteManager";
export const dynamic = "force-dynamic";
export default async function NotesPage() {
  const access = await getAdminWorkspaceAccess();
  if (!access.currentUser) redirect("/login?next=%2Fadmin%2Fteahouse-notes");
  if (access.currentUser.role !== "ADMIN") return <div className="reader-page"><h1>Доступ запрещён</h1><p>Записками управляет только администратор.</p><Link href="/catalog">В каталог</Link></div>;
  return <div className="reader-page admin-page notes-page">
    <h1>Записки чайной</h1>
    <p>Тёплые слова для каталога и записки на столике в панели управления. Видны по очереди каждые 12 секунд; при уменьшении движения — без автоматического перелистывания.</p>
    <NoteManager initial={await listNotes(await invitationActor())} />
  </div>;
}
