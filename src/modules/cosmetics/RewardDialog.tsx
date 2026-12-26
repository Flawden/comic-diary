"use client";
import type { ReactNode } from 'react';
import { ReviewDialog } from '@/modules/community/ReviewDialog';
export function FrameDialog({ title, children, onClose, busy = false, dirty = false }: { title: string; children: ReactNode; onClose: () => void; busy?: boolean; dirty?: boolean }) {
    return <ReviewDialog title={title} onClose={onClose} busy={busy} dirty={dirty} wide kicker="Косметические награды" className="reward-dialog" closeLabel="Закрыть окно рамки">{children}</ReviewDialog>;
}
