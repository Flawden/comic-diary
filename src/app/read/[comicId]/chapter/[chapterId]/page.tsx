import {notFound,redirect} from 'next/navigation';
import {getCurrentSession} from '@/modules/auth/request-identity';
import {enabled} from '@/modules/reader/config';
import {Reader} from '@/modules/reader/Reader';
export const dynamic='force-dynamic';
export default async function ChapterReader({params,searchParams}:{params:Promise<{comicId:string;chapterId:string}>;searchParams:Promise<{preview?:string}>}){
 if(!enabled())notFound();const p=await params,comicId=Number(p.comicId),chapterId=Number(p.chapterId);
 if(!Number.isSafeInteger(comicId)||comicId<1||!Number.isSafeInteger(chapterId)||chapterId<1)notFound();
 const session=await getCurrentSession();if(!session)redirect(`/login?next=${encodeURIComponent(`/read/${comicId}/chapter/${chapterId}`)}`);
 return <Reader key={`${comicId}:${chapterId}`} comicId={comicId} chapterId={chapterId} userId={session.user.id} preview={(await searchParams).preview}/>;
}
