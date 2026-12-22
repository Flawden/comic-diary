'use client';
import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react';
import {readerImage} from './image-cache';
import {bound,zoomAt,resizeAtCenter,type Transform} from './viewport-math';
export type SurfaceHandle={zoom:(scale:number)=>void;fit:(fit:Fit)=>void;pan:(x:number,y:number)=>void};
export type Fit='fit'|'width'|'height'|'original';
// One decoder across the reader and its thumbnails. Abandoned work is skipped.
let decoder:Promise<unknown>=Promise.resolve();
function serialized<T>(fn:()=>Promise<T>){const next=decoder.then(fn,fn);decoder=next.catch(()=>{});return next;}
export const PageSurface=forwardRef<SurfaceHandle,{
 src:string;width:number;height:number;label:string;single:boolean;initialScale:number;getInitialOffset?:()=>number;passive?:boolean;fit:Fit;
 tapZones:boolean;doubleTap:boolean;wheelZoom:boolean;onTurn:(n:number)=>void;onReveal:()=>void;onScale:(s:number)=>void;
}>(function PageSurface(p,ref){
 const host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),frame=useRef(0);
 const transform=useRef<Transform>({scale:p.initialScale,x:0,y:0}),base=useRef({w:1,h:1});
 const initialized=useRef(false),viewport=useRef({w:0,h:0});
 const fit=useRef(p.fit),props=useRef(p);props.current=p;
 const [status,setStatus]=useState('Загрузка страницы…'),[retry,setRetry]=useState(0);
 const pointers=useRef(new Map<number,{x:number;y:number}>()),gesture=useRef({x:0,y:0,startX:0,startY:0,clientY:0,distance:0,moved:false,pinched:false,time:0}),lastTap=useRef(0);
 function draw(){cancelAnimationFrame(frame.current);frame.current=requestAnimationFrame(()=>{
  const el=canvas.current,h=host.current;if(!el||!h)return;
  transform.current=bound(transform.current,base.current.w,base.current.h,h.clientWidth,h.clientHeight);
  const t=transform.current;el.style.width=`${base.current.w}px`;el.style.height=`${base.current.h}px`;el.style.transform=`translate(${t.x}px,${t.y}px) scale(${t.scale})`;
  h.dataset.scale=String(t.scale);h.style.touchAction=p.single||t.scale>1.01?'none':'pan-y';
 });}
 function zoom(scale:number,x?:number,y?:number){const h=host.current;if(!h)return;transform.current=zoomAt(transform.current,scale,x??h.clientWidth/2,y??h.clientHeight/2);draw();props.current.onScale(transform.current.scale);}
 function resize(){const h=host.current;if(!h||h.clientWidth<=0||h.clientHeight<=0)return;const pw=props.current.width,ph=props.current.height;
  const factor=fit.current==='original'?1:fit.current==='width'?h.clientWidth/pw:fit.current==='height'?h.clientHeight/ph:Math.min(h.clientWidth/pw,h.clientHeight/ph);
  const old=base.current,oldView=viewport.current,nextView={w:h.clientWidth,h:h.clientHeight};
  base.current={w:pw*factor,h:ph*factor};viewport.current=nextView;
  if(!initialized.current){transform.current={scale:props.current.initialScale,x:(h.clientWidth-base.current.w*props.current.initialScale)/2,y:-(props.current.getInitialOffset?.()??0)*base.current.h*props.current.initialScale};initialized.current=true;draw();return;}
  transform.current=resizeAtCenter(transform.current,old,base.current,oldView,nextView);draw();
 }
 useImperativeHandle(ref,()=>({zoom,fit:f=>{fit.current=f;initialized.current=false;transform.current={scale:1,x:0,y:0};resize();props.current.onScale(1);},pan:(x,y)=>{transform.current.x+=x;transform.current.y+=y;draw();}}));
 useEffect(()=>{
  const h=host.current!;const ro=new ResizeObserver(resize);ro.observe(h);resize();
  const wheel=(e:WheelEvent)=>{if(!props.current.single&&!e.ctrlKey)return;if(!props.current.wheelZoom&&!e.ctrlKey)return;e.preventDefault();const r=h.getBoundingClientRect();zoom(transform.current.scale*Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.003),e.clientX-r.left,e.clientY-r.top);};
  h.addEventListener('wheel',wheel,{passive:false});return()=>{ro.disconnect();h.removeEventListener('wheel',wheel);cancelAnimationFrame(frame.current);};
 // Instance is keyed by stable page UUID; callbacks read their current props.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 useEffect(()=>{
  const abort=new AbortController();let disposed=false;const target=canvas.current!;
  // WebKit can cancel the current fetch at provisional navigation, before
  // pagehide/React cleanup. Stop queued decodes before they start another fetch
  // in that departing document. This listener never prevents navigation.
  const stop=()=>{disposed=true;abort.abort();};
  const leaving=()=>{stop();if(!target.dataset.ready)setStatus('Не удалось загрузить страницу');};
  const release=()=>{stop();delete target.dataset.ready;target.width=1;target.height=1;};
  const restore=(event:PageTransitionEvent)=>{if(event.persisted){setStatus('Загрузка страницы…');setRetry(value=>value+1);}};
  addEventListener('beforeunload',leaving);addEventListener('pagehide',release);addEventListener('pageshow',restore);
  void serialized(async()=>{
   if(disposed)return;
   try{const blob=await readerImage(p.src,abort.signal);if(disposed)return;
    const bitmap=await createImageBitmap(blob);
    try{if(disposed)return;target.width=bitmap.width;target.height=bitmap.height;const ctx=target.getContext('2d',{alpha:false});if(!ctx)throw Error('canvas');ctx.drawImage(bitmap,0,0);target.dataset.ready='true';setStatus('');}
    finally{bitmap.close();}
   }catch{if(!disposed)setStatus('Не удалось загрузить страницу');}
  });return()=>{removeEventListener('beforeunload',leaving);removeEventListener('pagehide',release);removeEventListener('pageshow',restore);release();};
 },[p.src,retry]);
 function pannable(){const h=host.current;return transform.current.scale>1.01||!!h&&p.single&&(base.current.w*transform.current.scale>h.clientWidth+1||base.current.h*transform.current.scale>h.clientHeight+1);}
 function point(e:React.PointerEvent){const r=host.current!.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
 function rebase(){const list=[...pointers.current.values()],g=gesture.current;g.x=list.reduce((s,q)=>s+q.x,0)/list.length;g.y=list.reduce((s,q)=>s+q.y,0)/list.length;g.distance=list.length>1?Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y):0;}
 return <div ref={host} className={`reader-surface ${p.single?'is-single':''}`} style={p.single?undefined:{aspectRatio:`${p.width}/${p.height}`}}
 onContextMenu={e=>e.preventDefault()} onDragStart={e=>e.preventDefault()}
 onPointerDown={e=>{if(e.button!==0||(e.target as HTMLElement).closest('button'))return;const q=point(e);pointers.current.set(e.pointerId,q);host.current!.setPointerCapture(e.pointerId);if(pointers.current.size===1)gesture.current={...gesture.current,startX:q.x,startY:q.y,clientY:e.clientY,moved:false,pinched:false,time:performance.now()};else gesture.current.pinched=true;rebase();}}
 onPointerMove={e=>{if(!pointers.current.has(e.pointerId))return;const q=point(e),g=gesture.current;const old={x:g.x,y:g.y,d:g.distance},viewportDeltaY=e.clientY-g.clientY;g.clientY=e.clientY;pointers.current.set(e.pointerId,q);rebase();if(Math.hypot(q.x-g.startX,q.y-g.startY)>6)g.moved=true;
 if(pointers.current.size>1&&old.d>0){transform.current=zoomAt(transform.current,transform.current.scale*g.distance/old.d,old.x,old.y);transform.current.x+=g.x-old.x;transform.current.y+=g.y-old.y;draw();}
 else if(pannable()){transform.current.x+=g.x-old.x;transform.current.y+=g.y-old.y;draw();}
 // At base scale a mouse drag moves the continuous strip; touch keeps native pan-y.
 else if(!p.single&&e.pointerType==='mouse'&&g.moved){window.scrollBy({top:-viewportDeltaY,behavior:'instant'});}
 }}
 onPointerUp={e=>{if(!pointers.current.has(e.pointerId))return;const g=gesture.current,q=point(e);pointers.current.delete(e.pointerId);if(pointers.current.size){rebase();return;}p.onScale(transform.current.scale);
 if(g.pinched)return;
 if(g.moved){if(p.single&&!pannable()&&Math.abs(q.x-g.startX)>60&&Math.abs(q.x-g.startX)>Math.abs(q.y-g.startY)*1.5)p.onTurn(q.x<g.startX?1:-1);return;}
 const now=performance.now();if(p.doubleTap&&now-lastTap.current<300){zoom(transform.current.scale>1.01?1:2.5,q.x,q.y);lastTap.current=0;return;}lastTap.current=now;
 // Delay zones so the first tap of a double tap cannot turn a page.
 const id=window.setTimeout(()=>{if(!host.current||lastTap.current!==now)return;if(p.single&&p.tapZones&&q.x<host.current!.clientWidth*.25)p.onTurn(-1);else if(p.single&&p.tapZones&&q.x>host.current!.clientWidth*.75)p.onTurn(1);else p.onReveal();},310);
 // Timer has no retained image resources and checks mount before touching DOM.
 window.setTimeout(()=>clearTimeout(id),350);
 }} onLostPointerCapture={e=>{pointers.current.delete(e.pointerId);gesture.current.pinched=true;if(pointers.current.size)rebase();}} onPointerCancel={e=>{pointers.current.delete(e.pointerId);gesture.current.pinched=true;if(pointers.current.size)rebase();}}>
 <canvas ref={canvas} role="img" aria-label={p.label} />
 {status&&<div className="reader-page-status" role="status">{status}{!p.passive&&status.startsWith('Не удалось')&&<button onClick={()=>setRetry(n=>n+1)}>Повторить загрузку страницы</button>}</div>}
 </div>;
});
