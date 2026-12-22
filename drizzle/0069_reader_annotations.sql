CREATE TABLE reader_annotations (
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 edition_id uuid NOT NULL,page_id uuid NOT NULL,
 body varchar(1000) NOT NULL DEFAULT '',bookmarked boolean NOT NULL DEFAULT false,
 revision integer NOT NULL CHECK(revision>0),request_id uuid NOT NULL,request_sha varchar(64) NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,edition_id,page_id),
 FOREIGN KEY(edition_id,page_id) REFERENCES reader_pages(edition_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE FUNCTION clear_reader_annotations_on_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN DELETE FROM reader_annotations WHERE user_id=NEW.id; END IF;RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_annotations_account_delete AFTER UPDATE OF deleted_at ON users FOR EACH ROW EXECUTE FUNCTION clear_reader_annotations_on_delete();
