import { notFound, redirect } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { hasPermission } from '@/modules/auth/permissions';
import { enabled } from '@/modules/reader/service';
import { AdminReader } from '@/modules/reader/AdminReader';
export const dynamic = 'force-dynamic';
export default async function AdminReaderPage({ params,searchParams }: {
    params: Promise<{
        comicId: string;
    }>;
    searchParams:Promise<{chapterId?:string}>;
}) { if (!enabled())
    notFound(); const session = await getCurrentSession(); if (!session)
    redirect('/login'); if (!hasPermission(session.user.role, 'EDIT_SHARED_CATALOG'))
    notFound(); const id = Number((await params).comicId); if (!Number.isSafeInteger(id) || id < 1)
    notFound(); const raw=(await searchParams).chapterId,chapterId=raw===undefined?undefined:Number(raw);if(chapterId!==undefined&&(!Number.isSafeInteger(chapterId)||chapterId<1))notFound();return <AdminReader key={`${id}:${chapterId??'whole'}`} comicId={id} chapterId={chapterId}/>; }
