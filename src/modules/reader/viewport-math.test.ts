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
