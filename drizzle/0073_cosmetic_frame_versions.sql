CREATE TABLE cosmetic_frame_versions (
 frame_id integer NOT NULL REFERENCES cosmetic_frames(id), revision integer NOT NULL CHECK(revision>0),
 title varchar(80) NOT NULL CHECK(length(btrim(title))>0), description varchar(500) NOT NULL,
 media_id uuid REFERENCES cosmetic_media(id), legacy_key text,
 actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
 reason varchar(240) NOT NULL CHECK(length(btrim(reason))>0),
 operation text NOT NULL CHECK(operation IN ('BASELINE','EDIT','ROLLBACK')),
 restored_from integer CHECK(restored_from>0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(frame_id,revision),
 CHECK(media_id IS NOT NULL OR legacy_key IS NOT DISTINCT FROM 'beta_dragon_2026'),
 CHECK((operation='ROLLBACK')=(restored_from IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO cosmetic_frame_versions(frame_id,revision,title,description,media_id,legacy_key,reason,operation)
 SELECT id,revision,title,description,media_id,legacy_key,'Исходное оформление при миграции','BASELINE' FROM cosmetic_frames;
--> statement-breakpoint
CREATE FUNCTION cosmetic_frame_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.actor_user_id IS NULL AND OLD.actor_user_id IS NOT NULL
    AND (to_jsonb(NEW)-'actor_user_id')=(to_jsonb(OLD)-'actor_user_id') THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'cosmetic frame versions are append-only';
END $$;
--> statement-breakpoint
CREATE TRIGGER cosmetic_frame_version_guard BEFORE UPDATE OR DELETE ON cosmetic_frame_versions
 FOR EACH ROW EXECUTE FUNCTION cosmetic_frame_version_immutable();
