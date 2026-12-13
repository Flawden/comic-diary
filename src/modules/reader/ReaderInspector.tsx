"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { PageSurface } from "./PageSurface";
import { ReaderIcon } from "./ReaderIcon";

type Page = { id: string; position: number; width: number; height: number };
type Destination = { title: string; href: string; external: boolean } | null;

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

export function ReaderInspector({ pages, current, preview, select, close, title, chapterTitle, tocHref, navigation, chapterId, children }: {
  pages: Page[]; current: number; preview?: string; select: (index: number) => void; close: () => void;
  title: string; chapterTitle: string | null; tocHref: string;
  navigation: { previous: Destination; next: Destination; chapters?: {id:number;title:string;href:string;external:boolean}[] }; chapterId?:number|null; children: ReactNode;
}) {
  const [tab, setTab] = useState("settings");
  const id = useId();
  const tabs = [{ id: "pages", label: "Миниатюры" }, { id: "chapters", label: chapterTitle ? "Главы" : "История" }, { id: "settings", label: "Настройки" }];
  return <aside className="reader-settings reader-inspector" aria-label="Настройки чтения">
    <div className="reader-panel-heading"><div><small>ВАШ РИТМ ЧТЕНИЯ</small><h2>Настройки чтения</h2></div><button aria-label="Закрыть настройки" onClick={close}><ReaderIcon name="close" /></button></div>
    <div className="reader-inspector-tabs" role="tablist" aria-label="Панель читалки" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const index = tabs.findIndex(item => item.id === tab);
      const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
      setTab(tabs[next].id); document.getElementById(`${id}-${tabs[next].id}`)?.focus();
    }}>
      {tabs.map(item => <button type="button" role="tab" id={`${id}-${item.id}`} aria-selected={tab === item.id} aria-controls={`${id}-panel`} tabIndex={tab === item.id ? 0 : -1} key={item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
    </div>
    <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`}>
      {tab === "settings" && children}
      {tab === "pages" && <><p className="reader-inspector-caption">{title}<span>{current + 1} из {pages.length} страниц</span></p><PageBrowser pages={pages} current={current} preview={preview} select={select} /></>}
      {tab === "chapters" && <div className="reader-inspector-chapters"><p className="reader-inspector-caption">{title}</p><p>{chapterTitle ?? "Цельное произведение"}</p><nav className="reader-chapter-list" aria-label="Доступные главы">{(navigation.chapters ?? [navigation.previous,navigation.next].filter(Boolean)).map(target => target && <Link key={target.href} href={target.href} aria-current={"id" in target && target.id === chapterId ? "page" : undefined} target={target.external ? "_blank" : undefined} rel={target.external ? "noopener noreferrer" : undefined}><span>{target.title}</span><small>{target.external ? "Внешний источник ↗" : "Встроенная читалка"}</small></Link>)}</nav><Link className="reader-primary" href={tocHref}>Открыть оглавление</Link></div>}
    </div>
  </aside>;
}
