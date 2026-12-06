export type ReaderEvent = {
    eventId: string;
    editionId: string;
    revision?: number;
    canonicalRevision?: string;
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
    canonicalRevision?: string;
    events: ReaderEvent[];
    inflight?: ReaderEvent;
    blocked?: boolean;
};
export const MAX_READER_QUEUE = 256;
export function parseReaderOutbox(raw:string|null):ReaderOutbox|undefined {
    if(raw===null)return undefined;
    const box:ReaderOutbox=JSON.parse(raw);
    const eventValid=(event:ReaderEvent)=>event&&typeof event.eventId==='string'&&event.eventId.length>0&&event.editionId===box.editionId&&['CURSOR','BOUNDARY','MARK_ALL','RESET'].includes(event.type);
    if(!box||typeof box.editionId!=='string'||!Number.isSafeInteger(box.revision)||box.revision<0||!Array.isArray(box.events)||box.events.length+Number(!!box.inflight)>MAX_READER_QUEUE||!box.events.every(eventValid)||(box.inflight&&(!eventValid(box.inflight)||!Number.isSafeInteger(box.inflight.revision))))throw Error('Invalid reader outbox');
    return box;
}
export function readerQueueKey(userId: number, comicId: number,chapterId?:number) { return `reader-outbox:${userId}:${comicId}${chapterId?`:chapter:${chapterId}`:""}`; }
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
