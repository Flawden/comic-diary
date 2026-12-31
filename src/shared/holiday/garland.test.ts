import assert from 'node:assert/strict';
import {test} from 'node:test';
import {garlandPath,bulbBudgetPerFrame,MAX_BULBS,MAX_BULBS_PER_FRAME,MAX_GARLANDS} from './garland';
import {snowCount} from './snow';
test('rounded path is finite, closed and bounded for tiny/large covers and radii',()=>{
 for(const [w,h] of [[16,16],[240,360],[480,720],[1200,2000]])for(const radius of [0,8,1000]){
  const p=garlandPath(w,h,radius);assert.ok(p.total>=0);assert.deepEqual(p.point(0),p.point(p.total));
  for(let i=0;i<100;i++){const [x,y]=p.point(p.total*i/100);assert.ok(Number.isFinite(x)&&Number.isFinite(y));assert.ok(x>=5.99&&y>=5.99&&x<=w-5.99&&y<=h-5.99);}
 }
});
test('snow density never exceeds PR86 particle caps; decorative budgets are explicit',()=>{
 for(const density of [.25,1,2]){assert.ok(snowCount(390,900,density)<=52);assert.ok(snowCount(4000,3000,density)<=125);}
 assert.ok(snowCount(390,900,.25)<snowCount(390,900,2));
 assert.equal(MAX_GARLANDS,12);assert.equal(MAX_BULBS,384);assert.equal(MAX_BULBS_PER_FRAME,64);
});

test('frame path follows the outer border and budget covers every visible card',()=>{
 const p=garlandPath(240,600,12,0);assert.equal(p.point(0)[1],0);
 const points=Array.from({length:100},(_,i)=>p.point(p.total*i/100));assert.ok(points.some(([x])=>x===240));assert.ok(points.some(([,y])=>y===600));
 for(let visible=1;visible<=MAX_GARLANDS;visible++){const count=bulbBudgetPerFrame(visible);assert.ok(count>=8);assert.ok(count<=64);assert.ok(count*visible<=MAX_BULBS);}
});
