import {cache} from "react";
import 'server-only';
import {db} from '@/db';import {siteVisuals,comicMobileArt,comics,administrativeAuditEvents} from '@/db/schema';
import {eq,and,sql} from 'drizzle-orm';
import {requireInvitationAdmin,type InvitationActor} from '@/modules/auth/beta-invitation-admin';
import {AppearanceError} from '@/modules/appearance/policy';
import {authorizeCatalogPresentationActor} from '@/modules/catalog/work-presentation-service';
import {SHARED_CATALOG_ADVISORY_LOCK} from '@/modules/catalog/canonical-catalog-write';
import {visualKeys,managedImage,type Visual,type VisualKey} from './policy';
export const readVisuals=cache(async()=>await db.select().from(siteVisuals) as Visual[]);
function revision(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<0)throw new AppearanceError(400,'invalid_revision');return Number(v);}
function image(v:unknown){try{return managedImage(v);}catch{throw new AppearanceError(400,'invalid_image');}}
export async function saveVisual(actor:InvitationActor,input:Record<string,unknown>){
 if(Object.keys(input).some(k=>!['key','desktop','mobile','revision'].includes(k))||!visualKeys.includes(input.key as VisualKey))throw new AppearanceError(400,'invalid_request');
 const key=input.key as VisualKey,desktop=image(input.desktop),mobile=image(input.mobile),rev=revision(input.revision);
 return db.transaction(async tx=>{await tx.execute(sql`SELECT pg_advisory_xact_lock(536000070)`);await requireInvitationAdmin(tx,actor);
 const[old]=await tx.select().from(siteVisuals).where(eq(siteVisuals.key,key)).for('update');if(old?.revision===rev+1&&old.desktop===desktop&&old.mobile===mobile)return old;if((old?.revision??0)!==rev)throw new AppearanceError(409,'visual_changed');
 const[row]=await tx.insert(siteVisuals).values({key,desktop,mobile,revision:rev+1}).onConflictDoUpdate({target:siteVisuals.key,set:{desktop,mobile,revision:rev+1,updatedAt:new Date()}}).returning();
 await tx.insert(administrativeAuditEvents).values({actorUserId:actor.userId,actorRole:'ADMIN',action:'SITE_APPEARANCE_UPDATE',targetType:'SITE_APPEARANCE',targetKey:'appearance:'+key,details:{channel:'site-appearance',revision:row.revision}});return row;});
}
export async function saveComicMobile(actor:InvitationActor,id:number,input:Record<string,unknown>){
 if(!Number.isSafeInteger(id)||id<1||Object.keys(input).some(k=>!['coverMobile','bannerMobile','revision'].includes(k)))throw new AppearanceError(400,'invalid_request');
 const coverMobile=image(input.coverMobile),bannerMobile=image(input.bannerMobile),rev=revision(input.revision);
 return db.transaction(async tx=>{await tx.execute(sql`SELECT pg_advisory_xact_lock(${SHARED_CATALOG_ADVISORY_LOCK})`);const user=await authorizeCatalogPresentationActor(tx,actor);
 const[comic]=await tx.select({id:comics.id,slug:comics.slug}).from(comics).where(and(eq(comics.id,id),eq(comics.visibility,'SHARED'))).for('update');if(!comic)throw new AppearanceError(404,'not_found');
 const[old]=await tx.select().from(comicMobileArt).where(eq(comicMobileArt.comicId,id));if(old?.revision===rev+1&&old.coverMobile===coverMobile&&old.bannerMobile===bannerMobile)return old;if((old?.revision??0)!==rev)throw new AppearanceError(409,'visual_changed');
 const[row]=await tx.insert(comicMobileArt).values({comicId:id,coverMobile,bannerMobile,revision:rev+1}).onConflictDoUpdate({target:comicMobileArt.comicId,set:{coverMobile,bannerMobile,revision:rev+1,updatedAt:new Date()}}).returning();
 await tx.insert(administrativeAuditEvents).values({actorUserId:user.id,actorRole:user.role,action:'COMIC_UPDATE',targetType:'COMIC',targetId:id,targetKey:comic.slug,details:{channel:'responsive-art',revision:row.revision}});return row;});
}
