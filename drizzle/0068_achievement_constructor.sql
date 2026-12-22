CREATE TABLE achievement_definitions (
 id serial PRIMARY KEY,request_id uuid NOT NULL UNIQUE,
 title varchar(80) NOT NULL CHECK(length(btrim(title))>0),description varchar(320) NOT NULL,
 icon text NOT NULL CHECK(icon IN ('book','star','leaf','tea')),
 rule text NOT NULL CHECK(rule IN ('CHAPTERS','WORKS','STREAK','BOOK','MANUAL')),
 threshold integer NOT NULL CHECK(threshold BETWEEN 1 AND 100000),
 comic_id integer REFERENCES comics(id),state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','PUBLISHED','ARCHIVED')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),created_by integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((rule='BOOK' AND comic_id IS NOT NULL AND threshold=1) OR (rule<>'BOOK' AND comic_id IS NULL)),
 CHECK(rule<>'MANUAL' OR threshold=1)
);
--> statement-breakpoint
CREATE TABLE achievement_grants (
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 achievement_id integer NOT NULL REFERENCES achievement_definitions(id),
 earned_at timestamptz NOT NULL DEFAULT now(),origin text NOT NULL CHECK(origin IN ('AUTO','MANUAL')),
 revoked_at timestamptz,reason varchar(240) NOT NULL DEFAULT '',
 PRIMARY KEY(user_id,achievement_id)
);
--> statement-breakpoint
CREATE TABLE achievement_events (
 id bigserial PRIMARY KEY,achievement_id integer NOT NULL REFERENCES achievement_definitions(id),
 actor_user_id integer REFERENCES users(id),target_user_id integer REFERENCES users(id),
 action text NOT NULL CHECK(action IN ('CREATED','UPDATED','PUBLISHED','ARCHIVED','AUTO_GRANTED','MANUAL_GRANTED','REVOKED','RESTORED')),
 reason varchar(240) NOT NULL DEFAULT '',created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX achievement_events_definition_idx ON achievement_events(achievement_id,id DESC);
--> statement-breakpoint
CREATE FUNCTION freeze_published_achievement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state<>'DRAFT' AND (NEW.title,NEW.description,NEW.icon,NEW.rule,NEW.threshold,NEW.comic_id) IS DISTINCT FROM (OLD.title,OLD.description,OLD.icon,OLD.rule,OLD.threshold,OLD.comic_id) THEN RAISE EXCEPTION 'published achievement is immutable'; END IF;
 IF OLD.state='PUBLISHED' AND NEW.state NOT IN ('PUBLISHED','ARCHIVED') OR OLD.state='ARCHIVED' AND NEW.state<>'ARCHIVED' THEN RAISE EXCEPTION 'invalid achievement state'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER achievement_definition_immutable BEFORE UPDATE ON achievement_definitions FOR EACH ROW EXECUTE FUNCTION freeze_published_achievement();
--> statement-breakpoint
CREATE FUNCTION clear_achievement_private_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
  DELETE FROM achievement_grants WHERE user_id=NEW.id;
  UPDATE achievement_events SET reason='' WHERE target_user_id=NEW.id;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER achievement_account_delete AFTER UPDATE OF deleted_at ON users FOR EACH ROW EXECUTE FUNCTION clear_achievement_private_state();
--> statement-breakpoint
INSERT INTO achievement_definitions(request_id,title,description,icon,rule,threshold,state) VALUES
 ('b94537de-0001-4000-8000-000000000001','Первая история','Отметить первую главу прочитанной','book','CHAPTERS',1,'PUBLISHED'),
 ('b94537de-0002-4000-8000-000000000002','Опытный читатель','Отметить 100 глав прочитанными','star','CHAPTERS',100,'PUBLISHED'),
 ('b94537de-0003-4000-8000-000000000003','От корки до корки','Завершить 5 произведений','book','WORKS',5,'PUBLISHED'),
 ('b94537de-0004-4000-8000-000000000004','Неделя историй','7 дней подряд с отметками чтения','leaf','STREAK',7,'PUBLISHED');
