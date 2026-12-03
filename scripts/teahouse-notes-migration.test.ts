import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
const target = new URL(process.env.PRESENTATION_TEST_DATABASE_URL ?? "");
const local = target.hostname === "127.0.0.1" && target.port === "55576" && target.username === "comic_diary_ci" && target.pathname === "/comic_diary_release";
const ci = process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REPOSITORY === "Flawden/comic-diary" && target.hostname === "127.0.0.1" && target.port === "5432" && target.username === "comic_diary_ci" && target.pathname === "/comic_diary_release";
if (target.protocol !== "postgresql:" || (!local && !ci) || target.search || target.hash) throw Error("Refused non-disposable target");
test("0055→0056 preserves historical hashes/accounts/settings and seeds notes once", async () => {
  const root = new Pool({connectionString:target.href}), name = "notes_upgrade_"+randomUUID().replaceAll("-", "");
  const folder = mkdtempSync(join(tmpdir(), "notes-migration-"));let pool: Pool | undefined, created=false;
  try {
    assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
    await root.query('CREATE DATABASE "'+name+'"'); created=true;
    const child=new URL(target);child.pathname="/"+name;pool=new Pool({connectionString:child.href});
    const db=drizzle(pool),journal=JSON.parse(readFileSync("drizzle/meta/_journal.json","utf8"));
    const base={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=55)};
    mkdirSync(join(folder,"meta"));writeFileSync(join(folder,"meta/_journal.json"),JSON.stringify(base));
    for(const entry of base.entries)copyFileSync("drizzle/"+entry.tag+".sql",join(folder,entry.tag+".sql"));
    await migrate(db,{migrationsFolder:folder});
    await pool.query("INSERT INTO users(email,password_hash,role,email_verified_at) VALUES('preserved@example.invalid','untouched','ADMIN',now())");
    await pool.query("UPDATE site_access_policy SET beta_only=true,revision=7 WHERE id=1");
    const before=(await pool.query("SELECT row_to_json(t) r FROM users t")).rows;
    const settings=(await pool.query("SELECT * FROM site_access_policy")).rows;
    const hashes=(await pool.query('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
    await migrate(db,{migrationsFolder:"drizzle"});
    assert.deepEqual((await pool.query("SELECT row_to_json(t) r FROM users t")).rows,before);
    assert.deepEqual((await pool.query("SELECT * FROM site_access_policy")).rows,settings);
    const after=(await pool.query('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
    assert.deepEqual(after.slice(0,hashes.length),hashes);assert.equal(after.length,journal.entries.length);
    assert.equal((await pool.query("SELECT count(*)::int n FROM teahouse_notes WHERE placement='CATALOG'")).rows[0].n,6);
    assert.equal((await pool.query("SELECT count(*)::int n FROM teahouse_notes WHERE placement='ADMIN'")).rows[0].n,1);
    await pool.query("DELETE FROM teahouse_notes");await migrate(db,{migrationsFolder:"drizzle"});
    assert.equal((await pool.query("SELECT count(*)::int n FROM teahouse_notes")).rows[0].n,0);
  } finally {
    await pool?.end();if(created)await root.query('DROP DATABASE "'+name+'"');await root.end();rmSync(folder,{recursive:true,force:true});
  }
});
