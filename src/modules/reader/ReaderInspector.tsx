"use client";

import Link from "next/link";
import {CoverImage} from "@/shared/components/media";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { PageSurface } from "./PageSurface";
import { ReaderIcon } from "./ReaderIcon";

type Page = { id: string; position: number; width: number; height: number };
type Destination = { id?:number;title: string; href: string; external: boolean;read?:boolean;coverUrl?:string|null;volumeTitle?:string|null } | null;

function PageBrowser({ pages, current, preview, select }: { pages: Page[]; current: number; preview?: string; select: (index: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(Math.floor(current / 2) * 130);
  const [height, setHeight] = useState(460);
  useEffect(() => {
    const element = host.current!;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    element.scrollTop = Math.floor(current / 2) * 130;
    return () => observer.disconnect();
  }, [current]);
  const start = Math.max(0, Math.floor(top / 130) - 1) * 2;
  const end = Math.min(pages.length, (Math.ceil((top + height) / 130) + 1) * 2);
  return <div className="reader-inspector-pages" ref={host} onScroll={event => setTop(event.currentTarget.scrollTop)}>
    <div style={{ height: Math.ceil(pages.length / 2) * 130, position: "relative" }}>
      {pages.slice(start, end).map((page, offset) => <button type="button" key={page.id} className="reader-inspector-thumb" aria-current={page.position === current + 1 ? "page" : undefined} aria-label={`Страница ${page.position}`} style={{ position: "absolute", top: Math.floor((start + offset) / 2) * 130, left: `${(start + offset) % 2 * 50}%`, width: "calc(50% - 5px)" }} onClick={() => select(page.position - 1)}>
        <PageSurface passive src={`/api/reader/image/${page.id}?thumbnail=1${preview ? "&preview=1" : ""}`} width={page.width} height={page.height} label={`Миниатюра ${page.position}`} single initialScale={1} fit="fit" tapZones={false} doubleTap={false} wheelZoom={false} onTurn={() => {}} onReveal={() => select(page.position - 1)} onScale={() => {}} />
        <span>{String(page.position).padStart(2, "0")}</span>
      </button>)}
    </div>
  </div>;
}

export function ReaderInspector({ pages, current, preview, select, close, title, chapterTitle, tocHref, navigation, chapterId, initialTab="settings", companion, discussion, children }: {
  pages: Page[]; current: number; preview?: string; select: (index: number) => void; close: () => void;
  title: string; chapterTitle: string | null; tocHref: string;
  initialTab?:string; companion?:ReactNode; discussion?:ReactNode;
  navigation: { previous: Destination; next: Destination; chapters?: {id:number;title:string;href:string;external:boolean;read?:boolean;coverUrl?:string|null;volumeTitle?:string|null}[] }; chapterId?:number|null; children: ReactNode;
}) {
  const [tab, setTab] = useState(initialTab);
  const id = useId();
  const [expanded,setExpanded]=useState(false),[search,setSearch]=useState('');
  const panel=useRef<HTMLElement>(null),dragStart=useRef(0);
  useEffect(()=>{if(!expanded)return;const root=panel.current!,previous=document.activeElement as HTMLElement|null,overflow=document.body.style.overflow;document.body.style.overflow='hidden';[...root.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')].find(el=>el.getClientRects().length>0)?.focus();const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setExpanded(false);}if(event.key==='Tab'){const nodes=[...root.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')].filter(el=>el.getClientRects().length>0);const first=nodes[0],last=nodes.at(-1);if(!root.contains(document.activeElement)){event.preventDefault();first?.focus();}else if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};document.addEventListener('keydown',key,true);return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',key,true);if(previous?.isConnected)previous.focus();};},[expanded]);
  const tabs = [{ id: "pages", label: "Миниатюры",icon:"grid" as const }, { id: "chapters", label: chapterTitle ? "Главы" : "История",icon:"chapters" as const }, { id: "settings", label: "Настройки",icon:"settings" as const },...(companion?[{id:"notes",label:"Заметки",icon:"note" as const}]:[]),...(discussion?[{id:"discussion",label:"Обсуждение",icon:"comment" as const}]:[])];
  const destinations=(navigation.chapters??[navigation.previous,navigation.next].filter(Boolean)).filter((target):target is NonNullable<typeof target>=>!!target&&target.title.toLocaleLowerCase('ru').includes(search.toLocaleLowerCase('ru')));
  const groups=new Map<string,typeof destinations>();for(const target of destinations){const key=target.volumeTitle??'Главы произведения';const group=groups.get(key)??[];group.push(target);groups.set(key,group);}
  return <>{expanded&&<button type="button" tabIndex={-1} className="reader-settings-backdrop" aria-label="Свернуть расширенные настройки" onClick={()=>setExpanded(false)}/>}<aside ref={panel} role={expanded?"dialog":undefined} aria-modal={expanded?true:undefined} className={`reader-settings reader-inspector ${expanded?"is-expanded":""}`} aria-label="Настройки чтения">
    <button className="reader-sheet-handle" aria-label="Закрыть панель" onPointerDown={e=>{dragStart.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId);}} onPointerUp={e=>{if(e.clientY-dragStart.current>35)close();}} onClick={close}><span/></button>
    <div className="reader-panel-heading"><div><small>ВАШ РИТМ ЧТЕНИЯ</small><h2>{tab==='settings'?'Настройки чтения':tab==='pages'?'Страницы':tab==='chapters'?'Оглавление':tab==='notes'?'Мои записи':'Обсуждение'}</h2></div><button type="button" className="reader-inspector-expand" aria-label={expanded?"Свернуть настройки":"Развернуть настройки"} onClick={()=>setExpanded(v=>!v)}><ReaderIcon name="fit"/></button><button aria-label="Закрыть настройки" onClick={close}><ReaderIcon name="close" /></button></div>
    <div className="reader-inspector-tabs" role="tablist" aria-label="Панель читалки" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const index = tabs.findIndex(item => item.id === tab);
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length-1 : (index + (event.key === "ArrowRight" ? 1 : tabs.length-1)) % tabs.length;
      setTab(tabs[next].id); document.getElementById(`${id}-${tabs[next].id}`)?.focus();
    }}>
      {tabs.map(item => <button type="button" role="tab" aria-label={item.label} title={item.label} id={`${id}-${item.id}`} aria-selected={tab === item.id} aria-controls={`${id}-panel`} tabIndex={tab === item.id ? 0 : -1} key={item.id} onClick={() => setTab(item.id)}><ReaderIcon name={item.icon}/><span>{item.id==='pages'?'Страницы':item.id==='discussion'?'Чайная':item.label}</span></button>)}
    </div>
    <div id={`${id}-panel`} className={`reader-tab-${tab}`} role="tabpanel" aria-labelledby={`${id}-${tab}`}>
      {tab === "settings" && children}
      {tab === "notes" && companion}
      {tab === "discussion" && discussion}
      {tab === "pages" && <><p className="reader-inspector-caption">{title}<span>{current + 1} из {pages.length} страниц</span></p><PageBrowser pages={pages} current={current} preview={preview} select={select} /></>}
      {tab === "chapters" && <div className="reader-inspector-chapters"><p className="reader-inspector-caption">{title}</p><p>{chapterTitle ?? "Цельное произведение"}</p>{chapterTitle&&<label className="reader-chapter-search">Поиск по главам<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Номер или название…"/></label>}{!chapterTitle&&<button className="reader-primary" onClick={()=>setTab('pages')}><ReaderIcon name="grid"/>К страницам произведения</button>}<nav className="reader-chapter-list" aria-label="Доступные главы">{[...groups].map(([volume,targets])=><details className="reader-volume-group" key={volume+':'+(search?'search':'all')} open={!!search||targets.some(target=>target.id===chapterId)||groups.size===1}><summary><ReaderIcon name="book"/><span>{volume}</span><small>{targets.length}</small><ReaderIcon name="right"/></summary><div>{targets.map(target=><Link key={target.href} href={target.href} aria-current={target.id===chapterId?"page":undefined} target={target.external?"_blank":undefined} rel={target.external?"noopener noreferrer":undefined}>{target.coverUrl?<CoverImage src={target.coverUrl} alt="" fallback=""/>:<ReaderIcon name="book"/>}<span><strong>{target.title}</strong><small>{target.external?'Внешний источник ↗':target.read?'Прочитано ✓':'Встроенная читалка'}</small>{target.id===chapterId&&<small className="reader-chapter-cursor">Сейчас: стр. {current+1} из {pages.length}</small>}</span>{target.id===chapterId&&<ReaderIcon name="book"/>}</Link>)}</div></details>)}{!destinations.length&&<p className="reader-note-hint">{search?'Главы не найдены. Попробуйте другой запрос.':chapterTitle?'Нет других доступных глав.':'Это цельное произведение: все страницы доступны в миниатюрах.'}</p>}</nav><Link className="reader-primary" href={tocHref}>Открыть оглавление</Link></div>}
    </div>
  </aside></>;
}
