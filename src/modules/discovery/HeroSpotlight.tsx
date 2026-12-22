"use client";
import Link from "next/link";
import { useState } from "react";
import { CoverImage } from "@/shared/components/media";
import { DesignIcon } from "@/shared/components/DesignIcon";
type Story = {id:number;slug:string;title:string;coverUrl:string|null;coverMobileUrl?:string|null;description:string|null;categoryName:string|null};
export function HeroSpotlight({comics}:{comics:Story[]}) {
  const [index,setIndex]=useState(0);
  const featured=comics[index];
  return <section className="home-feature" aria-labelledby="home-feature-title" aria-roledescription="карусель">
    <div className="home-feature-art" aria-hidden="true" />
    {featured && <Link href={`/comics/${featured.slug}`} className="home-feature-cover" tabIndex={-1} aria-hidden="true"><CoverImage src={featured.coverUrl} mobileSrc={featured.coverMobileUrl} alt="" fallback={featured.title} /></Link>}
    <div className="home-feature-copy" aria-live="polite" aria-atomic="true">
      <p className="design-eyebrow"><DesignIcon name="leaf" />Белый Дракон · Чайная историй</p>
      <h1 id="home-feature-title">{featured?.title ?? "У каждой истории есть своё место"}</h1>
      <p className="home-feature-tag">{featured?.categoryName ?? "Добро пожаловать в Dracoteka"}</p>
      <p className="home-feature-description">{featured?.description || "Налейте чаю и откройте новую историю. Любимые произведения и ваше место в книге — всегда рядом."}</p>
      <div className="home-feature-actions"><Link className="design-button primary" href={featured?`/comics/${featured.slug}`:"/catalog"}><DesignIcon name="book" />{featured?"Открыть историю":"В каталог"}<DesignIcon name="arrow" /></Link><Link className="design-button" href="/library"><DesignIcon name="bookmark" />Моя библиотека</Link></div>
    </div>
    {comics.length>1 && <div className="home-feature-controls" aria-label="Выбор истории"><button type="button" aria-label="Предыдущая история" onClick={()=>setIndex((index+comics.length-1)%comics.length)}>‹</button>{comics.map((story,i)=><button type="button" key={story.id} aria-label={`История ${i+1}: ${story.title}`} aria-pressed={index===i} onClick={()=>setIndex(i)}>{i+1}</button>)}<button type="button" aria-label="Следующая история" onClick={()=>setIndex((index+1)%comics.length)}>›</button></div>}
  </section>;
}
