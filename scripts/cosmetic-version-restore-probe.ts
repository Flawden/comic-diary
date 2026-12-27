/** Called only against a fresh pg_restore database and its restored MEDIA_ROOT. */
import assert from 'node:assert/strict';
import {Pool} from 'pg';
const u=new URL(process.env.COSMETICS_RESTORE_URL??'');
const local=u.hostname==='127.0.0.1'&&u.port==='55872'&&u.username==='cosmetics_qa';
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&u.hostname==='127.0.0.1'&&u.port==='5432'&&u.username==='comic_diary_ci';
if((!local&&!ci)||!/^\/cosmetic_rewards_restore_[a-f0-9]{32}$/.test(u.pathname)||process.env.DATABASE_URL!==u.href||!process.env.MEDIA_ROOT?.endsWith('restored-media'))throw Error('Isolated restore only');
async function main(){
 const p=new Pool({connectionString:u.href}),id=Number(process.env.COSMETICS_RESTORE_FRAME),version=Number(process.env.COSMETICS_RESTORE_VERSION);
 try{
 const actor=(await p.query("SELECT u.id AS \"userId\",s.id AS \"sessionId\" FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.role='ADMIN' AND u.is_active AND u.deleted_at IS NULL AND s.expires_at>now() ORDER BY u.id,s.id LIMIT 1")).rows[0];assert.ok(actor);
 const api=await import('../src/modules/cosmetics/service');
 const before=(await p.query('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[id])).rows;
 const selected=(await p.query('SELECT * FROM user_appearance ORDER BY user_id')).rows;
 const f=await api.adminFrameDetails(actor,id),target=(await p.query('SELECT * FROM cosmetic_frame_versions WHERE frame_id=$1 AND revision=$2',[id,version])).rows[0];assert.ok(target);
 const result=await api.mutateFrame(actor,{action:'rollback-design',id,revision:f.revision,version,reason:'Пробный откат из восстановленной копии',confirmed:true});
 assert.equal(result.media_id,target.media_id);assert.equal(result.title,target.title);
 assert.deepEqual((await p.query('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[id])).rows,before);
 assert.deepEqual((await p.query('SELECT * FROM user_appearance ORDER BY user_id')).rows,selected);
 const {readReward}=await import('../src/modules/cosmetics/media');assert.ok(await readReward(target.media_id+'.webp',true));
 console.log('RESTORED_VERSION_ROLLBACK_PASS; RIGHTS_AND_SELECTION_PRESERVED');
 }finally{await p.end();const {pool}=await import('../src/db');await pool.end();}
}
void main();
