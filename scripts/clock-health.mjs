/** Diagnose the test host, never change time or relax auth expiry/fence checks. */
import {performance} from 'node:perf_hooks';
let wall=Date.now(),monotonic=performance.now();
const discontinuities=[];
for(let n=0;n<200;n++){
 await new Promise(resolve=>setTimeout(resolve,10));
 const nextWall=Date.now(),nextMono=performance.now();
 const wallDelta=nextWall-wall,monoDelta=nextMono-monotonic;
 if(wallDelta<0||Math.abs(wallDelta-monoDelta)>1000)discontinuities.push({wallDelta,monoDelta});
 wall=nextWall;monotonic=nextMono;
}
console.log('CLOCK_HEALTH='+JSON.stringify({discontinuities}));
if(discontinuities.length)process.exitCode=1;
