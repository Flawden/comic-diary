"use client";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { layouts, layoutLabels, sceneSizes, type WholeSettings, type Scene, type SceneVariant } from "./policy";

const messages: Record<string,string> = {
  has_chapters:"В этом произведении уже есть главы. Цельный формат доступен для истории без глав; существующие данные сохраняются.",
  has_page_progress:"Читатели уже сохранили прогресс по страницам. Смена формата заблокирована, чтобы сохранить их данные.",
  total_below_progress:"Количество страниц меньше уже сохранённого читателями прогресса.",
  settings_changed:"Настройки изменились в другой вкладке. Скопируйте нужные правки и загрузите актуальную версию.",
  desktop_required:"Сначала добавьте обложку для ПК.", invalid_template:"Ссылка должна начинаться с https:// и содержать ровно один {page}.",
};
export function WholeComicEditor({comicId,disabled,onDirtyChange,onModeChange}:{comicId:number;disabled:boolean;onDirtyChange:(dirty:boolean)=>void;onModeChange:(mode:string)=>void}) {
  const [data,setData]=useState<WholeSettings|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[dirty,setDirty]=useState(false);
  const lock=useRef(false),router=useRouter(),endpoint=`/api/admin/catalog/comics/${comicId}/reading`;
  function change(next:WholeSettings){setData(next);setDirty(true);onDirtyChange(true);setMessage('');}
  async function load(){
    if(lock.current || (dirty && !window.confirm('Загрузить сохранённую версию и отменить правки формата и обложек?')))return;
    lock.current=true;setBusy(true);setMessage('');
    try {const r=await fetch(endpoint,{cache:'no-store'});if(!r.ok)throw Error();const loaded:WholeSettings=await r.json();setData(loaded);onModeChange(loaded.mode);setDirty(false);onDirtyChange(false);}
    catch{setMessage('Не удалось загрузить настройки.');}finally{lock.current=false;setBusy(false);}
  }
  function scene(threshold:number):Scene{return data!.scenes.find(s=>s.threshold===threshold)??{threshold,desktop:null,mobile:null,wide:null};}
  function updateScene(next:Scene){change({...data!,scenes:[...data!.scenes.filter(s=>s.threshold!==next.threshold),next]});}
  async function upload(threshold:number,variant:SceneVariant,file:File){
    if(lock.current||disabled)return;
    if(!file.size||file.size>6*1024*1024){setMessage('Выберите JPEG, PNG или WebP до 6 МБ.');return;}
    lock.current=true;setBusy(true);setMessage('');
    try {const form=new FormData();form.set('comicId',String(comicId));form.set('variant',variant);form.set('file',file);
      const r=await fetch('/api/admin/media/whole-scenes',{method:'POST',body:form});if(!r.ok)throw Error();
      const saved=await r.json();updateScene({...scene(threshold),[variant]:saved.publicUrl});
    }catch{setMessage('Не удалось обработать изображение. Нужен статичный JPEG, PNG или WebP до 6 МБ и 16 млн пикселей.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function save(){
    if(!data||lock.current||disabled)return;lock.current=true;setBusy(true);setMessage('');
    try{const r=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),body=await r.json();
      if(!r.ok){setMessage(messages[body.error]??'Не удалось сохранить. Проверьте числа, изображения и соединение.');return;}
      setData({...data,revision:body.revision});onModeChange(data.mode);setDirty(false);onDirtyChange(false);setMessage('Формат и обложки сохранены.');router.refresh();
    }catch{setMessage('Ответ не получен. Загрузите сохранённую версию, чтобы проверить результат.');}finally{lock.current=false;setBusy(false);}
  }
  return <details className="whole-editor" onToggle={e=>{if(e.currentTarget.open&&!data&&!busy)void load();}}><summary>Формат истории и обложки прогресса{dirty?' · Есть правки':''}</summary>
    <p>Однотомник, многотомник или цельный комикс без глав. Чтение остаётся во внешнем источнике.</p>
    {!data?<button type="button" disabled={busy||disabled} onClick={load}>Загрузить настройки</button>:<fieldset disabled={busy||disabled}>
      <label>Формат комикса<select value={data.mode} onChange={e=>change({...data,mode:e.target.value as WholeSettings['mode']})}>{layouts.map(mode=><option key={mode} value={mode}>{layoutLabels[mode]}</option>)}</select></label>
      {data.mode==='WHOLE'&&<>
        <div className="whole-editor-grid"><label>Всего страниц<input data-whole-total type="number" min={1} max={100000} step={1} value={data.totalPages??''} onChange={e=>change({...data,totalPages:e.target.value===''?null:Number(e.target.value)})}/></label>
        <label>Время чтения, минут<input type="number" min={1} max={100000} step={1} value={data.readingMinutes??''} placeholder="Автоматически: 3 стр./мин" onChange={e=>change({...data,readingMinutes:e.target.value===''?null:Number(e.target.value)})}/></label></div>
        <label>Ссылка на страницу внешнего источника (необязательно)<input type="text" maxLength={700} value={data.pageUrlTemplate??''} placeholder="https://example.com/story?page={page}" onChange={e=>change({...data,pageUrlTemplate:e.target.value||null})}/></label>
        <p>Один маркер {'{page}'} заменяется номером следующей непрочитанной страницы. Используйте только если источник поддерживает такие ссылки. Иначе кнопка откроет обычную ссылку произведения.</p>
        <p>До 10% используется основная обложка. Пропущенный этап сохраняет предыдущую доступную картинку. Мобильная и широкая версии необязательны, вместо них используется версия для ПК того же этапа. Изображения обрезаются по центру; лучше загружать исходник не меньше указанного размера.</p>
        {Array.from({length:11},(_,i)=>i*10).map(threshold=>{const s=scene(threshold);return <details key={threshold} className="whole-editor-scene"><summary>{threshold===0?'Основная обложка (0%)':`Этап ${threshold}%`}{s.desktop?' · Загружена':''}</summary>
          {threshold===0&&<p>Если ничего не загрузить, используется обычная обложка произведения.</p>}
          <div className="whole-editor-grid">{(Object.keys(sceneSizes) as SceneVariant[]).map(variant=><div key={variant}>
            <label className="whole-upload">{({desktop:'ПК',mobile:'Телефон',wide:'Широкий экран'})[variant]} · {sceneSizes[variant].join(' × ')} px
              <input aria-label={`Загрузить ${threshold}% ${variant}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy||disabled||(variant!=='desktop'&&!s.desktop)} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(threshold,variant,file);}}/>
            </label>
            {s[variant]&&<>{/* Trusted local upload preview. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s[variant]!} alt={`Обложка ${threshold}% ${variant}`} width={240} height={120}/>
              <button type="button" onClick={()=>updateScene(variant==='desktop'?{threshold,desktop:null,mobile:null,wide:null}:{...s,[variant]:null})}>Убрать {variant==='desktop'?'обложку этапа':'вариант'}</button></>}
          </div>)}</div></details>;})}
      </>}
      <div className="whole-editor-actions"><button type="button" disabled={!dirty} onClick={save}>Сохранить формат и обложки</button><button type="button" onClick={load}>Загрузить сохранённую версию</button></div>
    </fieldset>}{message&&<p role="status">{message}</p>}
  </details>;
}
