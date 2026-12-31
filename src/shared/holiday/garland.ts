/** Rounded perimeter and wire adapted from the owner's dependency-free reference. */
import {holidayPalettes} from './palettes';
import type {HolidayPreferences} from './preferences';
export const MAX_GARLANDS=12,MAX_BULBS=384,MAX_BULBS_PER_FRAME=64;
export const GARLAND_HALO=24;
export function bulbBudgetPerFrame(visibleFrames:number){return Math.min(MAX_BULBS_PER_FRAME,Math.floor(MAX_BULBS/Math.max(1,visibleFrames)));}
export function garlandPath(w:number,h:number,r:number,inset=6){
 const x0=inset,y0=inset,x1=Math.max(inset,w-inset),y1=Math.max(inset,h-inset);r=Math.max(0,Math.min(r,(x1-x0)/2,(y1-y0)/2));
 const sw=x1-x0-2*r,sh=y1-y0-2*r,a=Math.PI*r/2,spans=[sw,a,sh,a,sw,a,sh,a],total=spans.reduce((x,y)=>x+y,0);
 function point(distance:number):[number,number]{let d=total?((distance%total)+total)%total:0;
  for(let i=0;i<8;i++){if(spans[i]<=0)continue;if(d<=spans[i]||i===7){const t=d/spans[i],b=t*Math.PI/2;
   switch(i){case 0:return[x0+r+t*sw,y0];case 1:return[x1-r+r*Math.sin(b),y0+r-r*Math.cos(b)];case 2:return[x1,y0+r+t*sh];case 3:return[x1-r+r*Math.cos(b),y1-r+r*Math.sin(b)];case 4:return[x1-r-t*sw,y1];case 5:return[x0+r-r*Math.sin(b),y1-r+r*Math.cos(b)];case 6:return[x0,y1-r-t*sh];default:return[x0+r-r*Math.cos(b),y0+r-r*Math.sin(b)];}}
   d-=spans[i];}return[x0+r,y0];}
 return {total,point};
}
/** Stable slack along the wire: no random jumps on resize or settings updates. */
function relaxedWire(base:ReturnType<typeof garlandPath>){
 const waves=Math.max(1,Math.round(base.total/110));
 return {total:base.total,point(distance:number):[number,number]{
  const [x,y]=base.point(distance),[a,b]=base.point(distance-.7),[c,d]=base.point(distance+.7);
  const angle=Math.atan2(d-b,c-a),phase=base.total?distance/base.total*Math.PI*2:0;
  const slack=2.2*Math.sin(phase*waves)+.8*Math.sin(phase*(waves+3));
  return [x-Math.sin(angle)*slack,y+Math.cos(angle)*slack];
 }};
}

type Entry={frame:HTMLElement;visible:boolean;overlay:HTMLDivElement|null;layoutKey?:string};
export function mountGarlands(root:HTMLElement,initial:HolidayPreferences){
 let settings=initial,frame=0,destroyed=false;
 const entries=new Map<HTMLElement,Entry>(),motion=window.matchMedia('(prefers-reduced-motion: reduce)');
 function remove(e:Entry){e.overlay?.remove();e.overlay=null;e.layoutKey=undefined;}
 function layout(){
  frame=0;if(destroyed)return;
  root.dataset.holidayMoving=String(!settings.paused&&!document.hidden&&!motion.matches);
  if(document.hidden)return;
  const visible=[...entries.values()].filter(e=>e.visible&&e.frame.isConnected&&e.frame.clientWidth>=16&&e.frame.clientHeight>=16).slice(0,MAX_GARLANDS);
  const selected=new Set(visible),perFrame=bulbBudgetPerFrame(visible.length);
  for(const e of entries.values()){
   if(!selected.has(e)){remove(e);continue;}
   const w=e.frame.clientWidth,h=e.frame.clientHeight;if(w<16||h<16){remove(e);continue;}
   const radius=parseFloat(getComputedStyle(e.frame).borderTopLeftRadius)||8,path=relaxedWire(garlandPath(w,h,radius,0));
   const count=Math.min(perFrame,Math.max(8,Math.round(path.total/settings.spacing))),dpr=Math.min(1.5,window.devicePixelRatio||1);
   const key=[w,h,radius,count,dpr,settings.palette,settings.glow,settings.size].join(':');
   if(e.overlay&&e.layoutKey===key)continue;
   e.layoutKey=key;
   if(!e.overlay){e.overlay=document.createElement('div');e.overlay.className='holiday-palette-overlay';e.overlay.setAttribute('aria-hidden','true');e.frame.appendChild(e.overlay);}
   const overlay=e.overlay;overlay.replaceChildren();overlay.style.setProperty('--holiday-bulb-size',settings.size+'px');overlay.style.setProperty('--holiday-glow',settings.glow+'px');
   const wire=document.createElement('canvas');wire.className='holiday-wire';wire.width=Math.ceil((w+GARLAND_HALO*2)*dpr);wire.height=Math.ceil((h+GARLAND_HALO*2)*dpr);overlay.appendChild(wire);
   const ctx=wire.getContext('2d');if(ctx){ctx.scale(dpr,dpr);ctx.translate(GARLAND_HALO,GARLAND_HALO);const steps=Math.min(1024,Math.ceil(path.total/3));ctx.beginPath();for(let i=0;i<=steps;i++){const [x,y]=path.point(i/steps*path.total);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}ctx.closePath();ctx.strokeStyle='#263c2e';ctx.lineWidth=2;ctx.stroke();}
   const palette=holidayPalettes.find(p=>p.id===settings.palette)??holidayPalettes[0];
   for(let i=0;i<count;i++){
    const d=(i+.5)*path.total/count,[x,y]=path.point(d),[a,b]=path.point(d-.7),[c,f]=path.point(d+.7);
    const color=palette.colors[i%palette.colors.length],rotation=Math.atan2(f-b,c-a)+(Math.sin(i*2.399)>0?Math.PI:0)+Math.sin(i*1.73+.8)*32*Math.PI/180;
    // Bake the stationary halo into the existing bounded wire bitmap. Blurring every
    // animated CSS bulb repaints its backdrop in Firefox when snow is also visible.
    // Only the filament opacity animates; configuration/resize redraws this halo.
    if(ctx){ctx.save();ctx.translate(x,y);ctx.rotate(rotation);ctx.fillStyle=color;ctx.shadowColor=color;ctx.shadowBlur=settings.glow*dpr;ctx.globalAlpha=.65;ctx.beginPath();ctx.ellipse(0,settings.size*.69,settings.size*.5,settings.size*.69,0,0,Math.PI*2);ctx.fill();ctx.restore();}
    const bulb=document.createElement('i');bulb.className='holiday-bulb';bulb.style.left=(x+GARLAND_HALO)+'px';bulb.style.top=(y+GARLAND_HALO)+'px';bulb.style.setProperty('--holiday-color',color);bulb.style.setProperty('--holiday-rotation',(rotation*180/Math.PI)+'deg');bulb.style.animationDuration=(4+(i%5)*.35)+'s';bulb.style.animationDelay=(-i*.23)+'s';overlay.appendChild(bulb);
   }
  }
 }
 function schedule(){if(!frame&&!destroyed&&!document.hidden)frame=requestAnimationFrame(layout);}
 const resize=new ResizeObserver(()=>schedule());
 const intersection=new IntersectionObserver(items=>{for(const item of items){const e=entries.get(item.target as HTMLElement);if(e){e.visible=item.isIntersecting;if(!e.visible)remove(e);}}schedule();},{rootMargin:'0px'});
 function reconcile(){
  for(const [frame,e] of entries)if(!root.contains(frame)){remove(e);resize.unobserve(frame);intersection.unobserve(frame);entries.delete(frame);}
  for(const frame of root.querySelectorAll<HTMLElement>('.holiday-frame'))if(!entries.has(frame)){entries.set(frame,{frame,visible:false,overlay:null});resize.observe(frame);intersection.observe(frame);}
 }
 const changes=new MutationObserver(records=>{if(records.some(r=>!(r.target as Element).closest?.('.holiday-palette-overlay,.holiday-controls')&&[...r.addedNodes,...r.removedNodes].some(n=>n instanceof Element&&!n.matches('.holiday-palette-overlay'))))reconcile();});
 function visibility(){root.dataset.holidayMoving=String(!settings.paused&&!document.hidden&&!motion.matches);if(document.hidden){cancelAnimationFrame(frame);frame=0;}else schedule();}
 reconcile();changes.observe(root,{childList:true,subtree:true});document.addEventListener('visibilitychange',visibility);motion.addEventListener('change',visibility);visibility();
 return {update(next:HolidayPreferences){settings=next;visibility();schedule();},destroy(){destroyed=true;cancelAnimationFrame(frame);frame=0;changes.disconnect();resize.disconnect();intersection.disconnect();document.removeEventListener('visibilitychange',visibility);motion.removeEventListener('change',visibility);for(const e of entries.values())remove(e);entries.clear();delete root.dataset.holidayMoving;}};
}
