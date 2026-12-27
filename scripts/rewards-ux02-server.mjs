/** HTTPS loopback fixture, synthetic DB, real production handlers, provider HTTP blocked. */
import {createServer} from 'node:https';
import {readFileSync} from 'node:fs';
import next from 'next';
const f=JSON.parse(readFileSync('.qa/rewards-ux02/private.json','utf8')),u=new URL(f.database);
if(u.hostname!=='127.0.0.1'||!['5432','55872'].includes(u.port)||!/^\/cosmetic_rewards_review_[a-f0-9]{8}$/.test(u.pathname))throw Error('Disposable fixture only');
if(u.port==='5432'&&(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!=='Flawden/comic-diary'))throw Error('CI fixture only');
Object.assign(process.env,{TZ:'UTC',DATABASE_URL:u.href,MEDIA_ROOT:f.media,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',COMIC_DIARY_PUBLIC_ORIGIN:'https://127.0.0.1:3315',PERSONAL_SPACE_ENABLED:'true',ACHIEVEMENTS_ENABLED:'true',DRACOTEKA_NEXT_DESIGN_ENABLED:'true',READER_MVP_ENABLED:'false',READER_STORAGE:'disabled'});
for(const k of Object.keys(process.env))if(/^(AUTH_|REGISTRATION_|PASSWORD_RESET_)/.test(k))delete process.env[k];
delete process.env.RESEND_API_KEY;
globalThis.fetch=async()=>{throw Error('PROVIDER_HTTP_BLOCKED');};
const app=next({dev:false,dir:process.cwd(),hostname:'127.0.0.1',port:3315});await app.prepare();
const handler=app.getRequestHandler();
const server=createServer({key:readFileSync('.qa/rewards-ux02/key.pem'),cert:readFileSync('.qa/rewards-ux02/cert.pem')},(req,res)=>{
 if(req.headers.host!=='127.0.0.1:3315'){res.writeHead(400);res.end();return;}
 handler(req,res);
});
server.listen(3315,'127.0.0.1',()=>console.log('REWARDS_UX02_HTTPS_READY'));
function stop(){server.closeAllConnections();server.close(()=>void app.close().finally(()=>process.exit(0)));}
process.on('SIGTERM',stop);process.stdin.on('data',d=>{if(String(d).includes('stop'))stop();});
