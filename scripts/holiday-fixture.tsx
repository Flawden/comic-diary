/** Synthetic, database-free browser fixture of the actual hotfix components. */
import React,{useRef} from "react";
import {useHolidayPreferences} from "../src/shared/holiday/preference-client";
import { CoverImage } from "../src/shared/components/media/CoverImage";
import { HolidaySnow } from "../src/shared/holiday/HolidaySnow";

export function HolidayFixture({enabled = true}: {enabled?: boolean}) {
  const root=useRef<HTMLDivElement>(null),settings=useHolidayPreferences();
  const art = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="720"><rect width="480" height="720" fill="#183f37"/><circle cx="240" cy="250" r="100" fill="#bd985c"/><text x="240" y="490" text-anchor="middle" fill="#f5ebd7" font-size="42">Тестовая история</text></svg>');
  return <div ref={root} className="holiday-public" data-holiday-garland={enabled&&settings.garland ? "true" : undefined}>
    <header><h1>Праздничное оформление — локальная проверка</h1></header>
    <main><div className="fixture-grid">
      {[0,1,2].map(i=><article key={i} className="holiday-frame fixture-card">
        <a href="#opened" id={i===0?'cover-link':undefined}><CoverImage src={i===1?undefined:art} alt="Тестовая обложка" fallback="История без обложки" className="fixture-cover" /></a>
        <div className="fixture-description"><small>Чайная территория</small><h2>Тестовая история {i+1}</h2><p>Графический роман · Страничный</p><p>Основных глав: 11</p></div>
      </article>)}
    </div><button id="under-snow" onClick={() => document.body.dataset.clicked = "true"}>Проверить нажатие</button></main>
    {enabled && <HolidaySnow options={{snow:enabled,garland:enabled}} settings={settings} root={root}/>}
  </div>;
}
