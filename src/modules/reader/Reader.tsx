'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import './reader.css';
type Page = {
    id: string;
    position: number;
    width: number;
    height: number;
    filename: string;
    status: string;
};
type Progress = {
    completed: number;
    revision: number;
    page_id?: string;
    page_offset: number;
    mode: 'vertical' | 'single';
};
export type ReaderData = {
    title: string; slug:string;canSave:boolean;
    edition: {
        id: string;
        comic_id: number;
        revision: number;
        state: string;
    };
    pages: Page[];
    progress: Progress;
    preview: boolean;
};
import { appendReaderEvent, parseReaderOutbox, readerQueueKey, type ReaderEvent as Event, type ReaderOutbox as Outbox } from './queue';
export function Reader({ comicId, preview, userId }: {
    comicId: number;
    preview?: string;
    userId: number;
}) {
    const [data, setData] = useState<ReaderData>(), [message, setMessage] = useState('Загрузка…'), [page, setPage] = useState(0), [activePage, setActivePage] = useState(0), [mode, setMode] = useState<'vertical' | 'single'>('vertical'), [zoom, setZoom] = useState(100), [immersed, setImmersed] = useState(false);
    const lastCursor = useRef(''), cursorPosition = useRef({ index: 0, offset: 0 });
    const box = useRef<Outbox | undefined>(undefined), dataRef = useRef<ReaderData | undefined>(undefined), busy = useRef(false), observerEpoch = useRef(0), resetPending = useRef(false), restore = useRef(0), visible = useRef(new Map<string, {
        topSeen: boolean;
        bottomSeen: boolean;
        visibleMs: number;
        sent: boolean;
    }>()), pageRef = useRef(0), modeRef = useRef(mode), storageKey = readerQueueKey(userId, comicId);
    useEffect(() => { dataRef.current = data; pageRef.current = page; modeRef.current = mode; }, [data, page, mode]);
    const persist = useCallback(() => { try {
        if (!preview && box.current)
            localStorage.setItem(storageKey, JSON.stringify(box.current));
        return true;
    }
    catch {
        setMessage('Ошибка локального сохранения. Очередь остаётся в памяти; не закрывайте страницу.');
        return false;
    } }, [preview, storageKey]);
    const flush = useCallback(async () => {
        if (preview || !dataRef.current?.canSave || busy.current || !box.current || box.current.blocked)
            return;
        busy.current = true;
        try {
            const b = box.current;
            while (b.inflight || b.events.length) {
                if (!b.inflight) {
                    b.inflight = { ...b.events.shift()!, revision: b.revision };
                    if (!persist())
                        return;
                }
                let response: Response;
                try {
                    response = await fetch('/api/reader/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b.inflight) });
                }
                catch {
                    setMessage('Нет связи. Очередь сохранена и будет повторена.');
                    return;
                }
                if (response.status === 409) {
                    b.blocked = true;
                    persist();
                    setMessage('Конфликт состояния или редакции. Очередь приостановлена; откройте актуальную позицию.');
                    return;
                }
                if (!response.ok) {
                    setMessage(`Не сохранено (${response.status}). Повторите позже.`);
                    return;
                }
                const ack: Progress = await response.json();
                const resetAck = b.inflight?.type === 'RESET';
                b.revision = ack.revision;
                b.inflight = undefined;
                if (resetAck) {
                    resetPending.current = false;
                    visible.current.clear();
                    observerEpoch.current++;
                    lastCursor.current = '';
                    restore.current = 0;
                    setPage(0);
                    setActivePage(0);
                    cursorPosition.current = { index: 0, offset: 0 };
                    window.scrollTo(0, 0);
                }
                const ok = persist();
                if (!ok)
                    return;
                setData(d => d ? { ...d, progress: ack } : d);
                if (!b.events.length)
                    setMessage('Сохранено');
            }
        }
        finally {
            busy.current = false;
        }
    }, [preview, persist]);
    const enqueue = useCallback((input: Omit<Event, 'editionId' | 'eventId'>) => { if (preview || !dataRef.current?.canSave || !box.current || box.current.blocked || resetPending.current)
        return; const b = box.current; if (input.type === 'CURSOR') {
        const signature = JSON.stringify([input.pageId, Math.round((input.offset ?? 0) * 100) / 100, input.mode]);
        if (lastCursor.current === signature)
            return;
        lastCursor.current = signature;
    } if (!appendReaderEvent(b, { ...input, eventId: crypto.randomUUID(), editionId: b.editionId })) {
        lastCursor.current = '';
        setMessage('Очередь заполнена. Чтение доступно, сохранение приостановлено.');
        return;
    } if (persist())
        setMessage('Ожидает сохранения'); }, [preview, persist]);
    const load = useCallback(async () => { const r = await fetch(`/api/reader/edition?comicId=${comicId}${preview ? `&preview=${preview}` : ''}`); if (!r.ok) {
        setMessage(`Чтение недоступно (${r.status})`);
        return;
    } const d: ReaderData = await r.json(); dataRef.current = d; setData(d); const i = Math.max(0, d.pages.findIndex(p => p.id === d.progress.page_id)); setPage(i); setActivePage(i); cursorPosition.current = { index: i, offset: d.progress.page_offset ?? 0 }; setMode(d.progress.mode ?? 'vertical'); restore.current = d.progress.page_offset ?? 0; visible.current.clear(); observerEpoch.current++; if (!preview) {
        try {
            const old = parseReaderOutbox(localStorage.getItem(storageKey));
            if (old && old.editionId !== d.edition.id) {
                box.current = { editionId: d.edition.id, revision: d.progress.revision, events: [], blocked: true };
                setMessage('Есть очередь предыдущей редакции. Она сохранена отдельно и не применяется.');
                return;
            }
            if (old) {
                box.current = old;
                const queuedReset = [...(old.inflight ? [old.inflight] : []), ...old.events].some(e => e.type === 'RESET');
                if (queuedReset && !old.blocked) {
                    resetPending.current = true;
                    setPage(0);
                    setActivePage(0);
                    cursorPosition.current = { index: 0, offset: 0 };
                    restore.current = 0;
                }
                const pendingCursor = [...old.events].reverse().find(e => e.type === 'CURSOR') ?? (old.inflight?.type === 'CURSOR' ? old.inflight : undefined);
                if (pendingCursor && !old.blocked && !queuedReset) {
                    const pendingIndex = d.pages.findIndex(p => p.id === pendingCursor.pageId);
                    if (pendingIndex >= 0) {
                        setPage(pendingIndex);
                        setActivePage(pendingIndex);
                        cursorPosition.current = { index: pendingIndex, offset: pendingCursor.offset ?? 0 };
                        setMode(pendingCursor.mode === 'single' ? 'single' : 'vertical');
                        restore.current = pendingCursor.offset ?? 0;
                        lastCursor.current = JSON.stringify([pendingCursor.pageId, Math.round((pendingCursor.offset ?? 0) * 100) / 100, pendingCursor.mode]);
                    }
                }
                if (!old.inflight && old.revision !== d.progress.revision && old.events.length) {
                    old.blocked = true;
                    persist();
                    setMessage('Состояние изменилось на другом устройстве; очередь приостановлена.');
                    return;
                }
                if (!old.events.length && !old.inflight)
                    old.revision = d.progress.revision;
            }
            else
                box.current = { editionId: d.edition.id, revision: d.progress.revision, events: [] };
            persist();
        }
        catch {
            box.current=undefined;setMessage('Не удалось прочитать очередь. Она не перезаписана.');
            return;
        }
    } setMessage(preview ? 'Черновик: cursor и progress не записываются' : d.canSave?'Готово':'Добавьте историю в библиотеку в карточке произведения, чтобы сохранять прогресс.'); }, [comicId, preview, storageKey, persist]);
    useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
    useEffect(()=>{const exit=()=>{if(!document.fullscreenElement)setImmersed(false);};document.addEventListener('fullscreenchange',exit);return()=>document.removeEventListener('fullscreenchange',exit);},[]);
    useEffect(() => { const t = setInterval(() => void flush(), 1200); const online = () => void flush(); addEventListener('online', online); return () => { clearInterval(t); removeEventListener('online', online); }; }, [flush]);
    useEffect(() => { if (!dataRef.current)
        return; const offset = restore.current; restore.current = 0; requestAnimationFrame(() => { const el = document.querySelector<HTMLElement>('[data-reader-page]'); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + offset * el.offsetHeight - 60); }); }, [data?.edition.id, page, mode, zoom]);
    useEffect(() => { const resize = () => { const position = { ...cursorPosition.current }; requestAnimationFrame(() => { const id = dataRef.current?.pages[position.index]?.id; const el = document.querySelector<HTMLElement>(`[data-reader-page="${id}"]`); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + position.offset * el.offsetHeight - 60); }); }; addEventListener('resize', resize); return () => removeEventListener('resize', resize); }, []);
    useEffect(() => {
        const t = setInterval(() => {
            if (preview || !dataRef.current || document.hidden || resetPending.current)
                return;
            const d = dataRef.current, epoch = observerEpoch.current;
            let cursor: HTMLElement | undefined;
            for (const el of document.querySelectorAll<HTMLElement>('[data-reader-page]')) {
                const r = el.getBoundingClientRect();
                if (r.bottom < 70 || r.top > innerHeight - 60)
                    continue;
                const id = el.dataset.readerPage!, s = visible.current.get(id) ?? { topSeen: false, bottomSeen: false, visibleMs: 0, sent: false };
                s.visibleMs = Math.min(60000, s.visibleMs + 1000);
                if (r.top >= -20 && r.top < innerHeight * .8)
                    s.topSeen = true;
                if (r.bottom <= innerHeight - 50)
                    s.bottomSeen = true;
                visible.current.set(id, s);
                if (!s.sent && s.topSeen && s.bottomSeen && s.visibleMs >= 1000 && d.pages.findIndex(p => p.id === id) === d.progress.completed && epoch === observerEpoch.current) {
                    s.sent = true;
                    enqueue({ type: 'BOUNDARY', pageId: id, ...s });
                }
                if (!cursor || r.top < 80)
                    cursor = el;
            }
            if (cursor) {
                const r = cursor.getBoundingClientRect(), id = cursor.dataset.readerPage!, offset = Math.max(0, Math.min(1, (60 - r.top) / r.height));
                const cursorIndex = d.pages.findIndex(p => p.id === id);
                cursorPosition.current = { index: cursorIndex, offset };
                if (document.activeElement?.getAttribute('aria-label') !== 'Страница')
                    setActivePage(cursorIndex);
                enqueue({ type: 'CURSOR', pageId: id, offset, mode: modeRef.current });
                const index = d.pages.findIndex(p => p.id === id);
                const marker = visible.current.get(id);
                if (modeRef.current === 'vertical' && index >= pageRef.current + 2 && marker?.bottomSeen && marker.visibleMs >= 1000) {
                    restore.current = offset;
                    setPage(index);
                    visible.current = new Map([[id, marker]]);
                }
            }
        }, 1000);
        return () => clearInterval(t);
    }, [preview, enqueue]);
    const navigate = useCallback((n: number) => { const d = dataRef.current; if (!d)
        return; const next = Math.max(0, Math.min(d.pages.length - 1, n)); restore.current = 0; visible.current.clear(); observerEpoch.current++; setPage(next); setActivePage(next); cursorPosition.current = { index: next, offset: 0 }; enqueue({ type: 'CURSOR', pageId: d.pages[next].id, offset: 0, mode: modeRef.current }); }, [enqueue]);
    useEffect(() => { const key = (e: KeyboardEvent) => { if ((e.target as HTMLElement).matches('input,textarea,select'))
        return; if (e.key === 'ArrowRight') {
        e.preventDefault();
        navigate(cursorPosition.current.index + 1);
    } if (e.key === 'ArrowLeft') {
        e.preventDefault();
        navigate(cursorPosition.current.index - 1);
    } if (e.key === 'Escape')
        setImmersed(false); }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [navigate]);
    async function command(type: 'RESET' | 'MARK_ALL') { if (preview || !data?.canSave || !box.current || !confirm(type === 'RESET' ? 'Сбросить прогресс и вернуться к началу?' : 'Отметить всю историю прочитанной?'))
        return; await flush(); if (busy.current || box.current.inflight || box.current.events.length || box.current.blocked) {
        setMessage('Сначала доставьте очередь или разрешите конфликт.');
        return;
    } resetPending.current = true; lastCursor.current = ''; observerEpoch.current++; visible.current.clear(); if (type === 'RESET') {
        restore.current = 0;
        setPage(0);
        setActivePage(0);
        cursorPosition.current = { index: 0, offset: 0 };
        window.scrollTo(0, 0);
    } box.current.events = [{ type, confirmed: true, eventId: crypto.randomUUID(), editionId: data.edition.id }]; persist(); await flush(); resetPending.current = false; visible.current.clear(); observerEpoch.current++; }
    if (!data)
        return <p role="status">{message}</p>;
    return <section className={`reader-integration ${immersed ? 'reader-immersed' : ''}`}><div className="reader-toolbar"><Link href={`/comics/${data.slug}`}>К произведению</Link><strong>{data.title}</strong><button onClick={() => { const position = cursorPosition.current; restore.current = position.offset; setPage(position.index); setMode(mode === 'vertical' ? 'single' : 'vertical'); enqueue({ type: 'CURSOR', pageId: data.pages[cursorPosition.current.index].id, offset: restore.current, mode: mode === 'vertical' ? 'single' : 'vertical' }); }}>Режим: {mode === 'vertical' ? 'лента' : 'страницы'}</button><button onClick={() => setImmersed(true)}>Погружение</button><button onClick={async () => { try {
        if (document.fullscreenElement)
            await document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) {
            setImmersed(true);
            await document.documentElement.requestFullscreen();
        }
        else
            setImmersed(true);
    }
    catch {
        setImmersed(true);
    } }}>Полный экран</button><label>Масштаб<input aria-label="Масштаб" type="range" min="70" max="150" value={zoom} onChange={e => { restore.current = cursorPosition.current.offset; setPage(cursorPosition.current.index); setZoom(Number(e.target.value)); }}/></label><label>Страница<input aria-label="Страница" type="number" min="1" max={data.pages.length} value={activePage + 1} onChange={e => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 1 && n <= data.pages.length)
        navigate(n - 1); }}/></label></div>
 {immersed && <button className="reader-reveal" onClick={() => setImmersed(false)}>Управление</button>}{preview && <p>Черновик · progress и cursor опубликованной редакции не изменяются</p>}
 <div className="reader-images">{data.pages.slice(page, page + (mode === 'vertical' ? 3 : 1)).map((p, i) => <figure key={p.id} data-reader-page={p.id}><Image unoptimized src={`/api/reader/image/${p.id}${preview ? '?preview=1' : ''}`} alt={`Страница ${p.position}`} width={p.width ?? 800} height={p.height ?? 1100} loading={i === 0 ? 'eager' : 'lazy'} style={{ width: `${zoom}%` }}/><figcaption>{p.position} / {data.pages.length}</figcaption></figure>)}</div>
 <div className="reader-navigation"><button disabled={activePage === 0} onClick={() => navigate(cursorPosition.current.index - 1)}>← Назад</button><span>{activePage + 1} / {data.pages.length}</span><button disabled={activePage === data.pages.length - 1} onClick={() => navigate(cursorPosition.current.index + 1)}>Далее →</button></div><div className="reader-save"><p role="status">{message}</p><p data-reader-progress>Прочитано {data.progress.completed} / {data.pages.length}</p>{!preview && <><button onClick={() => void command('MARK_ALL')}>Отметить всё прочитанным</button><button onClick={() => void command('RESET')}>Сбросить прогресс</button><button onClick={() => void flush()}>Повторить сохранение</button><button onClick={() => { if (!confirm('Сохранить конфликтную очередь отдельно и открыть актуальную позицию?'))
        return; try {
        const old = localStorage.getItem(storageKey); if(localStorage.getItem(`${storageKey}:held`)&&!confirm('Заменить ранее отложенную очередь текущей? Ранее отложенные события будут удалены.'))return;
        if (old)
            localStorage.setItem(`${storageKey}:held`, old);
        localStorage.removeItem(storageKey);
    }
    catch {
        setMessage('Не удалось сохранить конфликтную очередь');
        return;
    } box.current = undefined; void load(); }}>Открыть актуальную позицию</button></>}</div></section>;
}
