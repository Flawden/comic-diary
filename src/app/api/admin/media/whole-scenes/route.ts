import { NextResponse, type NextRequest } from "next/server";
import { authorizeSharedCatalogMutationRequest } from "@/modules/catalog/shared-catalog-authorization";
import { invitationActor } from "@/modules/auth/beta-invitation-http";
import { readWholeSettings } from "@/modules/whole-comic/service";
import { WholeError, positiveId, sceneSizes, type SceneVariant } from "@/modules/whole-comic/policy";
import { wholeResponse } from "@/modules/whole-comic/http";
import { MAX_COVER_BYTES,readCoverRequest,storeCover } from "@/modules/media/cover-storage";
export const runtime='nodejs';
export function POST(request:NextRequest) {
  return wholeResponse(async()=>{
    const auth=await authorizeSharedCatalogMutationRequest(request);
    if(!auth.ok)throw new WholeError(auth.status,auth.kind);
    const actor=await invitationActor();
    if(!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;'))throw new WholeError(415,'invalid_media');
    let form:FormData;
    try {const bytes=await readCoverRequest(request);form=await new NextResponse(Buffer.from(bytes),{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();}
    catch {throw new WholeError(413,'invalid_media');}
    if([...form.keys()].length!==3 || !['comicId','variant','file'].every(k=>form.has(k)))throw new WholeError(400,'invalid_media');
    const comicId=positiveId(Number(form.get('comicId'))),variant=form.get('variant');
    if(typeof variant!=='string'||!Object.hasOwn(sceneSizes,variant))throw new WholeError(400,'invalid_variant');
    await readWholeSettings(actor,comicId);
    const file=form.get('file');if(!(file instanceof File)||!file.size||file.size>MAX_COVER_BYTES)throw new WholeError(400,'invalid_media');
    try { const [width,height]=sceneSizes[variant as SceneVariant];return {...await storeCover(new Uint8Array(await file.arrayBuffer()),{width,height}),width,height}; }
    catch {throw new WholeError(400,'invalid_media');}
  });
}
