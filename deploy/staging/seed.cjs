/* eslint-disable @typescript-eslint/no-require-imports -- Runs directly in the CommonJS production Node image. */
/* Only the separate, synthetic staging database. Credentials arrive on stdin. */
const {Client}=require('pg');
const {hash}=require('@node-rs/argon2');
(async()=>{
 if(process.env.COMIC_DIARY_DEPLOYMENT_ENV!=='staging')throw Error('Not staging');
 const url=new URL(process.env.DATABASE_URL);if(url.hostname!=='db'||url.pathname!=='/comic_diary_stage'||url.username!=='comic_stage')throw Error('Wrong database');
 const chunks=[];for await(const chunk of process.stdin)chunks.push(chunk);const credentials=JSON.parse(Buffer.concat(chunks));
 const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();
 try{
  await c.query('BEGIN');
  for(const [email,role,password] of [['admin@stage.invalid','ADMIN',credentials.adminPassword],['reader@stage.invalid','USER',credentials.readerPassword]]){
   if(typeof password!=='string'||password.length<24)throw Error('Missing stage credential');
   await c.query("INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT(email) DO NOTHING",[email,await hash(password),role==='ADMIN'?'Stage admin':'Stage reader',role]);
  }
  await c.query("INSERT INTO user_appearance(user_id,beta_participant) SELECT id,true FROM users WHERE email IN ('admin@stage.invalid','reader@stage.invalid') ON CONFLICT(user_id) DO NOTHING");
  const category=(await c.query("INSERT INTO categories(slug,name) VALUES('stage-demo','Тестовые истории') ON CONFLICT(slug) DO UPDATE SET slug=EXCLUDED.slug RETURNING id")).rows[0].id;
  const book=(await c.query("INSERT INTO comics(slug,title,description,category_id,cover_url) VALUES('stage-demo','Тестовая история — Stage','Синтетические данные. Можно экспериментировать.',$1,'/demo/covers/tea.svg') ON CONFLICT(slug) DO UPDATE SET slug=EXCLUDED.slug RETURNING id",[category])).rows[0].id;
  if(!(await c.query('SELECT id FROM chapters WHERE comic_id=$1 LIMIT 1',[book])).rowCount)await c.query("INSERT INTO chapters(comic_id,display_code,title,sort_order,status,volume_number,page_count) SELECT $1,n::text,'Тестовая глава '||n,n,'RELEASED',1,20 FROM generate_series(1,5)n",[book]);
  await c.query('COMMIT');console.log('STAGE_SYNTHETIC_SEED=PASS; ACCOUNTS_AND_EXISTING_EXPERIMENTS_PRESERVED');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{await c.end();}
})().catch(()=>{console.error('STAGE_SEED=FAIL; DETAILS_SUPPRESSED');process.exitCode=1;});
