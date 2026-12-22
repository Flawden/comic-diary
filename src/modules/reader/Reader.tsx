'use client';
import { TeaCup } from "@/shared/components/TeaCup";
import { DesignSwitch, useDesign } from "@/shared/theme/design-client";
import {persistTheme, useTheme} from "@/shared/theme/client";
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PageSurface, type SurfaceHandle, type Fit } from './PageSurface';
import './reader.css';
import './reader-design.css';
import './reader-refinement.css';
import dynamic from 'next/dynamic';
import {DragonMark} from '@/shared/components/DesignIcon';
import {ReaderCompanion} from './ReaderCompanion';
const ReaderDiscussion=dynamic(()=>import('@/modules/community/Comments').then(m=>m.Comments),{ssr:false,loading:()=> <p>Загружаем обсуждение…</p>});
import {readerImageScope,clearReaderImages} from './image-cache';
import {ReaderInspector} from './ReaderInspector';
import {ThumbGrid} from './ThumbGrid';
import {ReaderIcon} from './ReaderIcon';
import {readerLease,readerId} from './lease';
import {ChapterRating} from '@/modules/library/components/ChapterRating';
import {WorkPreferences} from '@/modules/library/components/WorkControls';
import {ReviewDialog} from '@/modules/community/ReviewDialog';
type Page = {
    id: string;
    position: number;
    width: number;
    height: number;
    filename: string;
    status: string;
};
type Progress = {
    canonicalRevision?:string;alreadyRead?:boolean;legacyPages?:number;
    has_cursor?:boolean;completed: number;
    revision: number;
    page_id?: string;
    page_offset: number;
    mode: 'vertical' | 'single';
};
type ChapterLink={id:number;title:string;href:string;external:boolean;read?:boolean;coverUrl?:string|null;volumeTitle?:string|null};
export type ReaderData = {
    annotationsEnabled?:boolean;ratingPromptEnabled?:boolean;chapterRating?:number|null;chapterLabel?:{id:number;title:string|null;displayCode:string}|null;resumeNotice?:string|null;title: string; slug:string;canSave:boolean;canonicalRevision:string;alreadyRead:boolean;legacyPages:number;chapterId:number|null;chapterTitle:string|null;volumeTitle:string|null;tocHref:string;navigation:{previous:ChapterLink|null;next:ChapterLink|null;chapters?:ChapterLink[]};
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
export function Reader({ comicId, chapterId, preview, userId }: {
    comicId: number;
    chapterId?:number;
    preview?: string;
    userId: number;
}) {
    const [data, setData] = useState<ReaderData>(), [message, setMessage] = useState('Загрузка…'), [page, setPage] = useState(0), [activePage, setActivePage] = useState(0), [mode, setMode] = useState<'vertical' | 'single'>('single'), [zoom, setZoom] = useState(100), [immersed, setImmersed] = useState(false);
    const [verticalCenter,setVerticalCenter]=useState(0),[grid,setGrid]=useState(false),[completion,setCompletion]=useState(false);
    const [commandPending,setCommandPending]=useState(false),commandLock=useRef(false);
    const [ratingPrompt,setRatingPrompt]=useState(false),[help,setHelp]=useState(false);const completionAnnounced=useRef(new Set<string>());
    const [autoHide,setAutoHide]=useState(false),activity=useRef(0);
    const theme=useTheme();
    const classic = useDesign() === "classic";
    const [panelTab,setPanelTab]=useState('settings'),[readerWidth,setReaderWidth]=useState('standard'),[brightness,setBrightness]=useState(100),[contrast,setContrast]=useState(100),[hand,setHand]=useState('right'),[safeArea,setSafeArea]=useState(true),[reducedEffects,setReducedEffects]=useState(false),[autoScrolling,setAutoScrolling]=useState(false),[scrollSpeed,setScrollSpeed]=useState(35);
    const openPanel=(tab='settings')=>{setPanelTab(tab);setAutoScrolling(false);setImmersed(false);setSettings(true);};
    useEffect(()=>{if(!autoScrolling||mode!=='vertical')return;let frame=0,last=0;const tick=(now:number)=>{if(document.hidden){last=0;frame=requestAnimationFrame(tick);return;}if(last)window.scrollBy(0,scrollSpeed*Math.min(64,now-last)/1000);last=now;if(scrollY+innerHeight>=document.documentElement.scrollHeight-2){setAutoScrolling(false);return;}frame=requestAnimationFrame(tick);};const stop=()=>setAutoScrolling(false);frame=requestAnimationFrame(tick);for(const type of ['wheel','touchstart','pointerdown','keydown'])window.addEventListener(type,stop,{passive:true});return()=>{cancelAnimationFrame(frame);for(const type of ['wheel','touchstart','pointerdown','keydown'])window.removeEventListener(type,stop);};},[autoScrolling,scrollSpeed,mode]);
    const [settings,setSettings]=useState(false),[thumbs,setThumbs]=useState(false),[webtoon,setWebtoon]=useState(false),[rtl,setRtl]=useState(false),[fit,setFit]=useState<Fit>('fit'),[keepZoom,setKeepZoom]=useState(false),[tapZones,setTapZones]=useState(true),[doubleTap,setDoubleTap]=useState(true),[wheelZoom,setWheelZoom]=useState(true),[gap,setGap]=useState(16),[counter,setCounter]=useState(true);
    const surfaces=useRef(new Map<string,SurfaceHandle>()),owner=useRef(false),scaleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
    const lease=useRef<Awaited<ReturnType<typeof readerLease>>|undefined>(undefined);
    const loadEpoch=useRef(0);
    const viewTouched=useRef(false);
    const resetSilence=useRef(0);
    const lastCursor = useRef(''), cursorPosition = useRef({ index: 0, offset: 0 });
    const box = useRef<Outbox | undefined>(undefined), dataRef = useRef<ReaderData | undefined>(undefined), busy = useRef(false), observerEpoch = useRef(0), resetPending = useRef(false), restore = useRef(0), visible = useRef(new Map<string, {
        observedAt?:number;topSeen: boolean;
        bottomSeen: boolean;
        visibleMs: number;
        sent: boolean;
    }>()), pageRef = useRef(0), modeRef = useRef(mode), storageKey = readerQueueKey(userId,comicId,chapterId);
    useEffect(() => { dataRef.current = data; pageRef.current = page; modeRef.current = mode; }, [data, page, mode]);
    const persist = useCallback(async () => { try {
        if (!preview && owner.current && box.current){
            const encoded=JSON.stringify(box.current);if(!lease.current)throw Error('storage');await lease.current.save(encoded);
            try{localStorage.setItem(storageKey,encoded);}catch{/* IndexedDB is authoritative; mirror is optional. */}}
        return true;
    }
    catch {
        if(box.current){box.current.blocked=true;try{if(!localStorage.getItem(`${storageKey}:held`))localStorage.setItem(`${storageKey}:held`,JSON.stringify(box.current));}catch{}}
        setMessage('Ошибка локального сохранения или потеря аренды. Очередь приостановлена; не закрывайте страницу до проверки.');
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
                    b.inflight = { ...b.events.shift()!, revision:b.revision,canonicalRevision:b.canonicalRevision };
                    if (!await persist())
                        return;
                }
                let response: Response;const requestController=new AbortController(),requestTimeout=setTimeout(()=>requestController.abort(),10000);
                try {
                    response = await fetch('/api/reader/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b.inflight),signal:requestController.signal });
                }
                catch {
                    setMessage('Нет связи. Очередь сохранена и будет повторена.');
                    return;
                }finally{clearTimeout(requestTimeout);}
                if (response.status === 409) {
                    b.blocked = true;
                    await persist();
                    setMessage('Конфликт состояния или редакции. Очередь приостановлена; откройте актуальную позицию.');
                    return;
                }
                if([401,403,404].includes(response.status)){b.blocked=true;await persist();setMessage('Доступ изменился. Очередь приостановлена и сохранена.');return;}
                if (!response.ok) {
                    setMessage(`Не сохранено (${response.status}). Повторите позже.`);
                    return;
                }
                const ack: Progress = await response.json();
                const resetAck = b.inflight?.type === 'RESET';
                const finishedEvent=b.inflight?.type==='BOUNDARY'||b.inflight?.type==='MARK_ALL';
                if(finishedEvent&&ack.alreadyRead&&!dataRef.current?.alreadyRead&&!completionAnnounced.current.has(b.editionId)){
                  completionAnnounced.current.add(b.editionId);setCompletion(true);setImmersed(false);setSettings(false);setGrid(false);
                  if(dataRef.current?.chapterId&&dataRef.current.ratingPromptEnabled!==false)setRatingPrompt(true);
                }
                b.revision=ack.revision;b.canonicalRevision=ack.canonicalRevision??b.canonicalRevision;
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
                const ok = await persist();
                if (!ok)
                    return;
                setData(d => d ? {...d,progress:ack,alreadyRead:ack.alreadyRead??d.alreadyRead,canonicalRevision:ack.canonicalRevision??d.canonicalRevision} : d);
                if (!b.events.length)
                    setMessage('Сохранено');
            }
        }
        finally {
            busy.current = false;
        }
    }, [preview, persist]);
    const enqueue = useCallback(async (input: Omit<Event, 'editionId' | 'eventId'>) => { if (preview || !owner.current || !dataRef.current?.canSave || !box.current || box.current.blocked || resetPending.current)
        return; const b = box.current; if (input.type === 'CURSOR') {
        const signature = JSON.stringify([input.pageId, Math.round((input.offset ?? 0) * 100) / 100, input.mode]);
        if (lastCursor.current === signature)
            return;
        lastCursor.current = signature;
    } if (!appendReaderEvent(b, { ...input, eventId: readerId(), editionId: b.editionId })) {
        lastCursor.current = '';
        setMessage('Очередь заполнена. Чтение доступно, сохранение приостановлено.');
        return;
    } if (await persist())
        setMessage('Ожидает сохранения'); }, [preview, persist]);
    const load = useCallback(async (preserveView=false) => { const requestEpoch=++loadEpoch.current;const r = await fetch(`/api/reader/edition?comicId=${comicId}${chapterId?`&chapterId=${chapterId}`:""}${preview ? `&preview=${preview}` : ''}`);if(requestEpoch!==loadEpoch.current)return; if (!r.ok) {
        clearReaderImages();setData(undefined);setMessage(`Чтение недоступно (${r.status})`);
        return;
    } const d: ReaderData = await r.json();let preferredMode:'single'|'vertical'|undefined;try{const saved=JSON.parse(localStorage.getItem(`reader-preferences:${userId}`)??'null');if(saved?.mode==='single'||saved?.mode==='vertical')preferredMode=saved.mode;}catch{/* Saved cursor remains the fallback if preferences are unavailable. */}if(requestEpoch!==loadEpoch.current)return; const keepView=preserveView&&dataRef.current?.edition.id===d.edition.id;readerImageScope(`${userId}`);dataRef.current = d; setData(d); if(!keepView){const i = Math.max(0, d.pages.findIndex(p => p.id === d.progress.page_id)); setPage(i); setVerticalCenter(i); setActivePage(i); cursorPosition.current = { index: i, offset: d.progress.page_offset ?? 0 }; setMode(preferredMode ?? (d.progress.has_cursor?d.progress.mode:'single') ?? 'single'); restore.current = d.progress.page_offset ?? 0; visible.current.clear(); observerEpoch.current++;} if (!preview && owner.current) {
        try {
            const stored=await lease.current!.read();if(requestEpoch!==loadEpoch.current)return;const old = parseReaderOutbox(stored??(()=>{try{return localStorage.getItem(storageKey);}catch{return null;}})());
            if (old && old.editionId !== d.edition.id) {
                box.current = { editionId: d.edition.id, revision:d.progress.revision,canonicalRevision:d.canonicalRevision, events: [], blocked: true };
                setMessage('Есть очередь предыдущей редакции. Она сохранена отдельно и не применяется.');
                return;
            }
            if (old) {
                box.current=old;
                if(!old.inflight&&old.events.length&&old.canonicalRevision!==d.canonicalRevision){old.blocked=true;await persist();setMessage('Канонический прогресс изменён. Старая очередь сохранена отдельно.');return;}
                if(!old.inflight&&!old.events.length)old.canonicalRevision=d.canonicalRevision;
                if(old.blocked){setMessage('Очередь приостановлена после конфликта или изменения доступа. Откройте актуальную позицию.');return;}
                const queuedReset = [...(old.inflight ? [old.inflight] : []), ...old.events].some(e => e.type === 'RESET');
                if (queuedReset && !old.blocked) {
                    resetPending.current = true;resetSilence.current=performance.now()+3000;
                    setPage(0);
                    setActivePage(0);
                    cursorPosition.current = { index: 0, offset: 0 };
                    restore.current = 0;
                }
                const pendingCursor = [...old.events].reverse().find(e => e.type === 'CURSOR') ?? (old.inflight?.type === 'CURSOR' ? old.inflight : undefined);
                if (pendingCursor && !keepView && !old.blocked && !queuedReset) {
                    const pendingIndex = d.pages.findIndex(p => p.id === pendingCursor.pageId);
                    if (pendingIndex >= 0) {
                        setPage(pendingIndex);
                        setActivePage(pendingIndex);
                        cursorPosition.current = { index: pendingIndex, offset: pendingCursor.offset ?? 0 };
                        setMode(preferredMode ?? (pendingCursor.mode === 'single' ? 'single' : 'vertical'));
                        restore.current = pendingCursor.offset ?? 0;
                        lastCursor.current = JSON.stringify([pendingCursor.pageId, Math.round((pendingCursor.offset ?? 0) * 100) / 100, pendingCursor.mode]);
                    }
                }
                if (!old.inflight && old.revision !== d.progress.revision && old.events.length) {
                    old.blocked = true;
                    await persist();
                    setMessage('Состояние изменилось на другом устройстве; очередь приостановлена.');
                    return;
                }
                if (!old.events.length && !old.inflight)
                    old.revision = d.progress.revision;
            }
            else
                box.current = { editionId: d.edition.id, revision:d.progress.revision,canonicalRevision:d.canonicalRevision, events: [] };
            await persist();
        }
        catch {
            box.current=undefined;setMessage('Не удалось прочитать очередь. Она не перезаписана.');
            return;
        }
    } setMessage(preview ? 'Черновик: cursor и progress не записываются' : !owner.current?'Чтение в другой вкладке · сохранение доступно в первой':d.canSave?((()=>{try{return !!localStorage.getItem(`${storageKey}:held`);}catch{return false;}})()?'Есть отложенная очередь. Требуется проверка конфликта.':'Готово'):'Добавьте историю в библиотеку в карточке произведения, чтобы сохранять прогресс.'); }, [comicId,chapterId,preview,storageKey,persist,userId]);
    useEffect(()=>{
      let cancelled=false,t:ReturnType<typeof setInterval>|undefined,claiming=false,held=false;const hide=()=>{owner.current=false;void lease.current?.release().catch(()=>{});};
      if(preview){const first=setTimeout(()=>void load(),0);return()=>{loadEpoch.current++;clearTimeout(first);};}
      void readerLease(storageKey).then(async l=>{
        if(cancelled){await l.close();return;}lease.current=l;addEventListener('pagehide',hide);
        const claim=async()=>{if(cancelled||claiming)return;claiming=true;try{const has=await l.claim();owner.current=has;
          if(has&&!held){held=true;await load(viewTouched.current);}else if(!has&&!dataRef.current){setMessage('Другая вкладка сохраняет чтение. Эта вкладка автоматически продолжит после её закрытия.');await load();}
          if(!has&&held){held=false;setMessage('Запись передана другой вкладке. Очередь приостановлена.');}
        }catch{owner.current=false;setMessage('Не удалось открыть защищённую очередь браузера. Проверьте доступность IndexedDB.');}finally{claiming=false;}};
        await claim();if(!cancelled)t=setInterval(()=>void claim(),2000);
      }).catch(()=>setMessage('Не удалось открыть IndexedDB: изменения не сохранены.'));
      return()=>{cancelled=true;loadEpoch.current++;removeEventListener('pagehide',hide);owner.current=false;clearInterval(t);clearTimeout(scaleTimer.current);const l=lease.current;lease.current=undefined;if(l)void l.close();};
    },[load,preview,storageKey]);
    useEffect(()=>{if(preview)return;let disposed=false;const check=async()=>{if(document.hidden)return;try{const r=await fetch(`/api/reader/edition?comicId=${comicId}${chapterId?`&chapterId=${chapterId}`:""}`,{cache:'no-store'});if(!r.ok){if([401,403,404].includes(r.status)&&!disposed){clearReaderImages();setData(undefined);setMessage('Произведение больше недоступно.');}}else{const d=await r.json();if(dataRef.current&&d.edition.id!==dataRef.current.edition.id&&!disposed){clearReaderImages();setData(undefined);setMessage('Опубликована новая редакция. Откройте произведение заново; старая очередь сохранена.');}}}catch{}};const t=setInterval(()=>void check(),30000);addEventListener('focus',check);return()=>{disposed=true;clearInterval(t);removeEventListener('focus',check);};},[comicId,chapterId,preview]);
    useEffect(()=>{const t=setTimeout(()=>{try{const p=JSON.parse(localStorage.getItem(`reader-preferences:${userId}`)??'null');if(!p)return;if(['narrow','standard','wide','full'].includes(p.readerWidth))setReaderWidth(p.readerWidth);if(['left','right'].includes(p.hand))setHand(p.hand);if(typeof p.safeArea==='boolean')setSafeArea(p.safeArea);setReducedEffects(p.reducedEffects===true);if(Number.isFinite(p.brightness)&&p.brightness>=60&&p.brightness<=130)setBrightness(p.brightness);if(Number.isFinite(p.contrast)&&p.contrast>=75&&p.contrast<=150)setContrast(p.contrast);if(Number.isFinite(p.scrollSpeed)&&p.scrollSpeed>=10&&p.scrollSpeed<=100)setScrollSpeed(p.scrollSpeed);setWebtoon(p.webtoon===true);setAutoHide(p.autoHide===true);if(p.keepZoom===true&&typeof p.zoom==='number'&&p.zoom>=50&&p.zoom<=500)setZoom(p.zoom);setRtl(p.rtl===true);setKeepZoom(p.keepZoom===true);setTapZones(p.tapZones!==false);setDoubleTap(p.doubleTap!==false);setWheelZoom(p.wheelZoom!==false);setCounter(p.counter!==false);if(['fit','width','height','original'].includes(p.fit))setFit(p.fit);if(Number.isInteger(p.gap)&&p.gap>=0&&p.gap<=40)setGap(p.gap);}catch{}},0);return()=>clearTimeout(t);},[userId]);
    useEffect(()=>{if(!autoHide||settings||immersed||grid||completion||ratingPrompt||help)return;activity.current=performance.now();const t=setInterval(()=>{if(!document.hidden&&!document.querySelector('dialog[open]')&&performance.now()-activity.current>5000)setImmersed(true);},1000);const active=()=>{activity.current=performance.now();};addEventListener('scroll',active,{passive:true});return()=>{clearInterval(t);removeEventListener('scroll',active);};},[autoHide,settings,immersed,grid,completion,ratingPrompt,help]);
    const savePreference=(name:string,value:unknown)=>{try{const key=`reader-preferences:${userId}`,old=JSON.parse(localStorage.getItem(key)??'{}');localStorage.setItem(key,JSON.stringify({...old,[name]:value}));}catch{setMessage('Не удалось сохранить настройки на этом устройстве');}};

    useEffect(()=>{
      const root=document.querySelector<HTMLElement>('.reader-integration'),head=root?.querySelector<HTMLElement>('.reader-toolbar'),foot=root?.querySelector<HTMLElement>('.reader-bottom');if(!root||!head||!foot)return;
      const chapterNav=root.querySelector<HTMLElement>('.reader-top-chapters'),layout=root.querySelector<HTMLElement>('.reader-layout');const measure=()=>{root.style.setProperty('--reader-headroom',`${layout?Math.max(0,layout.getBoundingClientRect().top-root.getBoundingClientRect().top):head.offsetHeight+parseFloat(getComputedStyle(head).marginBottom||'0')}px`);root.style.setProperty('--reader-footroom',`${foot.offsetHeight}px`);};
      const observer=new ResizeObserver(measure);observer.observe(head);observer.observe(foot);if(chapterNav)observer.observe(chapterNav);measure();return()=>observer.disconnect();
    },[data?.edition.id]);
    useEffect(()=>{const exit=()=>{if(!document.fullscreenElement)setImmersed(false);};document.addEventListener('fullscreenchange',exit);return()=>document.removeEventListener('fullscreenchange',exit);},[]);
    useEffect(() => { const t = setInterval(() => void flush(), 1200); const online = () => void flush(); addEventListener('online', online); return () => { clearInterval(t); removeEventListener('online', online); }; }, [flush]);
    useEffect(() => { if (!dataRef.current)
        return; const offset = restore.current; restore.current = 0; requestAnimationFrame(() => { if(mode==='single'){window.scrollTo(0,0);return;}const el = document.querySelector<HTMLElement>(`[data-reader-page="${dataRef.current?.pages[page]?.id}"]`); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + offset * el.offsetHeight - 60); }); }, [data?.edition.id, page, mode]);
    useEffect(() => { const resize = () => { if(modeRef.current==='single'){window.scrollTo(0,0);return;}const position = { ...cursorPosition.current }; requestAnimationFrame(() => { const id = dataRef.current?.pages[position.index]?.id; const el = document.querySelector<HTMLElement>(`[data-reader-page="${id}"]`); if (el)
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + position.offset * el.offsetHeight - 60); }); }; addEventListener('resize', resize); return () => removeEventListener('resize', resize); }, []);
    useEffect(() => {
        const t = setInterval(() => {
            if (preview || !owner.current || !dataRef.current || document.hidden || !!document.querySelector('dialog[open],.reader-settings.is-expanded') || (innerWidth<768&&document.querySelector('.reader-inspector')) || resetPending.current || performance.now()<resetSilence.current)
                return;
            const d = dataRef.current, epoch = observerEpoch.current;
            const toolbar=document.querySelector<HTMLElement>('.reader-toolbar'),footer=document.querySelector<HTMLElement>('.reader-bottom');const topEdge=toolbar?.getClientRects().length?Math.max(0,toolbar.getBoundingClientRect().bottom):0,bottomEdge=footer?.getClientRects().length?Math.min(innerHeight,footer.getBoundingClientRect().top):innerHeight;
            let cursor: HTMLElement | undefined;
            for (const el of document.querySelectorAll<HTMLElement>('[data-reader-page]')) {
                const image=el.querySelector<HTMLCanvasElement>('canvas');if(!image?.dataset.ready)continue;const r = image.getBoundingClientRect();
                if (r.bottom < topEdge || r.top > bottomEdge)
                    continue;
                const id = el.dataset.readerPage!, s = visible.current.get(id) ?? { topSeen: false, bottomSeen: false, visibleMs: 0, sent: false };
                const now=performance.now();s.visibleMs=Math.min(60000,s.visibleMs+(s.observedAt&&now-s.observedAt<1500?now-s.observedAt:0));s.observedAt=now;
                if (r.top >= topEdge-20 && r.top < topEdge+(bottomEdge-topEdge)*.8)
                    s.topSeen = true;
                if (r.bottom <= bottomEdge)
                    s.bottomSeen = true;
                visible.current.set(id, s);
                if (!cursor || r.top < 80 || (modeRef.current==='vertical'&&scrollY+innerHeight>=document.documentElement.scrollHeight-2&&id===d.pages.at(-1)?.id))
                    cursor = el;
            }
            const next=d.pages[d.progress.completed],seen=next&&visible.current.get(next.id);
            if(seen&&!seen.sent&&seen.topSeen&&seen.bottomSeen&&seen.visibleMs>=1000&&epoch===observerEpoch.current){seen.sent=true;void enqueue({type:'BOUNDARY',pageId:next.id,topSeen:true,bottomSeen:true,visibleMs:Math.round(seen.visibleMs)});}
            if (cursor) {
                const r = cursor.querySelector('canvas')!.getBoundingClientRect(), id = cursor.dataset.readerPage!, offset = Math.max(0, Math.min(1, (60 - r.top) / r.height));
                const cursorIndex = d.pages.findIndex(p => p.id === id);
                cursorPosition.current = { index: cursorIndex, offset };
                if (document.activeElement?.getAttribute('aria-label') !== 'Страница')
                    setActivePage(cursorIndex);
                enqueue({ type: 'CURSOR', pageId: id, offset, mode: modeRef.current });

            }
        }, 1000);
        return () => clearInterval(t);
    }, [preview, enqueue]);
    useEffect(()=>{if(mode!=='vertical')return;let frame=0;const scroll=()=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;const all=document.querySelectorAll<HTMLElement>('[data-reader-page]');if(!all.length)return;let lo=0,hi=all.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(all[mid].getBoundingClientRect().bottom<innerHeight*.45)lo=mid+1;else hi=mid;}if(scrollY+innerHeight>=document.documentElement.scrollHeight-2)lo=all.length-1;setVerticalCenter(lo);setActivePage(lo);const r=all[lo].getBoundingClientRect();cursorPosition.current={index:lo,offset:Math.max(0,Math.min(1,(60-r.top)/r.height))};});};addEventListener('scroll',scroll,{passive:true});return()=>{removeEventListener('scroll',scroll);cancelAnimationFrame(frame);};},[mode,data?.edition.id]);
    const navigate = useCallback((n: number) => { const d = dataRef.current; if (!d)
        return;if(n>=d.pages.length&&!preview){setCompletion(true);setImmersed(false);return;} viewTouched.current=true;const next = Math.max(0, Math.min(d.pages.length - 1, n)); if(!keepZoom)setZoom(100); restore.current = 0; setPage(next); setVerticalCenter(next); setActivePage(next); cursorPosition.current = { index: next, offset: 0 }; enqueue({ type: 'CURSOR', pageId: d.pages[next].id, offset: 0, mode: modeRef.current }); }, [enqueue,keepZoom,preview]);
    const changeScale=useCallback((scale:number)=>{const d=dataRef.current,p=d?.pages[cursorPosition.current.index];if(p)surfaces.current.get(p.id)?.zoom(scale);},[]);
    const toggleFull=useCallback(async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else{setImmersed(true);await document.documentElement.requestFullscreen?.();}}catch{setImmersed(true);}},[]);
    useEffect(() => { const key = (e: KeyboardEvent) => { activity.current=performance.now();if(document.querySelector('dialog[open],.reader-settings.is-expanded'))return;if(e.ctrlKey||e.metaKey||e.altKey||e.target instanceof HTMLElement&&e.target.isContentEditable)return; if (e.key!=='Escape'&&(e.target as HTMLElement).matches('input,textarea,select'))
        return; const step=rtl?-1:1;
        if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();navigate(cursorPosition.current.index+(e.key==='ArrowRight'?step:-step));}
        if(e.key===' '){e.preventDefault();if(modeRef.current==='single')navigate(cursorPosition.current.index+(e.shiftKey?-1:1));else window.scrollBy({top:innerHeight*.8*(e.shiftKey?-1:1),behavior:'smooth'});}
        if(e.key==='+'||e.key==='='){e.preventDefault();changeScale(zoom/100*1.2);}if(e.key==='-'){e.preventDefault();changeScale(zoom/100/1.2);}if(e.key==='0')changeScale(1);
        if(e.key==='?'){e.preventDefault();setHelp(v=>!v);setImmersed(false);}if(e.code==='KeyI'||e.key.toLowerCase()==='i'){setSettings(false);setImmersed(v=>!v);}if(e.code==='KeyF'||e.key.toLowerCase()==='f'){e.preventDefault();void toggleFull();}
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){if(modeRef.current==='single'&&zoom>100){e.preventDefault();const p=dataRef.current?.pages[cursorPosition.current.index];if(p)surfaces.current.get(p.id)?.pan(0,e.key==='ArrowUp'?60:-60);}}
        if(e.key==='Escape'){setSettings(false);setThumbs(false);setGrid(false);setCompletion(false);setHelp(false);setImmersed(false);}
    };addEventListener('keydown',key);return()=>removeEventListener('keydown',key);},[navigate,rtl,zoom,changeScale,toggleFull]);
    async function command(type:'RESET'|'MARK_ALL'){
      if(preview||!data?.canSave||!box.current||commandLock.current||!confirm(type==='RESET'?'Вернуться к началу? Исторические отметки и оценки сохранятся.':data.chapterId?'Отметить эту главу прочитанной?':'Отметить всю историю прочитанной?'))return;
      commandLock.current=true;setCommandPending(true);resetPending.current=true;
      try{
        const deadline=performance.now()+6500;while(busy.current&&performance.now()<deadline)await new Promise(r=>setTimeout(r,80));
        if(busy.current){setMessage('Сохранение ещё выполняется. Отметка не изменена; повторите после восстановления связи.');return;}
        await flush();const b=box.current;if(!b||busy.current||b.inflight||b.events.length||b.blocked){setMessage('Не удалось завершить сохранение. Очередь сохранена; сначала восстановите связь или разрешите конфликт.');return;}
        resetSilence.current=performance.now()+3000;lastCursor.current='';observerEpoch.current++;visible.current.clear();
        if(type==='RESET'){restore.current=0;setPage(0);setActivePage(0);cursorPosition.current={index:0,offset:0};window.scrollTo(0,0);}
        b.events=[{type,confirmed:true,eventId:readerId(),editionId:data.edition.id}];if(await persist())await flush();
      }finally{resetPending.current=false;commandLock.current=false;setCommandPending(false);visible.current.clear();observerEpoch.current++;}
    }
    const switchMode=(next:'single'|'vertical',web=false)=>{viewTouched.current=true;restore.current=cursorPosition.current.offset;setPage(cursorPosition.current.index);setMode(next);setWebtoon(web);savePreference('mode',next);savePreference('webtoon',web);enqueue({type:'CURSOR',pageId:dataRef.current!.pages[cursorPosition.current.index].id,offset:restore.current,mode:next});};
    const setFitting=(value:Fit)=>{if(mode==='vertical'&&value!=='width')switchMode('single');setFit(value);setZoom(100);savePreference('fit',value);surfaces.current.forEach(s=>s.fit(value));};
    const resolveConflict=async()=>{if(!confirm('Сохранить конфликтную очередь отдельно и открыть актуальную позицию?'))return;try{const old=localStorage.getItem(storageKey);if(localStorage.getItem(`${storageKey}:held`)&&!confirm('Заменить ранее отложенную очередь?'))return;if(old)localStorage.setItem(`${storageKey}:held`,old);localStorage.removeItem(storageKey);await lease.current?.save(JSON.stringify({editionId:dataRef.current!.edition.id,revision:dataRef.current!.progress.revision,canonicalRevision:dataRef.current!.canonicalRevision,events:[]}));}catch{setMessage('Не удалось сохранить конфликтную очередь');return;}box.current=undefined;void load();};
    if(!data)return <p role="status">{message}</p>;
    const problem=/ошиб|не сохран|нет связи|конфликт|приостанов|не удалось/i.test(message);
    const decodedPages=new Set([verticalCenter]);let decodedBytes=(data.pages[verticalCenter]?.width??0)*(data.pages[verticalCenter]?.height??0)*4;for(const delta of [-1,1]){const i=verticalCenter+delta,p=data.pages[i];if(p&&decodedBytes+p.width*p.height*4<=48*1024*1024){decodedPages.add(i);decodedBytes+=p.width*p.height*4;}}
    const thumbStart=Math.max(0,Math.min(data.pages.length-9,activePage-4));
    return <WorkPreferences comicId={comicId} initial={data.ratingPromptEnabled!==false}><section onPointerMove={()=>{activity.current=performance.now();}} onPointerDown={()=>{viewTouched.current=true;activity.current=performance.now();}} aria-label="Читалка" style={{'--reader-limit':readerWidth==='full'?'none':({narrow:'720px',standard:'1040px',wide:'1380px'} as Record<string,string>)[readerWidth],'--reader-image-filter':brightness===100&&contrast===100?'none':`brightness(${brightness/100}) contrast(${contrast/100})`} as React.CSSProperties} className={`reader-integration reader-hand-${hand} ${safeArea?'reader-safe-area':''} ${reducedEffects?'reader-reduced-effects':''} reader-theme-${theme} ${immersed?'reader-immersed':''} ${settings?'reader-settings-open':''} ${webtoon?'reader-webtoon':''}`}>
      <div className="reader-toolbar"><Link className="reader-brand" href={data.tocHref} aria-label="Dracoteka — к произведению"><>{classic ? <TeaCup/> : <DragonMark/>}</><span>{classic ? "Белый Дракон" : "Dracoteka"}</span></Link><button className="reader-mobile-theme" aria-label="Сменить тему чтения" onClick={()=>openPanel('settings')}><ReaderIcon name="sun"/>{theme==='paper'?'Бумажная':theme==='night'?'Ночная':'Чайная'}</button><Link href={data.tocHref} className="reader-back" aria-label="К произведению">← <span>К произведению</span></Link><span className="reader-divider"/><div className="reader-title"><small>{data.volumeTitle??"Чайная историй"}</small><strong>{data.title}</strong>{(data.chapterTitle||data.volumeTitle)&&<span>{[data.volumeTitle,data.chapterTitle].filter(Boolean).join(" · ")}</span>}</div><div className="reader-header-position"><span>Стр. {activePage+1} из {data.pages.length}</span><progress max={data.pages.length} value={activePage+1} aria-label="Текущая позиция"/></div>{data.navigation.chapters&&data.navigation.chapters.length>0&&<select className="reader-chapter-picker" aria-label="Выбрать главу" value={data.navigation.chapters.find(c=>c.id===data.chapterId)?.href??''} onChange={e=>{const target=data.navigation.chapters?.find(c=>c.href===e.target.value);if(target?.external)window.open(target.href,'_blank','noopener,noreferrer');else if(target)location.assign(target.href);}}>{data.navigation.chapters.map(c=><option key={c.id} value={c.href}>{c.title}{c.external?' ↗':''}</option>)}</select>}<div className="reader-toolbar-actions">{!preview&&data.annotationsEnabled&&<button title="Заметки и закладки" aria-label="Заметки и закладки" onClick={()=>openPanel('notes')}><ReaderIcon name="bookmark"/></button>}<button title="Открыть главы" aria-label="Открыть главы" onClick={()=>openPanel('chapters')}><ReaderIcon name="chapters"/></button><button aria-label="Как читать" title="Как читать · ?" onClick={()=>setHelp(true)}><ReaderIcon name="help"/></button><button aria-label="Погружение" title="Погружение · I" onClick={()=>{setSettings(false);setImmersed(true);}}><ReaderIcon name="book"/></button><button aria-label="Полный экран" title="Полный экран · F" onClick={()=>void toggleFull()}><ReaderIcon name="fit"/></button><button title="Настройки" aria-label="Настройки" aria-expanded={settings} className={settings?'is-active':''} onClick={()=>{if(settings)setSettings(false);else openPanel();}}><ReaderIcon name="settings"/> <span>Настройки</span></button></div></div>
      {data.resumeNotice&&<p className="reader-resume-notice" role="status">{data.resumeNotice}</p>}
      {preview&&<p className="reader-preview">Предпросмотр черновика · прогресс не записывается</p>}
      {data.chapterId&&<nav className="reader-top-chapters" aria-label="Соседние главы">{data.navigation.previous?<Link href={data.navigation.previous.href} target={data.navigation.previous.external?'_blank':undefined} rel={data.navigation.previous.external?'noopener noreferrer':undefined} aria-label="Перейти к предыдущей главе"><ReaderIcon name="left"/><span>Предыдущая глава<small>{data.navigation.previous.title}</small></span></Link>:<span/>}{data.navigation.next&&<Link href={data.navigation.next.href} target={data.navigation.next.external?'_blank':undefined} rel={data.navigation.next.external?'noopener noreferrer':undefined} aria-label="Перейти к следующей главе"><span>Следующая глава<small>{data.navigation.next.title}</small></span><ReaderIcon name="right"/></Link>}</nav>}
      <div className="reader-layout"><div className="reader-stage">
       <div className="reader-floating" aria-label="Инструменты чтения"><span className="reader-zoom-value">{zoom}%</span><button title="Увеличить" aria-label="Увеличить" onClick={()=>changeScale(zoom/100*1.25)}><ReaderIcon name="plus"/></button><button title="Уменьшить" aria-label="Уменьшить" onClick={()=>changeScale(zoom/100/1.25)}><ReaderIcon name="minus"/></button><button aria-label="Сбросить масштаб" title="Базовый масштаб · 0" onClick={()=>changeScale(1)}><ReaderIcon name="reset"/></button><button title="Вписать страницу" aria-label="Вписать страницу" onClick={()=>setFitting('fit')}><ReaderIcon name="fit"/></button><button title="Режим чтения" aria-label="Режим чтения" onClick={()=>switchMode(mode==='single'?'vertical':'single')}><ReaderIcon name={mode==='single'?'scroll':'page'}/></button><button title="Полный экран изображения" aria-label="Полный экран изображения" onClick={()=>void toggleFull()}><ReaderIcon name="fit"/></button></div>
       <div className="reader-images" style={{'--reader-gap':`${webtoon?0:gap}px`} as React.CSSProperties}>{(mode==='vertical'?data.pages:data.pages.slice(page,page+1)).map(p=><figure key={`${p.id}:${mode}`} data-reader-page={p.id}>
        {mode==='single'||decodedPages.has(p.position-1)?<PageSurface ref={s=>{if(s)surfaces.current.set(p.id,s);else surfaces.current.delete(p.id);}} src={`/api/reader/image/${p.id}${preview?'?preview=1':''}`} width={p.width} height={p.height} label={`Страница ${p.position}`} single={mode==='single'} initialScale={keepZoom?zoom/100:1} getInitialOffset={()=>mode==='single'?cursorPosition.current.offset:0} fit={mode==='vertical'?'width':fit} tapZones={tapZones} doubleTap={doubleTap} wheelZoom={wheelZoom}
         onTurn={delta=>navigate(cursorPosition.current.index+delta*(rtl?-1:1))} onReveal={()=>{setSettings(false);setImmersed(v=>!v);}} onScale={scale=>{clearTimeout(scaleTimer.current);scaleTimer.current=setTimeout(()=>{setZoom(Math.round(scale*100));if(keepZoom)savePreference('zoom',Math.round(scale*100));},160);}} />:<div className="reader-placeholder" style={{aspectRatio:`${p.width}/${p.height}`}}/>}
        <figcaption>{p.position} / {data.pages.length}</figcaption></figure>)}</div>
      </div>
      {settings&&<ReaderInspector key={panelTab} initialTab={panelTab} companion={!preview&&data.annotationsEnabled?<ReaderCompanion scope={{comicId,chapterId:data.chapterId,editionId:data.edition.id,userId}} pageId={data.pages[activePage].id} position={activePage+1} go={navigate}/>:undefined} discussion={!preview?<ReaderDiscussion comicId={comicId} chapterId={data.chapterId} canWrite={true} loginHref="/login" refreshToken={data.edition.id}/>:undefined} pages={data.pages} current={activePage} preview={preview} select={navigate} close={()=>setSettings(false)} title={data.title} chapterTitle={data.chapterTitle} tocHref={data.tocHref} navigation={data.navigation} chapterId={data.chapterId}>
       <DesignSwitch/><fieldset className="reader-setting-width"><legend><ReaderIcon name="fit"/>Ширина страницы</legend><div className="reader-width-options">{[['narrow','Узкая'],['standard','Стандартная'],['wide','Широкая'],['full','На весь экран']].map(([value,label])=><button key={value} aria-pressed={readerWidth===value} onClick={()=>{setReaderWidth(value);savePreference('readerWidth',value);}}><ReaderIcon name="fit"/>{label}</button>)}</div><label><input type="checkbox" checked={safeArea} onChange={e=>{setSafeArea(e.target.checked);savePreference('safeArea',e.target.checked);}}/>Отступы от краёв экрана</label></fieldset>
       <fieldset className="reader-setting-image"><legend><ReaderIcon name="sun"/>Изображение</legend><label>Яркость <output>{brightness}%</output><input aria-label="Яркость страницы" type="range" min="60" max="130" step="5" value={brightness} onChange={e=>{setBrightness(Number(e.target.value));savePreference('brightness',Number(e.target.value));}}/></label><label>Контраст <output>{contrast}%</output><input aria-label="Контраст страницы" type="range" min="75" max="150" step="5" value={contrast} onChange={e=>{setContrast(Number(e.target.value));savePreference('contrast',Number(e.target.value));}}/></label><button onClick={()=>{setBrightness(100);setContrast(100);savePreference('brightness',100);savePreference('contrast',100);}}>Исходные цвета</button><p>Страницы загружаются в исходном качестве. Цветовые настройки меняют только отображение.</p></fieldset>
       <fieldset><legend><ReaderIcon name="hand"/>Удобная рука</legend><div className="reader-hand-options">{[['left','Левая'],['right','Правая']].map(([value,label])=><button key={value} aria-pressed={hand===value} onClick={()=>{setHand(value);savePreference('hand',value);}}><ReaderIcon name="hand"/>{label}</button>)}</div><label><input type="checkbox" checked={reducedEffects} onChange={e=>{setReducedEffects(e.target.checked);savePreference('reducedEffects',e.target.checked);}}/>Уменьшить анимации интерфейса</label></fieldset>
       <fieldset><legend><ReaderIcon name="book"/>Режим чтения</legend><div className="reader-segments">{[['single','Страницы'],['vertical','Прокрутка'],['webtoon','Вебтун']].map(([value,label])=><button key={value} aria-pressed={value==='webtoon'?webtoon:!webtoon&&mode===value} onClick={()=>switchMode(value==='single'?'single':'vertical',value==='webtoon')}><ReaderIcon name={value==='single'?'page':value==='webtoon'?'webtoon':'scroll'}/>{label}</button>)}</div><p>{mode==='single'?'Одна страница. Колесо приближает к курсору.':'Обычная прокрутка. Ctrl + колесо приближает.'}</p></fieldset>
       <fieldset><legend>Масштаб <output>{zoom}%</output></legend><input aria-label="Масштаб" type="range" min="50" max="500" step="5" value={zoom} onChange={e=>changeScale(Number(e.target.value)/100)}/><small>Относительно выбранной подгонки. Вписать целиком — перейти к отдельной странице.</small><div className="reader-fit">{[['width','По ширине'],['fit','Вписать'],['height','По высоте'],['original','1:1 Оригинал']].map(([v,label])=><button key={v} onClick={()=>setFitting(v as Fit)} aria-pressed={fit===v}>{label}</button>)}</div><label><input type="checkbox" checked={keepZoom} onChange={e=>{setKeepZoom(e.target.checked);savePreference('keepZoom',e.target.checked);}}/>Сохранять масштаб при перелистывании</label></fieldset>
       <fieldset><legend><ReaderIcon name="sun"/>Фон чтения</legend><div className="reader-themes">{[['tea','Чайная'],['paper','Бумажная'],['night','Ночная']].map(([value,label])=><button className={`reader-swatch-${value}`} aria-label={label} key={value} aria-pressed={theme===value} onClick={()=>{try{if(!persistTheme(value as 'tea'|'paper'|'night'))window.alert('Не удалось сохранить тему. Проверьте cookie.');}catch{window.alert('Не удалось сохранить тему.');}}}>{label}</button>)}</div></fieldset>
       <fieldset><legend><ReaderIcon name="fit"/>Экран</legend><label><input type="checkbox" checked={autoHide} onChange={e=>{setAutoHide(e.target.checked);savePreference('autoHide',e.target.checked);}}/>Автоматическое погружение после 5 секунд покоя</label><button onClick={()=>void toggleFull()}>Полный экран / выход</button><button onClick={()=>{setSettings(false);setImmersed(true);}}>Погружение</button></fieldset><fieldset><legend><ReaderIcon name="hand"/>Управление</legend><label><input type="checkbox" checked={rtl} onChange={e=>{setRtl(e.target.checked);savePreference('rtl',e.target.checked);}}/>Читать справа налево</label><label><input type="checkbox" checked={tapZones} onChange={e=>{setTapZones(e.target.checked);savePreference('tapZones',e.target.checked);}}/>Зоны касания по краям</label><label><input type="checkbox" checked={doubleTap} onChange={e=>{setDoubleTap(e.target.checked);savePreference('doubleTap',e.target.checked);}}/>Двойное касание для приближения</label><label><input type="checkbox" checked={wheelZoom} onChange={e=>{setWheelZoom(e.target.checked);savePreference('wheelZoom',e.target.checked);}}/>Колесо приближает в режиме страниц</label><label><input type="checkbox" checked={counter} onChange={e=>{setCounter(e.target.checked);savePreference('counter',e.target.checked);}}/>Счётчик в погружении</label><label>Промежуток страниц<input aria-label="Промежуток страниц" type="range" min="0" max="40" value={gap} onChange={e=>{setGap(Number(e.target.value));savePreference('gap',Number(e.target.value));}}/></label><details><summary>Горячие клавиши</summary><p>← → страницы · ↑ ↓ перемещение · Пробел вперёд · Shift + пробел назад · + − масштаб · 0 сброс · I погружение · F полный экран · Esc выход</p></details></fieldset>
       <fieldset><legend><ReaderIcon name="scroll"/>Автопрокрутка</legend><label>Скорость <output>{scrollSpeed} пикс./с</output><input aria-label="Скорость автопрокрутки" type="range" min="10" max="100" step="5" value={scrollSpeed} onChange={e=>{setScrollSpeed(Number(e.target.value));savePreference('scrollSpeed',Number(e.target.value));}}/></label><p>Запускается кнопкой внизу. Колесо, касание или клавиатура останавливают движение.</p></fieldset><fieldset className="reader-save"><legend><ReaderIcon name="bookmark"/>Ваше чтение</legend><p data-reader-progress>{data.alreadyRead?"Ранее прочитано · отметка сохранена":`Прочитано ${data.chapterId?data.progress.completed:Math.max(data.legacyPages??0,data.progress.completed)} / ${data.pages.length}`}</p><p role="status">{message}</p>{!preview&&<><button disabled={commandPending} onClick={()=>void command('MARK_ALL')}>{data.chapterId?"Отметить главу прочитанной":"Отметить всё прочитанным"}</button><button disabled={commandPending} onClick={()=>void command('RESET')}>Читать сначала</button>{problem&&<><button onClick={()=>void flush()}>Повторить сохранение</button><button onClick={resolveConflict}>Открыть актуальную позицию</button></>}</>}</fieldset>
      </ReaderInspector>}</div>
      <div className="reader-bottom"><div className="reader-dock-tools"><button title="Панель глав" aria-label="Панель глав" onClick={()=>openPanel('chapters')}><ReaderIcon name="chapters"/><span>Главы</span></button><button title="Обсуждение главы" aria-label="Обсуждение главы" onClick={()=>openPanel('discussion')} disabled={!!preview}><ReaderIcon name="comment"/><span>Обсуждение</span></button>{!preview&&data.annotationsEnabled&&<button title="Мои записи к страницам" aria-label="Мои записи к страницам" onClick={()=>openPanel('notes')}><ReaderIcon name="bookmark"/><span>Записи</span></button>}<button title="Подгонка страницы" aria-label="Подгонка страницы" onClick={()=>openPanel('settings')}><ReaderIcon name="fit"/><span>Подогнать</span></button><button title="Автопрокрутка" aria-label="Автопрокрутка" aria-pressed={autoScrolling} onClick={()=>{if(autoScrolling)setAutoScrolling(false);else{if(mode!=='vertical')switchMode('vertical');setAutoScrolling(true);setSettings(false);}}}><ReaderIcon name="scroll"/><span>{autoScrolling?'Пауза':'Автопрокрутка'}</span></button></div><div className="reader-mode-bar"><span>{webtoon?"Вебтун":mode==='single'?"Страницы":"Прокрутка"}</span><button title="Выбрать режим чтения" aria-label="Выбрать режим чтения" onClick={()=>{setImmersed(false);setSettings(true);}}>Сменить режим <ReaderIcon name="settings"/></button></div><div className="reader-navigation" style={{direction:rtl?'rtl':'ltr'}}><button title="Предыдущая страница" aria-label="Предыдущая страница" disabled={activePage===0} onClick={()=>navigate(cursorPosition.current.index-1)}><ReaderIcon name="left"/></button><label><input aria-label="Страница" type="number" min="1" max={data.pages.length} value={activePage+1} onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=data.pages.length)navigate(n-1);}}/><span> / {data.pages.length}</span></label><button title="Следующая страница" aria-label="Следующая страница" disabled={activePage===data.pages.length-1} onClick={()=>navigate(cursorPosition.current.index+1)}><ReaderIcon name="right"/></button><button aria-expanded={thumbs} title="Миниатюры страниц" aria-label="Миниатюры страниц" onClick={()=>{if(innerWidth<768)setGrid(true);else setThumbs(v=>!v);}}><ReaderIcon name="grid"/></button></div><input className="reader-position" aria-label="Перейти к странице" type="range" min="1" max={data.pages.length} value={activePage+1} onChange={e=>navigate(Number(e.target.value)-1)}/>
      {thumbs&&<><button className="reader-all-pages" onClick={()=>setGrid(true)}>Все страницы · {data.pages.length}</button><div className="reader-thumbnails" style={{direction:rtl?'rtl':'ltr'}}>{data.pages.slice(thumbStart,thumbStart+9).map(p=><button key={p.id} aria-current={p.position===activePage+1?'page':undefined} aria-label={`Перейти на страницу ${p.position}`} onClick={()=>navigate(p.position-1)}><PageSurface passive src={`/api/reader/image/${p.id}?thumbnail=1${preview?'&preview=1':''}`} width={p.width} height={p.height} label={`Миниатюра ${p.position}`} single initialScale={1} fit="fit" tapZones={false} doubleTap={false} wheelZoom={false} onTurn={()=>{}} onReveal={()=>navigate(p.position-1)} onScale={()=>{}}/><span>{p.position}</span></button>)}</div></>}
      {data.chapterId&&<nav className="reader-chapter-navigation" aria-label="Переход между главами">{([['previous','Предыдущая глава'],['next','Следующая глава']] as const).map(([key,label])=>{const n=data.navigation[key];return n?<Link key={key} href={n.href} target={n.external?'_blank':undefined} rel={n.external?'noopener noreferrer':undefined} title={n.title}>{label}{n.external?' ↗':''}</Link>:null;})}<Link href={data.tocHref}>Оглавление</Link></nav>}
      <div className="reader-sync" role="status"><span className={problem?'is-warning':''}>● {message==='Сохранено'?'Позиция синхронизирована':message}</span><span>{data.alreadyRead?"Прочитано · отметка сохранена":`Прочитано ${data.chapterId?data.progress.completed:Math.max(data.legacyPages??0,data.progress.completed)} из ${data.pages.length}`}</span></div>
      {!preview&&activePage===data.pages.length-1&&<button className="reader-finish-open" onClick={()=>setCompletion(true)}>Завершить чтение</button>}
      </div>
      {grid&&<ThumbGrid pages={data.pages} current={activePage} preview={preview} select={navigate} close={()=>setGrid(false)}/>}
      {completion&&!ratingPrompt&&<ReviewDialog title={data.alreadyRead?(data.chapterId?'Глава прочитана':'История прочитана'):'Ещё одна история с вами'} onClose={()=>setCompletion(false)} closeLabel="Вернуться к чтению">
       <div className="reader-finish-card"><span className="reader-finish-emblem"><ReaderIcon name="check"/></span><p className="reader-eyebrow">Белый Дракон · читательский дневник</p><h3>{data.chapterTitle??data.title}</h3>
       <p>{data.alreadyRead?'Отметка сохранена в вашем дневнике. Можно задержаться здесь или продолжить путешествие.':'Вы на последней странице. Пропущенные страницы не отмечаются автоматически.'}</p>
       {!data.alreadyRead&&<button className="reader-primary" disabled={!data.canSave||commandPending} onClick={()=>void command('MARK_ALL')}>Подтвердить завершение</button>}
       {data.alreadyRead&&data.chapterId&&<button className="reader-primary" onClick={()=>setRatingPrompt(true)}>Оценить главу</button>}
       {data.navigation.next&&<Link className="reader-next-chapter" href={data.navigation.next.href} target={data.navigation.next.external?'_blank':undefined} rel={data.navigation.next.external?'noopener noreferrer':undefined}>Следующая глава <ReaderIcon name="right"/><small>{data.navigation.next.title}{data.navigation.next.external?' · внешний источник':''}</small></Link>}
       {!data.chapterId&&<Link className="reader-primary" href={`/comics/${data.slug}#reviews`}>Оценить произведение или оставить отзыв</Link>}
       <div className="reader-finish-links"><Link href={data.tocHref}>К оглавлению</Link><Link href="/library">В библиотеку</Link><button onClick={()=>{navigate(0);setCompletion(false);}}>Прочитать ещё раз</button></div><p className="reader-soft">Оценка — по желанию. Спасибо, что читаете с нами.</p></div>
      </ReviewDialog>}
      {ratingPrompt&&data.chapterLabel&&<ChapterRating comicId={comicId} chapter={data.chapterLabel} rating={data.chapterRating??null} refreshOnSave={false} onSaved={()=>void load(true)} onClose={()=>setRatingPrompt(false)}/>}
      {help&&<ReviewDialog title="Устраивайтесь поудобнее" onClose={()=>setHelp(false)} closeLabel="Закрыть подсказки"><div className="reader-help"><p>Одна читалка для произведения и каждой главы. Меняйте режим в любой момент — позиция останется с вами.</p><dl><dt>Листать</dt><dd>← →, свайп или касание по краям</dd><dt>Приближать</dt><dd>Колесо в страницах · Ctrl + колесо в ленте · два пальца на телефоне</dd><dt>Перемещать</dt><dd>Зажмите изображение и тяните. При увеличении жест двигает страницу, не перелистывает.</dd><dt>Управление</dt><dd>Нажмите в центре изображения · I — погружение · Esc — вернуться</dd><dt>Полный экран</dt><dd>F · при отсутствии поддержки используется погружение</dd><dt>Быстро найти страницу</dt><dd>Миниатюры, обзор всех страниц или номер внизу</dd><dt>Сбросить масштаб</dt><dd>0 · + и − — увеличить или уменьшить</dd></dl><p>Дочитанная глава отмечается автоматически. Прыжок на последний лист не засчитывает пропущенные страницы.</p></div></ReviewDialog>}
      {immersed&&<><button className="reader-reveal" onClick={()=>setImmersed(false)} aria-label="Показать управление" title="Показать управление · Esc"><ReaderIcon name="settings"/><span>Управление</span></button><button className="reader-mode-reveal" aria-label="Режим чтения" title={mode==='vertical'?'Перейти к отдельным страницам: колесо приближает, перетаскивание перемещает':'Перейти к прокрутке: Ctrl + колесо приближает'} onClick={()=>switchMode(mode==='single'?'vertical':'single')}>{mode==='vertical'?'Режим: прокрутка':'Режим: страницы'}</button>{counter&&<span className="reader-page-pill">{activePage+1} / {data.pages.length}</span>}</>}
    </section></WorkPreferences>;
}
