import {test} from "node:test";
import assert from "node:assert/strict";
import {mountSnow} from "./snow";

test("snow honours motion/visibility and releases animation and every listener", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const listeners = new Map<string, Set<() => void>>();
  const add = (kind: string, callback: () => void) => {const set=listeners.get(kind)??new Set();set.add(callback);listeners.set(kind,set);};
  const remove = (kind: string, callback: () => void) => {listeners.get(kind)?.delete(callback);};
  const emit = (kind: string) => {for(const cb of listeners.get(kind)??[])cb();};
  let scheduled=0, cancelled=0, cleared=0;
  const motion={matches:true,addEventListener:(k:string,c:()=>void)=>add('motion:'+k,c),removeEventListener:(k:string,c:()=>void)=>remove('motion:'+k,c)};
  const doc={hidden:false,addEventListener:add,removeEventListener:remove};
  const win={innerWidth:390,innerHeight:900,devicePixelRatio:3,matchMedia:()=>motion,addEventListener:add,removeEventListener:remove};
  const globals={window:win,document:doc,requestAnimationFrame:()=>++scheduled,cancelAnimationFrame:()=>{cancelled++;}};
  try{
    for(const [key,value]of Object.entries(globals)){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,value});}
    const canvas={hidden:false,width:0,height:0,getContext:()=>({setTransform(){},clearRect(){cleared++;}})};
    const cleanup=mountSnow(canvas as unknown as HTMLCanvasElement);
    assert.equal(canvas.hidden,true);assert.equal(scheduled,0);assert.equal(canvas.width,780,'DPR is bounded at2');
    motion.matches=false;emit('motion:change');assert.equal(canvas.hidden,false);assert.equal(scheduled,1);
    doc.hidden=true;emit('visibilitychange');assert.equal(canvas.hidden,true);assert.ok(cancelled>0);
    doc.hidden=false;emit('visibilitychange');assert.equal(scheduled,2);
    cleanup();assert.ok(cleared>0);assert.equal([...listeners.values()].reduce((n,s)=>n+s.size,0),0);
    emit('visibilitychange');assert.equal(scheduled,2);
  }finally{
    for(const [key,value]of saved){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}
  }
});

test("Severus changes the existing snow canvas colour and toggles back without another loop",()=>{
 const saved=new Map<string,PropertyDescriptor|undefined>(),pending=new Map<number,FrameRequestCallback>();let next=0;
 const listeners=new Set<()=>void>();const add=(_k:string,cb:()=>void)=>{listeners.add(cb);};const remove=(_k:string,cb:()=>void)=>{listeners.delete(cb);};
 const motion={matches:false,addEventListener:add,removeEventListener:remove};
 const colours:string[]=[];const context={fillStyle:'',globalAlpha:1,setTransform(){},clearRect(){},beginPath(){},arc(){},fill(){colours.push(this.fillStyle);}};
 const canvas={hidden:false,width:0,height:0,getContext:()=>context};
 const globals={window:{innerWidth:390,innerHeight:900,devicePixelRatio:1,matchMedia:()=>motion,addEventListener:add,removeEventListener:remove},document:{hidden:false,addEventListener:add,removeEventListener:remove},requestAnimationFrame:(cb:FrameRequestCallback)=>{pending.set(++next,cb);return next;},cancelAnimationFrame:(id:number)=>{pending.delete(id);}};
 const tick=(time:number)=>{assert.equal(pending.size,1);const [id,cb]=pending.entries().next().value!;pending.delete(id);cb(time);};
 try{
  for(const [key,value]of Object.entries(globals)){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,value});}
  const control=mountSnow(canvas as unknown as HTMLCanvasElement);tick(100);assert.equal(colours.at(-1),'#fff');
  control.update({density:1,speed:1,darkSnow:true});tick(140);assert.equal(colours.at(-1),'#000');
  control.update({density:1,speed:1,darkSnow:false});tick(180);assert.equal(colours.at(-1),'#fff');
  control();assert.equal(pending.size,0);assert.equal(listeners.size,0);
 }finally{for(const [key,value]of saved){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}}
});
