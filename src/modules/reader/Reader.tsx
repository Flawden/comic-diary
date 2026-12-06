'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PageSurface, type SurfaceHandle, type Fit } from './PageSurface';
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
    const [autoHide,setAutoHide]=useState(false),activity=useRef(0);
    const [settings,setSettings]=useState(false),[thumbs,setThumbs]=useState(false),[theme,setTheme]=useState('brand'),[webtoon,setWebtoon]=useState(false),[rtl,setRtl]=useState(false),[fit,setFit]=useState<Fit>('fit'),[keepZoom,setKeepZoom]=useState(false),[tapZones,setTapZones]=useState(true),[doubleTap,setDoubleTap]=useState(true),[wheelZoom,setWheelZoom]=useState(true),[gap,setGap]=useState(16),[counter,setCounter]=useState(true);
    const surfaces=useRef(new Map<string,SurfaceHandle>()),owner=useRef(false),scaleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
    const resetSilence=useRef(0);
    const lastCursor = useRef(''), cursorPosition = useRef({ index: 0, offset: 0 });
    const box = useRef<Outbox | undefined>(undefined), dataRef = useRef<ReaderData | undefined>(undefined), busy = useRef(false), observerEpoch = useRef(0), resetPending = useRef(false), restore = useRef(0), visible = useRef(new Map<string, {
        topSeen: boolean;
        bottomSeen: boolean;
        visibleMs: number;
        sent: boolean;
    }>()), pageRef = useRef(0), modeRef = useRef(mode), storageKey = readerQueueKey(userId, comicId);
    useEffect(() => { dataRef.current = data; pageRef.current = page; modeRef.current = mode; }, [data, page, mode]);
    const persist = useCallback(() => { try {
        if (!preview && owner.current && box.current)
            localStorage.setItem(storageKey, JSON.stringify(box.current));
        return true;
    }
    catch {
        setMessage('Ошибка локального сохранения. Очередь остаётся в памяти; не закрывайте страницу.');
        return false;
    } }, [preview, storageKey]);
    const flush = useCallback(async () => {
        if (preview || !owner.current || !dataRef.current?.canSave || busy.current || !box.current || box.current.blocked)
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
                if([401,403,404].includes(response.status)){b.blocked=true;persist();setMessage('Доступ изменился. Очередь приостановлена и сохранена.');return;}
                if (!response.ok) {
                    setMessage(`Не сохранено (${response.status}). Повторите позже.`);
                    return;
                }
                const ack: Progress = await response.json();
                const resetAck = b.inflight?.type === 'RESET';
                b.revision = ack.revision;
                b.inflight = undefined;
                if (resetAck) {
                    resetPending.current = false;resetSilence.current=performance.now()+3000;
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
    const enqueue = useCallback((input: Omit<Event, 'editionId' | 'eventId'>) => { if (preview || !owner.current || !dataRef.current?.canSave || !box.current || box.current.blocked || resetPending.current)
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
    } const d: ReaderData = await r.json(); dataRef.current = d; setData(d); const i = Math.max(0, d.pages.findIndex(p => p.id === d.progress.page_id)); setPage(i); setActivePage(i); cursorPosition.current = { index: i, offset: d.progress.page_offset ?? 0 }; setMode(d.progress.mode ?? 'vertical'); restore.current = d.progress.page_offset ?? 0; visible.current.clear(); observerEpoch.current++; if (!preview && owner.current) {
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
                    resetPending.current = true;resetSilence.current=performance.now()+3000;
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
    } setMessage(preview ? 'Черновик: cursor и progress не записываются' : !owner.current?'Чтение в другой вкладке · сохранение доступно в первой':d.canSave?'Готово':'Добавьте историю в библиотеку в карточке произведения, чтобы сохранять прогресс.'); }, [comicId, preview, storageKey, persist]);
    useEffect(() => {
        let cancelled=false,release:()=>void=()=>{};
        const start=()=>{if(!cancelled)void load();};
        if(preview){start();return;}
        if(!navigator.locks){start();return;}
        const acquire=(retry:boolean)=>navigator.locks.request(`reader-writer:${storageKey}`,{ifAvailable:true},async lock=>{
            if(cancelled)return;if(!lock&&retry){setTimeout(()=>{if(!cancelled)void acquire(false);},100);return;}owner.current=!!lock;start();
            if(lock)await new Promise<void>(resolve=>{release=resolve;});
        });void acquire(true);
        return()=>{cancelled=true;owner.current=false;release();clearTimeout(scaleTimer.current);};
    },[load,preview,storageKey]);
    useEffect(()=>{const t=setTimeout(()=>{try{const p=JSON.parse(localStorage.getItem(`reader-preferences:${userId}`)??'null');if(!p)return;if(['brand','night','light'].includes(p.theme))setTheme(p.theme);setWebtoon(p.webtoon===true);setAutoHide(p.autoHide===true);if(p.keepZoom===true&&typeof p.zoom==='number'&&p.zoom>=50&&p.zoom<=500)setZoom(p.zoom);setRtl(p.rtl===true);setKeepZoom(p.keepZoom===true);setTapZones(p.tapZones!==false);setDoubleTap(p.doubleTap!==false);setWheelZoom(p.wheelZoom!==false);setCounter(p.counter!==false);if(['fit','width','height','original'].includes(p.fit))setFit(p.fit);if(Number.isInteger(p.gap)&&p.gap>=0&&p.gap<=40)setGap(p.gap);}catch{}},0);return()=>clearTimeout(t);},[userId]);
    useEffect(()=>{if(!autoHide||settings||immersed)return;activity.current=performance.now();const t=setInterval(()=>{if(performance.now()-activity.current>5000)setImmersed(true);},1000);const active=()=>{activity.current=performance.now();};addEventListener('scroll',active,{passive:true});return()=>{clearInterval(t);removeEventListener('scroll',active);};},[autoHide,settings,immersed]);
    const savePreference=(name:string,value:unknown)=>{try{const key=`reader-preferences:${userId}`,old=JSON.parse(localStorage.getItem(key)??'{}');localStorage.setItem(key,JSON.stringify({...old,[name]:value}));}catch{setMessage('Не удалось сохранить настройки на этом устройстве');}};

    useEffect(()=>{const exit=()=>{if(!document.fullscreenElement)setImmersed(false);};document.addEventListener('fullscreenchange',exit);return()=>document.removeEventListener('fullscreenchange',exit);},[]);
    useEffect(() => { const t = setInterval(() => void flush(), 1200); const online = () => void flush(); addEventListener('online', online); return () => { clearInterval(t); removeEventListener('online', online); }; }, [flush]);
    useEffect(() => { if (!dataRef.current)
        return; const offset = restore.current; restore.current = 0; requestAnimationFrame(() => { if(mode==='single'){window.scrollTo(0,0);return;}const el = document.querySelector<HTMLElement>('[data-reader-page]'); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + offset * el.offsetHeight - 60); }); }, [data?.edition.id, page, mode]);
    useEffect(() => { const resize = () => { if(modeRef.current==='single'){window.scrollTo(0,0);return;}const position = { ...cursorPosition.current }; requestAnimationFrame(() => { const id = dataRef.current?.pages[position.index]?.id; const el = document.querySelector<HTMLElement>(`[data-reader-page="${id}"]`); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + position.offset * el.offsetHeight - 60); }); }; addEventListener('resize', resize); return () => removeEventListener('resize', resize); }, []);
    useEffect(() => {
        const t = setInterval(() => {
            if (preview || !owner.current || !dataRef.current || document.hidden || resetPending.current || performance.now()<resetSilence.current)
                return;
            const d = dataRef.current, epoch = observerEpoch.current;
            let cursor: HTMLElement | undefined;
            for (const el of document.querySelectorAll<HTMLElement>('[data-reader-page]')) {
                const image=el.querySelector<HTMLCanvasElement>('canvas');if(!image?.dataset.ready)continue;const r = image.getBoundingClientRect();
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
                const r = cursor.querySelector('canvas')!.getBoundingClientRect(), id = cursor.dataset.readerPage!, offset = Math.max(0, Math.min(1, (60 - r.top) / r.height));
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
        return; const next = Math.max(0, Math.min(d.pages.length - 1, n)); if(!keepZoom)setZoom(100); restore.current = 0; visible.current.clear(); observerEpoch.current++; setPage(next); setActivePage(next); cursorPosition.current = { index: next, offset: 0 }; enqueue({ type: 'CURSOR', pageId: d.pages[next].id, offset: 0, mode: modeRef.current }); }, [enqueue,keepZoom]);
    const changeScale=useCallback((scale:number)=>{const d=dataRef.current,p=d?.pages[cursorPosition.current.index];if(p)surfaces.current.get(p.id)?.zoom(scale);},[]);
    const toggleFull=useCallback(async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else{setImmersed(true);await document.documentElement.requestFullscreen?.();}}catch{setImmersed(true);}},[]);
    useEffect(() => { const key = (e: KeyboardEvent) => { activity.current=performance.now();if(e.ctrlKey||e.metaKey||e.altKey||e.target instanceof HTMLElement&&e.target.isContentEditable)return; if ((e.target as HTMLElement).matches('input,textarea,select'))
        return; const step=rtl?-1:1;
        if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();navigate(cursorPosition.current.index+(e.key==='ArrowRight'?step:-step));}
        if(e.key===' '){e.preventDefault();if(modeRef.current==='single')navigate(cursorPosition.current.index+(e.shiftKey?-1:1));else window.scrollBy({top:innerHeight*.8*(e.shiftKey?-1:1),behavior:'smooth'});}
        if(e.key==='+'||e.key==='='){e.preventDefault();changeScale(zoom/100*1.2);}if(e.key==='-'){e.preventDefault();changeScale(zoom/100/1.2);}if(e.key==='0')changeScale(1);
        if(e.key.toLowerCase()==='i')setImmersed(v=>!v);if(e.key.toLowerCase()==='f'){e.preventDefault();void toggleFull();}
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){if(modeRef.current==='single'&&zoom>100){e.preventDefault();const p=dataRef.current?.pages[cursorPosition.current.index];if(p)surfaces.current.get(p.id)?.pan(0,e.key==='ArrowUp'?60:-60);}}
        if(e.key==='Escape'){setSettings(false);setThumbs(false);setImmersed(false);}
    };addEventListener('keydown',key);return()=>removeEventListener('keydown',key);},[navigate,rtl,zoom,changeScale,toggleFull]);
    async function command(type: 'RESET' | 'MARK_ALL') { if (preview || !data?.canSave || !box.current || !confirm(type === 'RESET' ? 'Сбросить прогресс и вернуться к началу?' : 'Отметить всю историю прочитанной?'))
        return; await flush(); if (busy.current || box.current.inflight || box.current.events.length || box.current.blocked) {
        setMessage('Сначала доставьте очередь или разрешите конфликт.');
        return;
    } resetPending.current = true;resetSilence.current=performance.now()+3000; lastCursor.current = ''; observerEpoch.current++; visible.current.clear(); if (type === 'RESET') {
        restore.current = 0;
        setPage(0);
        setActivePage(0);
        cursorPosition.current = { index: 0, offset: 0 };
        window.scrollTo(0, 0);
    } box.current.events = [{ type, confirmed: true, eventId: crypto.randomUUID(), editionId: data.edition.id }]; persist(); await flush(); resetPending.current = false; visible.current.clear(); observerEpoch.current++; }
    const switchMode=(next:'single'|'vertical',web=false)=>{restore.current=cursorPosition.current.offset;setPage(cursorPosition.current.index);setMode(next);setWebtoon(web);savePreference('webtoon',web);enqueue({type:'CURSOR',pageId:dataRef.current!.pages[cursorPosition.current.index].id,offset:restore.current,mode:next});};
    const setFitting=(value:Fit)=>{setFit(value);setZoom(100);savePreference('fit',value);surfaces.current.forEach(s=>s.fit(value));};
    const resolveConflict=()=>{if(!confirm('Сохранить конфликтную очередь отдельно и открыть актуальную позицию?'))return;try{const old=localStorage.getItem(storageKey);if(localStorage.getItem(`${storageKey}:held`)&&!confirm('Заменить ранее отложенную очередь?'))return;if(old)localStorage.setItem(`${storageKey}:held`,old);localStorage.removeItem(storageKey);}catch{setMessage('Не удалось сохранить конфликтную очередь');return;}box.current=undefined;void load();};
    if(!data)return <p role="status">{message}</p>;
    const problem=/ошиб|не сохран|нет связи|конфликт|приостанов|не удалось/i.test(message);
    const thumbStart=Math.max(0,Math.min(data.pages.length-9,activePage-4));
    return <section onPointerMove={()=>{activity.current=performance.now();}} onPointerDown={()=>{activity.current=performance.now();}} aria-label="Читалка" className={`reader-integration reader-theme-${theme} ${immersed?'reader-immersed':''} ${settings?'reader-settings-open':''} ${webtoon?'reader-webtoon':''}`}>
      <div className="reader-toolbar"><Link href={`/comics/${data.slug}`} className="reader-back">← <span>К произведению</span></Link><span className="reader-divider"/><strong>{data.title}</strong><div className="reader-toolbar-actions"><button aria-label="Погружение" title="Погружение · I" onClick={()=>setImmersed(true)}>◫</button><button aria-label="Полный экран" title="Полный экран · F" onClick={()=>void toggleFull()}>⛶</button><button aria-label="Настройки" aria-expanded={settings} className={settings?'is-active':''} onClick={()=>setSettings(v=>!v)}>⚙ <span>Настройки</span></button></div></div>
      {preview&&<p className="reader-preview">Предпросмотр черновика · прогресс не записывается</p>}
      <div className="reader-layout"><div className="reader-stage">
       <div className="reader-floating" aria-label="Инструменты чтения"><button aria-label="Увеличить" onClick={()=>changeScale(zoom/100*1.25)}>＋</button><button aria-label="Уменьшить" onClick={()=>changeScale(zoom/100/1.25)}>−</button><button aria-label="Вписать страницу" onClick={()=>setFitting('fit')}>⛶</button><button aria-label="Режим чтения" onClick={()=>switchMode(mode==='single'?'vertical':'single')}>▤</button></div>
       <div className="reader-images" style={{'--reader-gap':`${webtoon?0:gap}px`} as React.CSSProperties}>{data.pages.slice(page,page+(mode==='vertical'?3:1)).map(p=><figure key={`${p.id}:${mode}`} data-reader-page={p.id}>
        <PageSurface ref={s=>{if(s)surfaces.current.set(p.id,s);else surfaces.current.delete(p.id);}} src={`/api/reader/image/${p.id}${preview?'?preview=1':''}`} width={p.width} height={p.height} label={`Страница ${p.position}`} single={mode==='single'} initialScale={keepZoom?zoom/100:1} getInitialOffset={()=>mode==='single'?cursorPosition.current.offset:0} fit={mode==='vertical'?'width':fit} tapZones={tapZones} doubleTap={doubleTap} wheelZoom={wheelZoom}
         onTurn={delta=>navigate(cursorPosition.current.index+delta*(rtl?-1:1))} onReveal={()=>setImmersed(v=>!v)} onScale={scale=>{clearTimeout(scaleTimer.current);scaleTimer.current=setTimeout(()=>{setZoom(Math.round(scale*100));if(keepZoom)savePreference('zoom',Math.round(scale*100));},160);}} />
        <figcaption>{p.position} / {data.pages.length}</figcaption></figure>)}</div>
      </div>
      {settings&&<aside className="reader-settings" aria-label="Настройки чтения"><div className="reader-panel-heading"><h2>Настройки чтения</h2><button aria-label="Закрыть настройки" onClick={()=>setSettings(false)}>×</button></div>
       <fieldset><legend>Режим чтения</legend><div className="reader-segments">{[['single','Страницы'],['vertical','Прокрутка'],['webtoon','Вебтун']].map(([value,label])=><button key={value} aria-pressed={value==='webtoon'?webtoon:!webtoon&&mode===value} onClick={()=>switchMode(value==='single'?'single':'vertical',value==='webtoon')}>{label}</button>)}</div><p>{mode==='single'?'Одна страница. Колесо приближает к курсору.':'Обычная прокрутка. Ctrl + колесо приближает.'}</p></fieldset>
       <fieldset><legend>Масштаб <output>{zoom}%</output></legend><input aria-label="Масштаб" type="range" min="50" max="500" step="5" value={zoom} onChange={e=>changeScale(Number(e.target.value)/100)}/><small>Относительно выбранной подгонки</small><div className="reader-fit">{[['width','По ширине'],['fit','Вписать'],['height','По высоте'],['original','1:1 Оригинал']].map(([v,label])=><button key={v} onClick={()=>setFitting(v as Fit)} aria-pressed={fit===v}>{label}</button>)}</div><label><input type="checkbox" checked={keepZoom} onChange={e=>{setKeepZoom(e.target.checked);savePreference('keepZoom',e.target.checked);}}/>Сохранять масштаб при перелистывании</label></fieldset>
       <fieldset><legend>Фон чтения</legend><div className="reader-themes">{[['brand','Лесная'],['light','Светлая'],['night','Ночная']].map(([value,label])=><button className={`reader-swatch-${value}`} key={value} aria-pressed={theme===value} onClick={()=>{setTheme(value);savePreference('theme',value);}}>{label}</button>)}</div></fieldset>
       <fieldset><legend>Экран</legend><label><input type="checkbox" checked={autoHide} onChange={e=>{setAutoHide(e.target.checked);savePreference('autoHide',e.target.checked);}}/>Автоматическое погружение после 5 секунд покоя</label><button onClick={()=>void toggleFull()}>Полный экран / выход</button><button onClick={()=>{setSettings(false);setImmersed(true);}}>Погружение</button></fieldset><fieldset><legend>Управление</legend><label><input type="checkbox" checked={rtl} onChange={e=>{setRtl(e.target.checked);savePreference('rtl',e.target.checked);}}/>Читать справа налево</label><label><input type="checkbox" checked={tapZones} onChange={e=>{setTapZones(e.target.checked);savePreference('tapZones',e.target.checked);}}/>Зоны касания по краям</label><label><input type="checkbox" checked={doubleTap} onChange={e=>{setDoubleTap(e.target.checked);savePreference('doubleTap',e.target.checked);}}/>Двойное касание для приближения</label><label><input type="checkbox" checked={wheelZoom} onChange={e=>{setWheelZoom(e.target.checked);savePreference('wheelZoom',e.target.checked);}}/>Колесо приближает в режиме страниц</label><label><input type="checkbox" checked={counter} onChange={e=>{setCounter(e.target.checked);savePreference('counter',e.target.checked);}}/>Счётчик в погружении</label><label>Промежуток страниц<input aria-label="Промежуток страниц" type="range" min="0" max="40" value={gap} onChange={e=>{setGap(Number(e.target.value));savePreference('gap',Number(e.target.value));}}/></label><details><summary>Горячие клавиши</summary><p>← → страницы · ↑ ↓ перемещение · Пробел вперёд · Shift + пробел назад · + − масштаб · 0 сброс · I погружение · F полный экран · Esc выход</p></details></fieldset>
       <fieldset className="reader-save"><legend>Ваше чтение</legend><p data-reader-progress>Прочитано {data.progress.completed} / {data.pages.length}</p><p role="status">{message}</p>{!preview&&<><button onClick={()=>void command('MARK_ALL')}>Отметить всё прочитанным</button><button onClick={()=>void command('RESET')}>Сбросить прогресс</button>{problem&&<><button onClick={()=>void flush()}>Повторить сохранение</button><button onClick={resolveConflict}>Открыть актуальную позицию</button></>}</>}</fieldset>
      </aside>}</div>
      <div className="reader-bottom"><div className="reader-navigation" style={{direction:rtl?'rtl':'ltr'}}><button aria-label="Предыдущая страница" disabled={activePage===0} onClick={()=>navigate(cursorPosition.current.index-1)}>‹</button><label><input aria-label="Страница" type="number" min="1" max={data.pages.length} value={activePage+1} onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=data.pages.length)navigate(n-1);}}/><span> / {data.pages.length}</span></label><button aria-label="Следующая страница" disabled={activePage===data.pages.length-1} onClick={()=>navigate(cursorPosition.current.index+1)}>›</button><button aria-expanded={thumbs} aria-label="Миниатюры страниц" onClick={()=>setThumbs(v=>!v)}>▦</button></div><input className="reader-position" aria-label="Перейти к странице" type="range" min="1" max={data.pages.length} value={activePage+1} onChange={e=>navigate(Number(e.target.value)-1)}/>
      {thumbs&&<div className="reader-thumbnails" style={{direction:rtl?'rtl':'ltr'}}>{data.pages.slice(thumbStart,thumbStart+9).map(p=><button key={p.id} aria-current={p.position===activePage+1?'page':undefined} aria-label={`Перейти на страницу ${p.position}`} onClick={()=>navigate(p.position-1)}><PageSurface passive src={`/api/reader/image/${p.id}?thumbnail=1${preview?'&preview=1':''}`} width={p.width} height={p.height} label={`Миниатюра ${p.position}`} single initialScale={1} fit="fit" tapZones={false} doubleTap={false} wheelZoom={false} onTurn={()=>{}} onReveal={()=>navigate(p.position-1)} onScale={()=>{}}/><span>{p.position}</span></button>)}</div>}
      <div className="reader-sync" role="status"><span className={problem?'is-warning':''}>● {message==='Сохранено'?'Позиция синхронизирована':message}</span><span>Прочитано {data.progress.completed} из {data.pages.length}</span></div></div>
      {immersed&&<><button className="reader-reveal" onClick={()=>setImmersed(false)} aria-label="Показать управление">◫</button>{counter&&<span className="reader-page-pill">{activePage+1} / {data.pages.length}</span>}</>}
    </section>;
}
