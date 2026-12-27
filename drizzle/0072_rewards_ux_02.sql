ALTER TABLE cosmetic_frames ADD COLUMN admin_note varchar(2000) NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX cosmetic_frame_active_owners_idx ON cosmetic_frame_sources(frame_id,user_id) WHERE revoked_at IS NULL;
