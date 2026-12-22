import { comicListHref } from "@/modules/library/list-navigation";
import { getReadingTarget } from "../reading-target";
import { ReadingDestination } from "./ReadingDestination";
import Link from "next/link";
import { DesignIcon } from "@/shared/components/DesignIcon";
import { CoverImage } from "@/shared/components/media";
import type { UserLibraryItem } from "../queries/get-user-library";
import { getLibraryProgressPercent } from "../library-view";

export function ContinueReading({ items, listQuery }: { items: UserLibraryItem[]; listQuery: Record<string, string | string[] | undefined> }) {
  const reading = items.filter(item => item.status === "READING" && (item.publicationStatus === "PUBLISHED" || item.visibility === "PRIVATE"));
  if (!reading.length) return null;
  return <section className="diary-continue" aria-labelledby="continue-heading">
    <div className="diary-continue-heading"><h2 id="continue-heading"><DesignIcon name="play" />Продолжить чтение</h2><Link href="/library?status=READING">Все {reading.length} →</Link></div>
    <div className="personal-continue-grid">{reading.slice(0,3).map(item=>{
      const href=comicListHref(item.slug,"library",listQuery);
      const target=getReadingTarget(item.chapterReading.registry,item.chapterReading.readIds,item.sourceUrl);
      const percent=item.wholeProgress?.percent ?? (item.chapterReading.registered?getLibraryProgressPercent(item.currentChapter,item.progressCeiling):null);
      return <article key={item.comicId} className="personal-continue-card"><Link href={href} className="diary-continue-cover"><CoverImage src={item.coverUrl} mobileSrc={item.coverMobileUrl} alt={`Обложка ${item.title}`} fallback="" className="aspect-[2/3]" imageClassName="object-contain" /></Link><div className="diary-continue-copy"><h3><Link href={href}>{item.title}</Link></h3><p>{item.wholeProgress?`${item.wholeProgress.pages} из ${item.wholeProgress.totalPages} страниц`:`Главы: ${item.currentChapter}${item.progressCeiling===null?"":` из ${item.progressCeiling}`}`}</p>{percent!==null&&<div className="diary-continue-progress"><progress max={100} value={percent} aria-label={`Прогресс: ${item.title}`} /><span>{percent}%</span></div>}<ReadingDestination compact internalTarget={item.internalReading.resume??item.internalReading.whole??(target.chapter?item.internalReading.chapters[target.chapter.id]:null)} target={target} comicHref={href} className="diary-reading-destination" /></div></article>;
    })}</div>
  </section>;
}
