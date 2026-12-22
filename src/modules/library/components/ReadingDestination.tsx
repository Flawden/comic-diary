import Link from "next/link";
import type { getReadingTarget } from "../reading-target";

type Props = { compact?:boolean; internalTarget?:{href:string;hasCursor:boolean}|null; target: ReturnType<typeof getReadingTarget>; comicHref: string; className?: string };

export function ReadingDestination({compact=false,internalTarget, target, comicHref, className = "" }: Props) {
  const { chapter, source, direct, state } = target;
  return <div className={`reading-destination ${className}`}>
    {!compact && (chapter ? <p className="reading-destination-hint">Первая непрочитанная: {chapter.displayCode}{chapter.title ? `${chapter.displayCode ? " — " : ""}${chapter.title}` : ""}{chapter.supersedesChapterId ? " · новая редакция" : ""}</p>
      : <p className="reading-destination-hint">{state === "CAUGHT_UP" ? "Все вышедшие основные главы отмечены прочитанными." : "Нет доступных основных глав для продолжения."}</p>)}
    {internalTarget?<Link className="tea-primary" href={internalTarget.href}>{compact?"Продолжить →":"Продолжить во встроенной читалке"}</Link>:source ? <a className="tea-primary" href={source.href} target="_blank" rel="noopener noreferrer">
      {direct && chapter ? (chapter.displayCode ? `Читать главу ${chapter.displayCode}` : `Читать: ${chapter.title}`) : source.label} <span className="sr-only"> — в новой вкладке</span>
    </a> : <Link href={comicHref + "#chapters"} className="tea-primary">К списку глав</Link>}
    {!compact&&!internalTarget&&chapter && !direct ? <p className="reading-destination-hint">Прямой ссылки на эту главу пока нет.{source ? " Откроется общий источник истории." : " Ссылку можно проверить в списке глав."}</p> : null}
    {!compact&&<p className="reading-destination-note">{internalTarget?"Позиция и последовательное чтение сохраняются автоматически.":"После чтения вернитесь и отметьте главу в дневнике."}</p>}
  </div>;
}
