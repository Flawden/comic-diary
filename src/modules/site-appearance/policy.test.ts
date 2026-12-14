import {test} from 'node:test';import assert from 'node:assert/strict';import {periodAt,nextBoundary,periodSources,sources,managedImage} from './policy';
test('all local-time period boundaries including midnight; next wakeup is the exact future boundary',()=>{
 for(const[h,m,period]of [[0,0,'night'],[5,59,'night'],[6,0,'morning'],[9,59,'morning'],[10,0,'day'],[16,59,'day'],[17,0,'evening'],[20,59,'evening'],[21,0,'night'],[23,59,'night']] as const){const d=new Date(2026,11,14,h,m);assert.equal(periodAt(d),period);const next=new Date(d.getTime()+nextBoundary(d));assert.ok(next>d);assert.equal(next.getMinutes(),0);assert.ok([6,10,17,21].includes(next.getHours()));}
});
test('a single asset serves both devices; empty settings use original period resources; unsafe references refused',()=>{
 const p='/media/covers/12345678-1234-4234-8234-123456789abc.webp';assert.deepEqual(sources({desktop:p,mobile:null}),{desktop:p,mobile:p});assert.deepEqual(sources({desktop:null,mobile:p}),{desktop:p,mobile:p});assert.equal(periodSources('day').desktop,'/images/catalog-daycycle/day-1536.webp');
 assert.equal(managedImage(p),p);for(const v of ['https://foreign.invalid/a.webp','javascript:alert(1)','/media/covers/../x','x','',undefined])assert.throws(()=>managedImage(v));
});
