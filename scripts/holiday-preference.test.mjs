import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {transformSync} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
function fixture({initial='false',readFails=false,writeFails=false}={}){
 let stored=initial,events=0;
 const exports={};
 const context=createContext({exports,module:{exports},Event,
  window:{dispatchEvent(){events++;}},
  localStorage:{getItem(){if(readFails)throw Error('SecurityError');return stored;},setItem(_,value){if(writeFails)throw Error('QuotaExceededError');stored=value;}},
  require(name){
   if(name==='react')return {useRef:()=>({current:null}),useEffect(){},useSyncExternalStore:(_,snapshot)=>snapshot()};
   if(name==='./snow')return {mountSnow(){throw Error('unexpected animation');}};
   return require(name);
  }});
 runInContext(transformSync(readFileSync('src/shared/holiday/HolidaySnow.tsx','utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code,context);
 return {render:()=>context.module.exports.HolidaySnow(),stored:()=>stored,events:()=>events};
}
function button(f){return f.render().props.children[1];}
test('pause and resume apply for this session when reads succeed but storage writes fail',()=>{
 for(const initial of ['false','true']){
  const f=fixture({initial,writeFails:true});const first=button(f).props.children;
  button(f).props.onClick();assert.notEqual(button(f).props.children,first);assert.equal(f.stored(),initial);
  button(f).props.onClick();assert.equal(button(f).props.children,first);assert.equal(f.events(),2);
 }
});
test('normal persistence and fully unavailable storage preserve independent user control',()=>{
 const f=fixture();button(f).props.onClick();assert.equal(f.stored(),'true');assert.equal(button(f).props.children,'Включить снег');
 button(f).props.onClick();assert.equal(f.stored(),'false');
 const blocked=fixture({readFails:true,writeFails:true});button(blocked).props.onClick();assert.equal(button(blocked).props.children,'Включить снег');
 button(blocked).props.onClick();assert.equal(button(blocked).props.children,'Выключить снег');
});
