import {Pool} from 'pg';
import {spawnSync} from 'node:child_process';
const target=process.env.DATABASE_URL;if(!target)throw Error('Explicit DATABASE_URL required');
const u=new URL(target);
if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='55618'||u.pathname!=='/reader_integration'||u.username!=='reader_test'||u.search||u.hash)throw Error('REFUSED: disposable reader database only');
const child=spawnSync(process.execPath,['scripts/migrate-production.mjs'],{env:process.env,stdio:'inherit'});if(child.status!==0)process.exit(child.status??1);
const pool=new Pool({connectionString:target});try{await pool.query('CREATE TABLE IF NOT EXISTS reader_test_assets(version_id uuid PRIMARY KEY,bytes bytea NOT NULL)');const rows=(await pool.query('SELECT current_database() name,version() version')).rows;console.log(JSON.stringify({database:rows[0].name,version:rows[0].version,testStorageOnly:true}));}finally{await pool.end();}
