"use client";
import {useEffect,useRef,useState,type RefObject} from 'react';
import {mountSnow,type SnowController} from './snow';
import {mountGarlands} from './garland';
import {holidayStore} from './preference-client';
import {holidayPalettes} from './palettes';
import type {HolidayPreferences} from './preferences';
import type {HolidayOptions} from './config';

export function HolidaySnow({options,settings,root}:{options:HolidayOptions;settings:HolidayPreferences;root:RefObject<HTMLDivElement|null>}){
 const canvas=useRef<HTMLCanvasElement>(null),snow=useRef<SnowController|null>(null),garland=useRef<ReturnType<typeof mountGarlands>|null>(null);
 const holder=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false);
 const palettePicker=useRef<HTMLFieldSetElement>(null);
 const latest=useRef(settings);
 useEffect(()=>{latest.current=settings;},[settings]);
 const snowOn=options.snow&&settings.snow,garlandOn=options.garland&&settings.garland;
 useEffect(()=>{if(snowOn&&canvas.current){snow.current=mountSnow(canvas.current,latest.current);return()=>{snow.current?.();snow.current=null;};}},[snowOn]); // configuration is updated in place below
 useEffect(()=>{snow.current?.update(settings);},[settings]);
 useEffect(()=>{if(garlandOn&&root.current){garland.current=mountGarlands(root.current,latest.current);return()=>{garland.current?.destroy();garland.current=null;};}},[garlandOn,root]);
 useEffect(()=>{garland.current?.update(settings);},[settings]);
 useEffect(()=>{if(!open)return;panel.current?.focus();const outside=(e:PointerEvent)=>{if(!holder.current?.contains(e.target as Node))setOpen(false);};const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus();}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[open]);
 const update=holidayStore.set;
 const paletteControls=options.garland&&settings.garland;
 return <>
  {snowOn&&<canvas ref={canvas} className="holiday-snow" aria-hidden="true"/>}
  <div ref={holder} className="holiday-controls">
   {open&&<div ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-labelledby="holiday-panel-title" id="holiday-panel" className="holiday-panel">
    <header><h2 id="holiday-panel-title">❄ Праздничное оформление</h2><button type="button" aria-label="Закрыть праздничные настройки" onClick={()=>{setOpen(false);trigger.current?.focus();}}>×</button></header>
    <p className="holiday-scroll-hint">Прокрутите панель: ниже — все палитры и сброс настроек.</p>
    <section aria-labelledby="holiday-snow-title"><h3 id="holiday-snow-title">Снег <button type="button" className="holiday-severus" aria-label="Северус: переключить чёрный снег" aria-pressed={settings.darkSnow} disabled={!options.snow} onClick={()=>update({darkSnow:!settings.darkSnow})}>Северус</button></h3><label className="holiday-check"><input type="checkbox" checked={options.snow&&settings.snow} disabled={!options.snow} onChange={e=>update({snow:e.target.checked})}/>Включить снег</label>{!options.snow&&<p>Снег отключён на сайте.</p>}
     <Range name="Густота снега" value={settings.density} min={.25} max={2} step={.05} unit="×" disabled={!options.snow||!settings.snow} set={density=>update({density})}/>
     <Range name="Скорость падения" value={settings.speed} min={.5} max={2} step={.05} unit="×" disabled={!options.snow||!settings.snow} set={speed=>update({speed})}/>
    </section>
    <section aria-labelledby="holiday-garland-title"><h3 id="holiday-garland-title">Гирлянда</h3><label className="holiday-check"><input type="checkbox" checked={options.garland&&settings.garland} disabled={!options.garland} onChange={e=>update({garland:e.target.checked})}/>Включить гирлянду</label>{!options.garland&&<p>Гирлянда отключена на сайте.</p>}
     <button type="button" className="holiday-palette-jump" onClick={()=>palettePicker.current?.scrollIntoView({block:'nearest',behavior:'auto'})}>Палитра: {holidayPalettes.find(p=>p.id===settings.palette)?.name} ↓</button>
     <Range name="Расстояние между лампами" value={settings.spacing} min={38} max={90} step={1} unit="px" disabled={!paletteControls} set={spacing=>update({spacing})}/>
     <Range name="Свечение" value={settings.glow} min={2} max={14} step={1} unit="px" disabled={!paletteControls} set={glow=>update({glow})}/>
     <Range name="Размер ламп" value={settings.size} min={5} max={13} step={.5} unit="px" disabled={!paletteControls} set={size=>update({size})}/>
     <button type="button" className="holiday-pause" disabled={!paletteControls} aria-pressed={settings.paused} onClick={()=>update({paused:!settings.paused})}>{settings.paused?'Возобновить анимацию огоньков':'Пауза анимации огоньков'}</button>
     <fieldset ref={palettePicker} disabled={!options.garland||!settings.garland}><legend>Цветовая палитра</legend>
      <div className="holiday-palettes">{holidayPalettes.map(p=><label key={p.id} className="holiday-palette"><input type="radio" name="holiday-palette" value={p.id} checked={settings.palette===p.id} onChange={()=>update({palette:p.id})}/><span><span className="holiday-swatches" aria-hidden="true">{p.colors.map((c,i)=><i key={i} style={{backgroundColor:c}}/>)}</span>{p.name}</span></label>)}</div>
     </fieldset>
    </section>
    <p>При уменьшении движения снег скрыт, огоньки не мигают.</p><button type="button" className="holiday-reset" onClick={()=>update({},true)}>Сбросить настройки</button>
   </div>}
   <button ref={trigger} type="button" className="holiday-snow-toggle" aria-expanded={open} aria-controls={open?'holiday-panel':undefined} onClick={()=>setOpen(!open)}>❄ Праздничное оформление <span aria-hidden="true">{open?'⌄':'⌃'}</span></button>
  </div>
 </>;
}
function Range({name,value,min,max,step,unit,disabled,set}:{name:string;value:number;min:number;max:number;step:number;unit:string;disabled:boolean;set:(v:number)=>void}){
 return <label className="holiday-range"><span>{name}<output>{value.toFixed(step<1?2:0)} {unit}</output></span><input type="range" aria-label={name} min={min} max={max} step={step} value={value} disabled={disabled} onChange={e=>set(Number(e.target.value))}/></label>;
}
