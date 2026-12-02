CREATE TABLE comic_reading_settings (
 comic_id integer PRIMARY KEY REFERENCES comics(id) ON DELETE CASCADE,
 mode varchar(8) NOT NULL CHECK (mode IN ('SINGLE','MULTI','WHOLE')),
 total_pages integer CHECK (total_pages BETWEEN 1 AND 100000),
 reading_minutes integer CHECK (reading_minutes BETWEEN 1 AND 100000),
 page_url_template varchar(700),
 revision integer NOT NULL CHECK (revision > 0),
 CHECK (mode <> 'WHOLE' OR total_pages IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE whole_comic_scenes (
 comic_id integer NOT NULL REFERENCES comic_reading_settings(comic_id) ON DELETE CASCADE,
 threshold integer NOT NULL CHECK (threshold BETWEEN 0 AND 100 AND threshold % 10=0),
 desktop text,
 mobile text,
 wide text,
 PRIMARY KEY(comic_id,threshold),
 CHECK ((mobile IS NULL AND wide IS NULL) OR desktop IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE whole_comic_progress (
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 comic_id integer NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
 pages integer NOT NULL DEFAULT 0 CHECK (pages BETWEEN 0 AND 100000),
 revision integer NOT NULL CHECK (revision > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,comic_id),
 FOREIGN KEY(user_id,comic_id) REFERENCES user_comics(user_id,comic_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE FUNCTION whole_comic_chapter_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM id FROM comics WHERE id=NEW.comic_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM comic_reading_settings WHERE comic_id=NEW.comic_id AND mode='WHOLE') THEN
  RAISE EXCEPTION 'A whole comic cannot have chapters' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER whole_comic_chapter_guard BEFORE INSERT OR UPDATE OF comic_id ON chapters FOR EACH ROW EXECUTE FUNCTION whole_comic_chapter_guard();
--> statement-breakpoint
CREATE FUNCTION whole_comic_settings_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM id FROM comics WHERE id=NEW.comic_id FOR UPDATE;
 IF NEW.mode='WHOLE' AND EXISTS(SELECT 1 FROM chapters WHERE comic_id=NEW.comic_id) THEN
  RAISE EXCEPTION 'A chaptered comic cannot be converted without an explicit migration' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM whole_comic_progress WHERE comic_id=NEW.comic_id AND (NEW.mode<>'WHOLE' OR pages>NEW.total_pages)) THEN
  RAISE EXCEPTION 'Existing page progress must be preserved' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER whole_comic_settings_guard BEFORE INSERT OR UPDATE OF mode,total_pages ON comic_reading_settings FOR EACH ROW EXECUTE FUNCTION whole_comic_settings_guard();
--> statement-breakpoint
CREATE FUNCTION whole_comic_progress_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE settings comic_reading_settings%ROWTYPE;
BEGIN
 PERFORM id FROM comics WHERE id=NEW.comic_id FOR SHARE;
 SELECT * INTO settings FROM comic_reading_settings WHERE comic_id=NEW.comic_id FOR SHARE;
 IF settings.mode IS DISTINCT FROM 'WHOLE' OR NEW.pages>settings.total_pages THEN
  RAISE EXCEPTION 'Page progress requires a whole comic and must fit its length' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER whole_comic_progress_guard BEFORE INSERT OR UPDATE ON whole_comic_progress FOR EACH ROW EXECUTE FUNCTION whole_comic_progress_guard();
