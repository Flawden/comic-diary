CREATE TABLE cosmetic_media (
 id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('FRAME','ACHIEVEMENT')),
 filename text NOT NULL UNIQUE CHECK(filename ~ '^[a-f0-9-]{36}\.webp$'),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 bytes integer NOT NULL CHECK(bytes>0 AND bytes<=5242880),
 width integer NOT NULL CHECK(width BETWEEN 64 AND 2048),
 height integer NOT NULL CHECK(height BETWEEN 64 AND 2048),
 created_by integer REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE cosmetic_frames (
 id serial PRIMARY KEY, legacy_key text UNIQUE,
 request_id uuid NOT NULL UNIQUE, title varchar(80) NOT NULL CHECK(length(btrim(title))>0),
 description varchar(500) NOT NULL DEFAULT '', media_id uuid REFERENCES cosmetic_media(id),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','PUBLISHED','ARCHIVED')),
 public_enabled boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_by integer REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(media_id IS NOT NULL OR legacy_key IS NOT DISTINCT FROM 'beta_dragon_2026')
);
--> statement-breakpoint
CREATE TABLE cosmetic_frame_sources (
 id bigserial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 frame_id integer NOT NULL REFERENCES cosmetic_frames(id),
 kind text NOT NULL CHECK(kind IN ('MANUAL','PUBLIC','ACHIEVEMENT','LEGACY')),
 source_key text NOT NULL CHECK(length(source_key) BETWEEN 1 AND 80),
 granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 UNIQUE(user_id,frame_id,kind,source_key)
);
--> statement-breakpoint
CREATE INDEX cosmetic_frame_owner_idx ON cosmetic_frame_sources(user_id,frame_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE cosmetic_frame_events (
 id bigserial PRIMARY KEY, frame_id integer NOT NULL REFERENCES cosmetic_frames(id),
 source_id bigint REFERENCES cosmetic_frame_sources(id) ON DELETE SET NULL,
 actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
 target_user_id integer REFERENCES users(id) ON DELETE SET NULL,
 action text NOT NULL CHECK(action IN ('CREATED','UPDATED','PUBLISHED','ARCHIVED','PUBLIC_STARTED','PUBLIC_STOPPED','GRANTED','REVOKED','RESTORED','SELECTED','REMOVED')),
 reason varchar(240) NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX cosmetic_frame_history_idx ON cosmetic_frame_events(frame_id,id DESC);
--> statement-breakpoint
CREATE TABLE achievement_cosmetics (
 achievement_id integer PRIMARY KEY REFERENCES achievement_definitions(id),
 image_id uuid REFERENCES cosmetic_media(id), category varchar(80) NOT NULL DEFAULT '',
 rarity varchar(40) NOT NULL DEFAULT 'Обычная', revision integer NOT NULL DEFAULT 1 CHECK(revision>0)
);
--> statement-breakpoint
CREATE TABLE achievement_frame_rewards (
 achievement_id integer NOT NULL REFERENCES achievement_definitions(id),
 frame_id integer NOT NULL REFERENCES cosmetic_frames(id),
 PRIMARY KEY(achievement_id,frame_id), created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE cosmetic_progress_queue (
 user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 version bigint NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE user_appearance ADD COLUMN cosmetic_frame_id integer REFERENCES cosmetic_frames(id);
--> statement-breakpoint
CREATE FUNCTION cosmetic_source_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE action_name text;
BEGIN
 IF TG_OP='INSERT' THEN action_name:='GRANTED';
 ELSIF NEW.revoked_at IS NOT DISTINCT FROM OLD.revoked_at THEN RETURN NEW;
 ELSIF NEW.revoked_at IS NULL THEN action_name:='RESTORED'; ELSE action_name:='REVOKED'; END IF;
 INSERT INTO cosmetic_frame_events(frame_id,source_id,actor_user_id,target_user_id,action,reason)
 VALUES(NEW.frame_id,NEW.id,nullif(current_setting('dracoteka.cosmetic_actor',true),'')::integer,
 NEW.user_id,action_name,left(coalesce(current_setting('dracoteka.cosmetic_reason',true),''),240));
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_source_audit AFTER INSERT OR UPDATE OF revoked_at ON cosmetic_frame_sources FOR EACH ROW EXECUTE FUNCTION cosmetic_source_event();
--> statement-breakpoint
CREATE FUNCTION cosmetic_reset_selection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid integer; fid integer;
BEGIN
 IF TG_OP='DELETE' THEN uid:=OLD.user_id;fid:=OLD.frame_id;ELSE uid:=NEW.user_id;fid:=NEW.frame_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM cosmetic_frame_sources WHERE user_id=uid AND frame_id=fid AND revoked_at IS NULL) THEN
 UPDATE user_appearance SET cosmetic_frame_id=NULL,
 selected_frame=CASE WHEN selected_frame=(SELECT legacy_key FROM cosmetic_frames WHERE id=fid) THEN NULL ELSE selected_frame END,
 revision=revision+1,updated_at=clock_timestamp()
 WHERE user_id=uid AND (cosmetic_frame_id=fid OR (cosmetic_frame_id IS NULL AND selected_frame=(SELECT legacy_key FROM cosmetic_frames WHERE id=fid)));
 END IF;RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER cosmetic_selection_lost AFTER UPDATE OR DELETE ON cosmetic_frame_sources DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cosmetic_reset_selection();
--> statement-breakpoint
CREATE FUNCTION cosmetic_validate_selection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.selected_frame IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cosmetic_frame_sources s JOIN cosmetic_frames f ON f.id=s.frame_id
 WHERE s.user_id=NEW.user_id AND f.legacy_key=NEW.selected_frame AND s.revoked_at IS NULL AND f.state<>'DRAFT')
 THEN RAISE EXCEPTION 'legacy cosmetic frame unavailable' USING ERRCODE='23514'; END IF;
 IF NEW.cosmetic_frame_id IS NOT NULL AND
 NOT EXISTS(SELECT 1 FROM cosmetic_frame_sources s JOIN cosmetic_frames f ON f.id=s.frame_id
 WHERE s.user_id=NEW.user_id AND s.frame_id=NEW.cosmetic_frame_id AND s.revoked_at IS NULL AND f.state<>'DRAFT')
 THEN RAISE EXCEPTION 'cosmetic frame unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_selection_guard BEFORE INSERT OR UPDATE OF cosmetic_frame_id,selected_frame ON user_appearance FOR EACH ROW EXECUTE FUNCTION cosmetic_validate_selection();
--> statement-breakpoint
CREATE FUNCTION cosmetic_public_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.is_active AND NEW.deleted_at IS NULL THEN
 PERFORM id FROM cosmetic_frames WHERE state='PUBLISHED' AND public_enabled ORDER BY id FOR SHARE;
 INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key)
 SELECT NEW.id,id,'PUBLIC','public' FROM cosmetic_frames WHERE state='PUBLISHED' AND public_enabled ON CONFLICT DO NOTHING;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_future_users AFTER INSERT OR UPDATE OF is_active ON users FOR EACH ROW EXECUTE FUNCTION cosmetic_public_user();
--> statement-breakpoint
CREATE FUNCTION cosmetic_public_frame() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='PUBLISHED' AND NEW.public_enabled AND (TG_OP='INSERT' OR OLD.public_enabled=false OR OLD.state<>'PUBLISHED') THEN
 INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key)
 SELECT id,NEW.id,'PUBLIC','public' FROM users WHERE is_active AND deleted_at IS NULL ON CONFLICT DO NOTHING;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_public_campaign AFTER INSERT OR UPDATE OF public_enabled,state ON cosmetic_frames FOR EACH ROW EXECUTE FUNCTION cosmetic_public_frame();
--> statement-breakpoint
CREATE FUNCTION cosmetic_achievement_award() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.revoked_at IS NOT NULL THEN
 UPDATE cosmetic_frame_sources SET revoked_at=NEW.revoked_at
 WHERE user_id=NEW.user_id AND kind='ACHIEVEMENT' AND source_key=NEW.achievement_id::text AND revoked_at IS NULL;
 ELSE
 INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key)
 SELECT NEW.user_id,r.frame_id,'ACHIEVEMENT',NEW.achievement_id::text
 FROM achievement_frame_rewards r JOIN cosmetic_frames f ON f.id=r.frame_id
 JOIN achievement_definitions d ON d.id=r.achievement_id
 WHERE r.achievement_id=NEW.achievement_id AND f.state='PUBLISHED' AND d.state='PUBLISHED' ON CONFLICT DO NOTHING;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_achievement_grant AFTER INSERT OR UPDATE OF revoked_at ON achievement_grants FOR EACH ROW EXECUTE FUNCTION cosmetic_achievement_award();
--> statement-breakpoint
CREATE FUNCTION cosmetic_retrospective_reward() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key)
 SELECT g.user_id,NEW.frame_id,'ACHIEVEMENT',NEW.achievement_id::text
 FROM achievement_grants g JOIN users u ON u.id=g.user_id
 JOIN cosmetic_frames f ON f.id=NEW.frame_id
 JOIN achievement_definitions d ON d.id=NEW.achievement_id
 WHERE g.achievement_id=NEW.achievement_id AND g.revoked_at IS NULL
 AND u.is_active AND u.deleted_at IS NULL AND f.state='PUBLISHED' AND d.state='PUBLISHED' ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_historical_achievement AFTER INSERT ON achievement_frame_rewards FOR EACH ROW EXECUTE FUNCTION cosmetic_retrospective_reward();
--> statement-breakpoint
CREATE FUNCTION cosmetic_queue_progress() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid integer;
BEGIN
 IF TG_OP='DELETE' THEN uid:=OLD.user_id;ELSE uid:=NEW.user_id;END IF;
 IF EXISTS(SELECT 1 FROM users WHERE id=uid AND deleted_at IS NULL) THEN
 INSERT INTO cosmetic_progress_queue(user_id) VALUES(uid) ON CONFLICT(user_id) DO UPDATE SET version=cosmetic_progress_queue.version+1,updated_at=clock_timestamp();
 END IF;RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_chapter_progress AFTER INSERT OR UPDATE OR DELETE ON user_chapter_reads FOR EACH ROW EXECUTE FUNCTION cosmetic_queue_progress();
--> statement-breakpoint
CREATE TRIGGER cosmetic_work_progress AFTER INSERT OR UPDATE OF status,current_chapter ON user_comics FOR EACH ROW EXECUTE FUNCTION cosmetic_queue_progress();
--> statement-breakpoint
INSERT INTO cosmetic_frames(legacy_key,request_id,title,description,state)
VALUES('beta_dragon_2026','b94537de-2026-4000-8000-000000000001','Дракон бета-теста','Награда участнику бета-тестирования Dracoteka','PUBLISHED');
--> statement-breakpoint
INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key,granted_at)
SELECT a.user_id,f.id,'LEGACY','beta_dragon_2026',coalesce((SELECT e.created_at FROM user_appearance_events e WHERE e.target_user_id=a.user_id AND e.beta_frame_granted ORDER BY e.id DESC LIMIT 1),a.updated_at) FROM user_appearance a
JOIN users u ON u.id=a.user_id CROSS JOIN cosmetic_frames f
WHERE f.legacy_key='beta_dragon_2026' AND a.beta_frame_granted AND u.deleted_at IS NULL;
--> statement-breakpoint
UPDATE user_appearance a SET cosmetic_frame_id=f.id FROM cosmetic_frames f
WHERE a.selected_frame='beta_dragon_2026' AND a.beta_frame_granted AND f.legacy_key=a.selected_frame
AND EXISTS(SELECT 1 FROM cosmetic_frame_sources s WHERE s.user_id=a.user_id AND s.frame_id=f.id AND s.revoked_at IS NULL);
--> statement-breakpoint
CREATE FUNCTION cosmetic_legacy_beta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fid integer;
BEGIN
 SELECT id INTO fid FROM cosmetic_frames WHERE legacy_key='beta_dragon_2026';
 IF NEW.beta_frame_granted AND (TG_OP='INSERT' OR NOT OLD.beta_frame_granted)
 AND EXISTS(SELECT 1 FROM cosmetic_frames WHERE id=fid AND state='PUBLISHED') THEN
 INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key) VALUES(NEW.user_id,fid,'LEGACY','beta_dragon_2026')
 ON CONFLICT(user_id,frame_id,kind,source_key) DO UPDATE SET revoked_at=NULL;
 ELSIF NOT NEW.beta_frame_granted AND TG_OP='UPDATE' AND OLD.beta_frame_granted THEN
 UPDATE cosmetic_frame_sources SET revoked_at=clock_timestamp()
 WHERE user_id=NEW.user_id AND frame_id=fid AND kind='LEGACY' AND source_key='beta_dragon_2026' AND revoked_at IS NULL;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_beta_compat AFTER INSERT OR UPDATE OF beta_frame_granted ON user_appearance FOR EACH ROW EXECUTE FUNCTION cosmetic_legacy_beta();
--> statement-breakpoint
CREATE FUNCTION cosmetic_deleted_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 DELETE FROM cosmetic_frame_sources WHERE user_id=NEW.id;
 DELETE FROM cosmetic_progress_queue WHERE user_id=NEW.id;
 DELETE FROM user_appearance WHERE user_id=NEW.id;
 UPDATE cosmetic_frame_events SET reason='' WHERE target_user_id=NEW.id;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_account_deleted AFTER UPDATE OF deleted_at ON users FOR EACH ROW EXECUTE FUNCTION cosmetic_deleted_account();

--> statement-breakpoint
CREATE TRIGGER lifecycle_cosmetic_sources_guard BEFORE INSERT OR UPDATE ON cosmetic_frame_sources FOR EACH ROW EXECUTE FUNCTION account_deleted_write_guard('user_id');
--> statement-breakpoint
CREATE TRIGGER lifecycle_cosmetic_queue_guard BEFORE INSERT OR UPDATE ON cosmetic_progress_queue FOR EACH ROW EXECUTE FUNCTION account_deleted_write_guard('user_id');

--> statement-breakpoint
CREATE FUNCTION cosmetic_source_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.revoked_at IS NULL AND (TG_OP='INSERT' OR OLD.revoked_at IS NOT NULL) THEN
 PERFORM id FROM cosmetic_frames WHERE id=NEW.frame_id AND state='PUBLISHED' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'new cosmetic grant requires published frame' USING ERRCODE='23514'; END IF;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_published_grants BEFORE INSERT OR UPDATE OF revoked_at ON cosmetic_frame_sources FOR EACH ROW EXECUTE FUNCTION cosmetic_source_state_guard();
