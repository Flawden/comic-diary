export type ReaderEvent = {
    eventId: string;
    editionId: string;
    revision?: number;
    type: string;
    pageId?: string;
    offset?: number;
    mode?: string;
    topSeen?: boolean;
    bottomSeen?: boolean;
    visibleMs?: number;
    confirmed?: boolean;
};
export type ReaderOutbox = {
    editionId: string;
    revision: number;
    events: ReaderEvent[];
    inflight?: ReaderEvent;
    blocked?: boolean;
};
export const MAX_READER_QUEUE = 256;
export function readerQueueKey(userId: number, comicId: number) { return `reader-outbox:${userId}:${comicId}`; }
/** Coalesce only events which have never been sent. Preserve inflight bytes for
 * exact idempotent retry after lost ACK; never rebase stale events implicitly. */
export function appendReaderEvent(box: ReaderOutbox, event: ReaderEvent) {
    if (box.blocked || event.editionId !== box.editionId)
        return false;
    const next = event.type === 'CURSOR' ? box.events.filter(e => e.type !== 'CURSOR') : [...box.events];
    if (next.length + Number(!!box.inflight) >= MAX_READER_QUEUE)
        return false;
    next.push(event);
    box.events = next;
    return true;
}
