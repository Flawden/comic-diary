"use client";
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { rewardRequest } from './client';
export function SourceAction({ frameId, id, revoked, archived }: {
    frameId: number;
    id: string;
    revoked: boolean;
    archived: boolean;
}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const router = useRouter();
    return <><button disabled={busy || revoked && archived} onClick={async () => { const reason = prompt('Причина ' + (revoked ? 'явного восстановления' : 'отзыва') + ' только этого источника'); if (!reason || busy)
        return; setBusy(true); setError(''); try {
        await rewardRequest('/api/admin/cosmetics/frames', { action: revoked ? 'restore' : 'revoke', id: frameId, sourceId: Number(id), reason });
        router.refresh();
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }}>{revoked ? 'Восстановить источник' : 'Отозвать источник'}</button>{error && <p role="alert">{error}</p>}</>;
}
