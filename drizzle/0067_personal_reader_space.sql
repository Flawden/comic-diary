-- Local personal-space extension. No canonical progress or auth/schema rewrites.
--> statement-breakpoint
CREATE TABLE reader_profiles (
 user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 bio varchar(280) NOT NULL DEFAULT '',
 revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE reader_profile_genres (
 user_id integer NOT NULL REFERENCES reader_profiles(user_id) ON DELETE CASCADE,
 genre_id integer NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id,genre_id)
);
--> statement-breakpoint
CREATE TABLE reader_favorites (
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 comic_id integer NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,comic_id)
);
-- Soft account deletion also erases these new self-managed private fields,
-- including when an older application version performs anonymisation.
--> statement-breakpoint
CREATE FUNCTION clear_reader_profile_on_account_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
  DELETE FROM reader_profiles WHERE user_id=NEW.id;
  DELETE FROM reader_favorites WHERE user_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_profile_account_delete AFTER UPDATE OF deleted_at ON users
 FOR EACH ROW EXECUTE FUNCTION clear_reader_profile_on_account_delete();
