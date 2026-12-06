CREATE TABLE reader_editions (
 id uuid PRIMARY KEY, comic_id integer NOT NULL REFERENCES comics(id),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','PUBLISHED','RETIRED')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), manifest_sha text,
 created_by integer NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(comic_id,id)
);
--> statement-breakpoint
CREATE TABLE reader_pages (
 id uuid PRIMARY KEY, edition_id uuid NOT NULL REFERENCES reader_editions(id),
 position integer NOT NULL CHECK(position>0), filename text NOT NULL CHECK(length(filename) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','READY')),
 asset_key uuid, version_id uuid, sha256 text CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 bytes integer CHECK(bytes BETWEEN 1 AND 12582912), width integer CHECK(width>0),height integer CHECK(height>0),
 mime text CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 UNIQUE(edition_id,id), UNIQUE(edition_id,position) DEFERRABLE INITIALLY DEFERRED,
 CHECK(status<>'READY' OR (asset_key IS NOT NULL AND version_id IS NOT NULL AND sha256 IS NOT NULL AND bytes IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND mime IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE comic_reading_settings ADD COLUMN published_reader_edition_id uuid;
--> statement-breakpoint
ALTER TABLE comic_reading_settings ADD CONSTRAINT reader_pointer_work_fk FOREIGN KEY(comic_id,published_reader_edition_id) REFERENCES reader_editions(comic_id,id);
--> statement-breakpoint
CREATE TABLE reader_upload_sessions (
 id uuid PRIMARY KEY,edition_id uuid NOT NULL REFERENCES reader_editions(id),user_id integer NOT NULL REFERENCES users(id),
 request_id uuid NOT NULL,request_sha text NOT NULL,expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 UNIQUE(user_id,request_id)
);
--> statement-breakpoint
CREATE TABLE reader_progress (
 user_id integer NOT NULL REFERENCES users(id),edition_id uuid NOT NULL REFERENCES reader_editions(id),
 completed integer NOT NULL DEFAULT 0 CHECK(completed>=0),revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,edition_id)
);
--> statement-breakpoint
CREATE TABLE reader_cursors (
 user_id integer NOT NULL,edition_id uuid NOT NULL,page_id uuid NOT NULL,
 page_offset real NOT NULL CHECK(page_offset BETWEEN 0 AND 1),mode text NOT NULL CHECK(mode IN ('vertical','single')),
 PRIMARY KEY(user_id,edition_id),FOREIGN KEY(user_id,edition_id) REFERENCES reader_progress(user_id,edition_id),
 FOREIGN KEY(edition_id,page_id) REFERENCES reader_pages(edition_id,id)
);
--> statement-breakpoint
CREATE TABLE reader_event_receipts (
 user_id integer NOT NULL,edition_id uuid NOT NULL,event_id uuid NOT NULL,payload_sha text NOT NULL,
 result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,edition_id,event_id),
 FOREIGN KEY(user_id,edition_id) REFERENCES reader_progress(user_id,edition_id)
);
--> statement-breakpoint
CREATE FUNCTION reader_immutable_pages() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM reader_editions WHERE id=COALESCE(NEW.edition_id,OLD.edition_id) AND state<>'DRAFT') THEN
 RAISE EXCEPTION 'immutable reader edition'; END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_pages_frozen BEFORE INSERT OR UPDATE OR DELETE ON reader_pages FOR EACH ROW EXECUTE FUNCTION reader_immutable_pages();
