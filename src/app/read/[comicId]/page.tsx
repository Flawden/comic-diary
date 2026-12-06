import { notFound, redirect } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { enabled } from '@/modules/reader/service';
import { Reader } from '@/modules/reader/Reader';
export const dynamic = 'force-dynamic';
export default async function ReaderPage({ params, searchParams }: {
    params: Promise<{
        comicId: string;
    }>;
    searchParams: Promise<{
        preview?: string;
    }>;
}) { if (!enabled())
    notFound(); const { comicId } = await params; const id = Number(comicId); if (!Number.isSafeInteger(id) || id < 1)
    notFound(); const session = await getCurrentSession(); if (!session)
    redirect(`/login?next=${encodeURIComponent(`/read/${id}`)}`); const { preview } = await searchParams; return <Reader comicId={id} preview={preview} userId={session.user.id}/>; }
