"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { readingLink, type WholeView } from "./policy";

export function WholeStory({comicId,initial,canSave,loginHref,rating,internalReader}:{comicId:number;initial:WholeView;canSave:boolean;loginHref:string|null;rating:number|null;internalReader?:{href:string;hasCursor:boolean}|null}) {
  const [view,setView]=useState(initial),[pages,setPages]=useState(String(initial.pages)),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const router=useRouter(),link=readingLink(view),total=view.totalPages!;
  async function save(e:FormEvent) {
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    try {
      const r=await fetch('/api/library/whole-progress',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({comicId,pages:Number(pages),revision:view.revision})});
      if(!r.ok){const e=await r.json();setMessage(e.error==='progress_changed'?'Прогресс изменён в другой вкладке. Обновите страницу перед повторной правкой.':e.error==='invalid_pages'?'Укажите целое число страниц в пределах истории.':'Не удалось сохранить. Обновите страницу и проверьте соединение.');return;}
      const saved:WholeView=await r.json();setView(saved);setPages(String(saved.pages));setMessage('Прогресс сохранён.');router.refresh();
    }catch{setMessage('Не удалось сохранить. Проверьте соединение.');}finally{setBusy(false);}
  }
  return <section className="whole-story" aria-labelledby="whole-story-title" data-whole-story>
    {view.scene?.desktop ? <picture className="whole-story-art" data-scene-threshold={view.scene.threshold}>
      <source media="(max-width: 639px)" srcSet={view.scene.mobile??view.scene.desktop}/>
      <source media="(min-width: 1600px)" srcSet={view.scene.wide??view.scene.desktop}/>
      {/* Uploaded WebP scene artwork; native picture selects the authored crop. */}
      <img src={view.scene.desktop} alt="Иллюстрация основной истории" loading="eager"/>
    </picture> : <div className="whole-story-art whole-story-placeholder" aria-hidden="true">✦</div>}
    <div className="whole-story-body"><div className="whole-story-heading"><div><h2 id="whole-story-title">Основная история</h2><p>{total} стр. · ≈ {view.readingMinutes??Math.ceil(total/3)} мин чтения</p></div>
      <a href="#reviews" className="whole-story-rating" aria-label="Оценка всей истории">☆ {rating===null?'Пока нет оценок':`${rating.toLocaleString('ru',{maximumFractionDigits:1})} / 5`}<small>Оценка истории</small></a>
    </div>
    <div className="whole-story-progress"><div><span>Прогресс истории</span><strong>{view.pages} из {total} стр. · {view.percent}%</strong></div>
      <progress aria-label="Прогресс истории по страницам" max={total} value={view.pages}/>
      <div className="whole-story-milestones" aria-hidden="true">{[0,25,50,75,100].map(n=><span key={n}>{n}%</span>)}</div>
    </div>
    {canSave ? <form className="whole-story-form" onSubmit={save}><label>Прочитано страниц<input name="pages" type="number" required min={0} max={total} step={1} value={pages} disabled={busy} onChange={e=>setPages(e.target.value)}/></label><button disabled={busy} type="submit">{busy?'Сохраняем…':'Сохранить прогресс'}</button></form>
      : loginHref ? <p><Link href={loginHref}>Войдите</Link>, чтобы сохранять прогресс.</p> : <p>Добавьте историю в библиотеку выше, чтобы сохранять прогресс.</p>}
    {message && <p role="status">{message}</p>}
    {internalReader&&<Link className="whole-story-read" href={internalReader.href}>{internalReader.hasCursor?"Продолжить чтение":"Открыть встроенную читалку"}</Link>}
    {link.href ? <><a className="whole-story-read" href={link.href} target="_blank" rel="noopener noreferrer">{internalReader?"Открыть внешний источник":link.label}</a><p className="whole-story-source">{link.page===null?'Внешний источник; переход к конкретной странице не настроен.':`Страница ${link.page}. Откроется внешний источник.`} {internalReader?"Внутреннее чтение сохраняет прогресс автоматически; внешнее можно отметить вручную.":"Прогресс меняется только вручную."}</p></> : <p>Источник чтения пока не добавлен.</p>}
    </div>
  </section>;
}
