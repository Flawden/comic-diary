import { redirect } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { ownAppearance } from '@/modules/appearance/service';
import { listFrames } from '@/modules/cosmetics/service';
import { processProgressRewards } from '@/modules/achievements/service';
import { FrameCollection } from '@/modules/cosmetics/FrameCollection';
export const dynamic = 'force-dynamic';
export default async function Page() { const s = await getCurrentSession(); if (!s)
    redirect('/login?next=%2Faccount%2Fframes'); await processProgressRewards(s.user.id); const data = await listFrames({ userId: s.user.id, sessionId: s.sessionId }); return <FrameCollection name={s.user.displayName || 'Читатель'} initial={JSON.parse(JSON.stringify({ ...data, appearance: await ownAppearance(s.user.id) }))}/>; }
