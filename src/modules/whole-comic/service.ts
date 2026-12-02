import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, sessions, comics, chapters, userComics, comicReadingSettings, wholeComicScenes, wholeComicProgress, administrativeAuditEvents } from "@/db/schema";
import { hasPermission } from "@/modules/auth/permissions";
import { canUseFullAccountSession } from "@/modules/auth/registration-activation-policy";
import { SHARED_CATALOG_ADVISORY_LOCK } from "@/modules/catalog/canonical-catalog-write";
import type { InvitationActor } from "@/modules/auth/beta-invitation-admin";
import type { Scene, WholeView, WholeSettings } from "./policy";
import { WholeError, parseSettings, parseProgress, chooseScene, pagePercent } from "./policy";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function authorize(tx: Tx, actor: InvitationActor, edit: boolean) {
  const [u] = await tx.select({id:users.id,role:users.role,isActive:users.isActive,emailVerifiedAt:users.emailVerifiedAt,verificationRequiredAt:users.verificationRequiredAt})
    .from(users).where(eq(users.id,actor.userId)).for("share");
  if (!u || !canUseFullAccountSession(u)) throw new WholeError(401,"unauthorized");
  const live = await tx.select({id:sessions.id}).from(sessions).where(and(eq(sessions.id,actor.sessionId),eq(sessions.userId,actor.userId),sql`${sessions.expiresAt}>clock_timestamp()`)).for("share");
  if (!live.length) throw new WholeError(401,"unauthorized");
  if (edit && !hasPermission(u.role,"EDIT_SHARED_CATALOG")) throw new WholeError(403,"forbidden");
  return u;
}
async function liveSession(tx:Tx, actor:InvitationActor) {
  const r=await tx.execute(sql`SELECT 1 FROM sessions WHERE id=${actor.sessionId} AND user_id=${actor.userId} AND expires_at>clock_timestamp()`);
  if (!r.rows.length) throw new WholeError(401,"unauthorized");
}
async function view(tx:Tx | typeof db, comicId:number, viewerId:number|null):Promise<WholeView|null> {
  const [settings]=await tx.select().from(comicReadingSettings).where(eq(comicReadingSettings.comicId,comicId));
  if(!settings)return null;
  const [book]=await tx.select({sourceUrl:comics.sourceUrl,coverUrl:comics.coverUrl}).from(comics).where(eq(comics.id,comicId));
  const [progress]=viewerId===null?[]:await tx.select().from(wholeComicProgress).where(and(eq(wholeComicProgress.userId,viewerId),eq(wholeComicProgress.comicId,comicId)));
  const pages=progress?.pages??0;
  const scenes:Scene[]=settings.mode==='WHOLE'?await tx.select({threshold:wholeComicScenes.threshold,desktop:wholeComicScenes.desktop,mobile:wholeComicScenes.mobile,wide:wholeComicScenes.wide}).from(wholeComicScenes).where(eq(wholeComicScenes.comicId,comicId)):[];
  const selected=settings.totalPages?chooseScene(scenes,pages,settings.totalPages):null;
  return {mode:settings.mode,totalPages:settings.totalPages,readingMinutes:settings.readingMinutes,pages,revision:progress?.revision??0,percent:settings.totalPages?pagePercent(pages,settings.totalPages):0,
    scene:selected??(book?.coverUrl?{threshold:0,desktop:book.coverUrl,mobile:null,wide:null}:null),sourceUrl:book?.sourceUrl??null,pageUrlTemplate:settings.pageUrlTemplate};
}
/** Caller already resolved the book's visibility; future scenes never enter reader props. */
export async function wholeReaderView(comicId:number, viewerId:number|null) { return view(db,comicId,viewerId); }
export async function readWholeSettings(actor:InvitationActor,comicId:number):Promise<WholeSettings> {
  return db.transaction(async tx=>{
    await authorize(tx,actor,true);
    const [book]=await tx.select({id:comics.id}).from(comics).where(and(eq(comics.id,comicId),eq(comics.visibility,'SHARED')));
    if(!book)throw new WholeError(404,'not_found');
    const [settings]=await tx.select().from(comicReadingSettings).where(eq(comicReadingSettings.comicId,comicId));
    const scenes=await tx.select({threshold:wholeComicScenes.threshold,desktop:wholeComicScenes.desktop,mobile:wholeComicScenes.mobile,wide:wholeComicScenes.wide}).from(wholeComicScenes).where(eq(wholeComicScenes.comicId,comicId));
    const volumes=await tx.execute<{n:number}>(sql`SELECT count(DISTINCT volume_number)::int n FROM chapters WHERE comic_id=${comicId} AND kind='MAIN'`);
    return settings?{mode:settings.mode,totalPages:settings.totalPages,readingMinutes:settings.readingMinutes,pageUrlTemplate:settings.pageUrlTemplate,revision:settings.revision,scenes}:{mode:volumes.rows[0].n>1?'MULTI':'SINGLE',totalPages:null,readingMinutes:null,pageUrlTemplate:null,revision:0,scenes};
  },{isolationLevel:'repeatable read'});
}
export async function saveWholeSettings(actor:InvitationActor,comicId:number,input:unknown) {
  const data=parseSettings(input);
  return db.transaction(async tx=>{
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SHARED_CATALOG_ADVISORY_LOCK})`);
    const user=await authorize(tx,actor,true);
    const [book]=await tx.select({id:comics.id,slug:comics.slug}).from(comics).where(and(eq(comics.id,comicId),eq(comics.visibility,'SHARED'))).for('update');
    if(!book)throw new WholeError(404,'not_found');
    const [old]=await tx.select().from(comicReadingSettings).where(eq(comicReadingSettings.comicId,comicId)).for('update');
    if((old?.revision??0)!==data.revision)throw new WholeError(409,'settings_changed');
    if(data.mode==='WHOLE'){
      const existing=await tx.select({id:chapters.id}).from(chapters).where(eq(chapters.comicId,comicId)).limit(1);
      if(existing.length)throw new WholeError(409,'has_chapters');
      const max=await tx.execute<{n:number}>(sql`SELECT coalesce(max(pages),0)::int n FROM whole_comic_progress WHERE comic_id=${comicId}`);
      if(max.rows[0].n>data.totalPages!)throw new WholeError(409,'total_below_progress');
    }else if(old?.mode==='WHOLE'){
      const saved=await tx.select({userId:wholeComicProgress.userId}).from(wholeComicProgress).where(eq(wholeComicProgress.comicId,comicId)).limit(1);
      if(saved.length)throw new WholeError(409,'has_page_progress');
    }
    const revision=data.revision+1;
    const values={comicId,mode:data.mode,totalPages:data.totalPages,readingMinutes:data.readingMinutes,pageUrlTemplate:data.pageUrlTemplate,revision};
    await tx.insert(comicReadingSettings).values(values).onConflictDoUpdate({target:comicReadingSettings.comicId,set:values});
    await tx.delete(wholeComicScenes).where(eq(wholeComicScenes.comicId,comicId));
    for(const scene of data.scenes)if(scene.desktop)await tx.insert(wholeComicScenes).values({comicId,...scene});
    await tx.update(comics).set({updatedAt:new Date()}).where(eq(comics.id,comicId));
    await tx.insert(administrativeAuditEvents).values({actorUserId:user.id,actorRole:user.role,action:'COMIC_UPDATE',targetType:'COMIC',targetId:comicId,targetKey:book.slug,details:{channel:'whole-comic',mode:data.mode,revision,sceneCount:data.scenes.filter(s=>s.desktop).length}});
    await liveSession(tx,actor);
    return {ok:true,revision};
  });
}
export async function saveWholeProgress(actor:InvitationActor,input:unknown) {
  const data=parseProgress(input);
  return db.transaction(async tx=>{
    await authorize(tx,actor,false);
    const [book]=await tx.select({id:comics.id}).from(comics).where(and(eq(comics.id,data.comicId),eq(comics.visibility,'SHARED'),eq(comics.publicationStatus,'PUBLISHED'))).for('share');
    if(!book)throw new WholeError(404,'not_found');
    const [settings]=await tx.select().from(comicReadingSettings).where(eq(comicReadingSettings.comicId,data.comicId)).for('share');
    if(!settings || settings.mode!=='WHOLE' || !settings.totalPages)throw new WholeError(409,'not_whole');
    if(data.pages>settings.totalPages)throw new WholeError(400,'invalid_pages');
    const [shelf]=await tx.select({id:userComics.id,startedAt:userComics.startedAt}).from(userComics).where(and(eq(userComics.userId,actor.userId),eq(userComics.comicId,data.comicId),eq(userComics.inLibrary,true))).for('update');
    if(!shelf)throw new WholeError(409,'not_in_library');
    const [old]=await tx.select().from(wholeComicProgress).where(and(eq(wholeComicProgress.userId,actor.userId),eq(wholeComicProgress.comicId,data.comicId))).for('update');
    if((old?.revision??0)!==data.revision)throw new WholeError(409,'progress_changed');
    const values={userId:actor.userId,comicId:data.comicId,pages:data.pages,revision:data.revision+1,updatedAt:new Date()};
    await tx.insert(wholeComicProgress).values(values).onConflictDoUpdate({target:[wholeComicProgress.userId,wholeComicProgress.comicId],set:values});
    await tx.update(userComics).set({status:data.pages===settings.totalPages?'COMPLETED':data.pages>0?'READING':'WANT_TO_READ',startedAt:data.pages>0?(shelf.startedAt??new Date()):shelf.startedAt,completedAt:data.pages===settings.totalPages?new Date():null,updatedAt:new Date()}).where(eq(userComics.id,shelf.id));
    await liveSession(tx,actor);
    return view(tx,data.comicId,actor.userId);
  });
}
