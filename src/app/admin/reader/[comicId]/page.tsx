import { notFound, redirect } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { hasPermission } from '@/modules/auth/permissions';
import { enabled } from '@/modules/reader/service';
import { AdminReader } from '@/modules/reader/AdminReader';
export const dynamic = 'force-dynamic';
export default async function AdminReaderPage({ params }: {
    params: Promise<{
        comicId: string;
    }>;
}) { if (!enabled())
    notFound(); const session = await getCurrentSession(); if (!session)
    redirect('/login'); if (!hasPermission(session.user.role, 'ADMIN_USERS'))
    notFound(); const id = Number((await params).comicId); if (!Number.isSafeInteger(id) || id < 1)
    notFound(); return <AdminReader comicId={id}/>; }
