import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zoomAt,bound} from './viewport-math';
test('zoom retains the image point at cursor / pinch midpoint',()=>{
 const before={scale:1.5,x:-200,y:-300},x=120,y=80;
 const after=zoomAt(before,3,x,y);
 assert.equal((x-after.x)/after.scale,(x-before.x)/before.scale);
 assert.equal((y-after.y)/after.scale,(y-before.y)/before.scale);
});
test('pan bounds retain the page; undersized images stay centered',()=>{
 assert.deepEqual(bound({scale:2,x:999,y:-9999},500,700,400,600),{scale:2,x:0,y:-800});
 assert.deepEqual(bound({scale:1,x:-100,y:900},200,300,400,600),{scale:1,x:100,y:150});
});
test('zoom clamps finite configured range',()=>{assert.equal(zoomAt({scale:1,x:0,y:0},99,10,10).scale,5);assert.equal(zoomAt({scale:1,x:0,y:0},.01,10,10).scale,.5);});


import {resizeAtCenter} from './viewport-math';
test('immersion and orientation preserve the same image center at non-base zoom',()=>{
 const t={scale:3.3,x:-300,y:-850},a={w:500,h:650},b={w:769.230769,h:1000},v1={w:1000,h:650},v2={w:1300,h:1000};
 const next=resizeAtCenter(t,a,b,v1,v2);
 const center=(q:typeof t,size:typeof a,v:typeof v1)=>({x:(v.w/2-q.x)/(size.w*q.scale),y:(v.h/2-q.y)/(size.h*q.scale)});
 const before=center(t,a,v1),after=center(next,b,v2);assert.ok(Math.abs(before.x-after.x)<1e-9);assert.ok(Math.abs(before.y-after.y)<1e-9);
 const returned=resizeAtCenter(next,b,a,v2,v1);assert.ok(Math.abs(returned.x-t.x)<1e-8);assert.ok(Math.abs(returned.y-t.y)<1e-8);assert.equal(returned.scale,t.scale);
});
test('temporarily hidden view does not introduce NaN during resize',()=>{const t={scale:2,x:3,y:4};assert.deepEqual(resizeAtCenter(t,{w:0,h:0},{w:500,h:500},{w:0,h:0},{w:500,h:500}),t);});
