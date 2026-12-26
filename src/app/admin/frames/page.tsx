import { redirect } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { listFrames } from '@/modules/cosmetics/service';
import { ownAppearance } from '@/modules/appearance/service';
import { FrameManager } from '@/modules/cosmetics/FrameManager';
export const dynamic = 'force-dynamic';
export default async function Page() { const s = await getCurrentSession(); if (!s)
    redirect('/login?next=%2Fadmin%2Fframes'); if (s.user.role !== 'ADMIN')
    return <h1>Доступ запрещён</h1>; const initial = await listFrames({ userId: s.user.id, sessionId: s.sessionId }, true); return <FrameManager appearance={await ownAppearance(s.user.id)} name={s.user.displayName || 'Читатель'} initial={JSON.parse(JSON.stringify(initial))}/>; }
