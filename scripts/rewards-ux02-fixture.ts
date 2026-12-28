/** Creates a NEW synthetic database, never connects to application infrastructure. */
import {Pool} from 'pg';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import sharp from 'sharp';
const u=new URL(process.env.COSMETICS_TEST_DATABASE_URL??'');
const local=u.hostname==='127.0.0.1'&&u.port==='55872'&&u.username==='cosmetics_qa'&&/^\/cosmetic_rewards_review_[a-f0-9]{8}$/.test(u.pathname);
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&u.hostname==='127.0.0.1'&&u.port==='5432'&&u.username==='comic_diary_ci'&&u.pathname==='/comic_diary_release';
if(u.protocol!=='postgresql:'||(!local&&!ci)||u.search||u.hash)throw Error('Disposable database required');
async function main(){
 const control=new Pool({connectionString:u.href}),name='cosmetic_rewards_review_'+randomUUID().replaceAll('-','').slice(0,8);
 await control.query('CREATE DATABASE "'+name+'"');await control.end();u.pathname='/'+name;
 const pool=new Pool({connectionString:u.href}),root=resolve('.qa/rewards-ux02');await mkdir(root,{recursive:true,mode:0o700});
 const mediaRoot=resolve(root,'media');await mkdir(mediaRoot,{recursive:true});
 Object.assign(process.env,{DATABASE_URL:u.href,MEDIA_ROOT:mediaRoot,NODE_ENV:'test',PERSONAL_SPACE_ENABLED:'true',ACHIEVEMENTS_ENABLED:'true'});
 try{
 await migrate(drizzle(pool),{migrationsFolder:'drizzle'});
 const actors=[];
 for(let i=0;i<32;i++){
  const id=(await pool.query("INSERT INTO users(email,display_name,password_hash,role,email_verified_at) VALUES($1,$2,'synthetic-no-login',$3,now()) RETURNING id",['ux02-'+i+'@example.invalid',i===0?'Администратор QA':i===1?'Читатель QA':'Читатель '+String(i).padStart(2,'0'),i===0?'ADMIN':'USER'])).rows[0].id;
  const token=randomBytes(32).toString('base64url');
  const sessionId=(await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day') RETURNING id",[id,createHash('sha256').update(token).digest('hex')])).rows[0].id;
  if(i<2)actors.push({id,userId:id,sessionId,token});
 }
 const {uploadReward}=await import('../src/modules/cosmetics/media');const api=await import('../src/modules/cosmetics/service');
 const svg=Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="116" fill="none" stroke="#b58e50" stroke-width="18"/></svg>');
 const png=await sharp(svg).png().toBuffer();await writeFile(resolve(root,'upload.png'),png);await writeFile(resolve(root,'upload-replacement.png'),await sharp(Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="116" fill="none" stroke="#468e9d" stroke-width="18"/></svg>')).png().toBuffer());
 const media=await uploadReward(actors[0],'FRAME',png,'image/png'),frames=[];
 for(let i=0;i<7;i++){
  const f=await api.mutateFrame(actors[0],{action:'create',requestId:randomUUID(),title:'QA · Рамка '+(i+1),description:'Синтетический пример для проверки интерфейса.',mediaId:media.id,adminNote:'PRIVATE_UX02_NOT_PUBLIC'});
  if(i!==6)await api.mutateFrame(actors[0],{action:'publish',id:f.id,revision:f.revision});frames.push(f.id);
 }
 await api.mutateFrame(actors[0],{action:'grant',id:frames[0],userIds:[actors[1].id],requestId:randomUUID(),reason:'Синтетическая выдача'});
 const rev=(await api.adminFrameDetails(actors[0],frames[1])).revision;await api.mutateFrame(actors[0],{action:'public',id:frames[1],revision:rev,enabled:true});
 const aids=[];for(let i=0;i<28;i++)aids.push((await pool.query("INSERT INTO achievement_definitions(request_id,title,description,icon,rule,threshold,state) VALUES($1,$2,'Синтетический пример','book','MANUAL',1,'PUBLISHED') RETURNING id",[randomUUID(),'QA · Достижение '+String(i+1).padStart(2,'0')])).rows[0].id);
 await pool.query("INSERT INTO achievement_grants(user_id,achievement_id,origin,reason) VALUES($1,$2,'MANUAL','До привязки')",[actors[1].id,aids[0]]);
 await api.saveFrameAchievements(actors[0],{id:frames[2],revision:(await api.adminFrameDetails(actors[0],frames[2])).revision,achievementIds:[aids[0]]});
 const filename=randomUUID()+'.webp';await mkdir(resolve(mediaRoot,'avatars'),{recursive:true});
 await sharp(Buffer.from('<svg width="256" height="256"><rect width="256" height="256" fill="#344e46"/><circle cx="128" cy="90" r="45" fill="#eadbb5"/><ellipse cx="128" cy="240" rx="88" ry="80" fill="#b58e50"/></svg>')).webp().toFile(resolve(mediaRoot,'avatars',filename));
 for(const a of actors){const ownFilename=randomUUID()+'.webp';await copyFile(resolve(mediaRoot,'avatars',filename),resolve(mediaRoot,'avatars',ownFilename));await pool.query('INSERT INTO user_appearance(user_id,avatar_filename) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET avatar_filename=$2',[a.id,ownFilename]);}
 // Near UTC midnight: a negative client offset changes even the received DATE.
 // These rows belong exclusively to the disposable synthetic database above.
 await pool.query("UPDATE cosmetic_frame_sources SET granted_at='2026-01-01T00:30:00Z'");
 await pool.query("UPDATE cosmetic_frame_events SET created_at='2026-01-01T00:30:00Z'");
 const ux03Actors=[];
 if(process.env.REWARDS_UX03==='true')for(let i=0;i<2;i++){
  const id=(await pool.query("INSERT INTO users(email,display_name,password_hash,role,email_verified_at) VALUES($1,'Администратор UX03','synthetic-no-login','ADMIN',now()) RETURNING id",['ux03-'+i+'@example.invalid'])).rows[0].id;
  const token=randomBytes(32).toString('base64url');
  await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')",[id,createHash('sha256').update(token).digest('hex')]);
  ux03Actors.push({id,token});
 }
 await writeFile(resolve(root,'private.json'),JSON.stringify({actors,ux03Actors,frames,achievements:aids,media:mediaRoot,database:u.href}),{mode:0o600});
 console.log('REWARDS_UX02_SYNTHETIC_FIXTURE_READY');
 }finally{await pool.end();const {pool:app}=await import('../src/db');await app.end();}
}
void main();
